import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { QueueService, QUEUES } from '../../common/queue/queue.service.js';
import { MessagingService } from '../whatsapp/messaging.service.js';
import { MediaService, type MediaRef } from '../whatsapp/media.service.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import type { InboundResult } from '../whatsapp/ingest.service.js';
import { PlansService } from '../billing/plans.service.js';
import { AgentService, type HandoverKind, type TurnOutput } from './agent.service.js';
import { LlmService } from './llm/llm.service.js';
import type { ChatItem } from './llm/types.js';
import type { PendingAction } from './tools.js';
import { isStaffRequest, isYes, langOf, msg, type Lang } from './language.js';
import { isEmergency } from './safety.js';

const HISTORY = 20;
/** How soon to look again when another message of the same chat is being answered. */
const BUSY_RETRY_MS = 500;

/**
 * Sent before the assistant's first ever reply to a patient: who is answering, what it can and
 * cannot do, and how to reach a person or stop messages (patient notice; see docs/SECURITY.md §4).
 */
export function firstContactNotice(clinicName: string, assistantName: string, greeting: string | null, lang: Lang = 'en'): string {
  const m = msg(lang);
  return m.notice(greeting?.trim() || m.opening(assistantName, clinicName));
}
const MAX_AI_MESSAGES_PER_HOUR = 40;

/**
 * Turns stored WhatsApp messages into the assistant's transcript, ending with the patient's waiting messages.
 * A reply to an earlier message, a reminder or a booking notice can go out while a message waits. Those come
 * first: the assistant is answering the patient, and some models refuse a chat that ends with their own turn.
 */
export function toTranscript(rows: { direction: string; senderType: string; body: string | null; payload: unknown; handledAt: Date | null }[]): ChatItem[] {
  const waiting = (m: { direction: string; handledAt: Date | null }) => m.direction === 'INBOUND' && !m.handledAt;
  const ordered = [...rows.filter((m) => !waiting(m)), ...rows.filter(waiting)];
  const items: ChatItem[] = [];
  for (const m of ordered) {
    const replyId = (m.payload as { replyId?: string } | null)?.replyId;
    if (m.direction === 'INBOUND') {
      const text = replyId ? `[button: ${replyId}] ${m.body ?? ''}` : (m.body ?? '');
      const prev = items.at(-1);
      if (prev?.role === 'user' && !replyId && !prev.text.startsWith('[button:')) prev.text += `\n${text}`;
      else items.push({ role: 'user', text });
    } else {
      const text = m.senderType === 'STAFF' ? `(Clinic staff wrote) ${m.body ?? ''}` : (m.body ?? '');
      const prev = items.at(-1);
      if (prev?.role === 'assistant' && !prev.toolCalls) prev.text = `${prev.text ?? ''}\n${text}`;
      else items.push({ role: 'assistant', text });
    }
  }
  while (items[0]?.role === 'assistant') items.shift(); // transcripts start with the patient
  return items;
}

type InboundRow = { id: string; type: string; body: string | null; payload: unknown };

/**
 * The waiting messages to answer together, oldest first. A tap, a request for staff, or a “yes” to an open
 * question decides something by itself, so it gets its own turn: “Confirm” then “thanks” must still book.
 */
export function nextTurn<T extends { body: string | null; payload: unknown }>(waiting: T[], hasPending: boolean): T[] {
  const alone = (m: T) => !!(m.payload as { replyId?: string } | null)?.replyId || isStaffRequest(m.body ?? '') || (hasPending && isYes(m.body ?? ''));
  const cut = waiting.findIndex(alone);
  return cut < 0 ? waiting : waiting.slice(0, Math.max(cut, 1));
}

/**
 * Runs once per inbound patient message (queued by webhook processing).
 *
 * - One reply is written at a time per conversation. A message that arrives meanwhile waits for its turn;
 *   what is waiting is then answered together (see `nextTurn`).
 * - `handled_at` on each message records that it was answered or passed to staff, so none is skipped or
 *   answered twice.
 * - Emergency phrases do not wait. They are checked before the queue for the conversation, and a reply that
 *   was being written is dropped, because staff have the chat by then.
 */
@Injectable()
export class TurnProcessor implements OnModuleInit {
  private readonly log = new Logger('ConversationTurn');

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    private readonly messaging: MessagingService,
    private readonly conversations: ConversationsService,
    private readonly agent: AgentService,
    private readonly plans: PlansService,
    private readonly media: MediaService,
    private readonly llm: LlmService,
  ) {}

  onModuleInit() {
    this.queues.process<InboundResult>(
      QUEUES.conversation,
      async (job, token) => {
        const canRetry = job.attemptsMade + 1 < (job.opts.attempts ?? 1);
        if (!(await this.handle(job.data, canRetry))) await this.queues.postpone(job, token, BUSY_RETRY_MS);
      },
      5,
    );
  }

  /**
   * Returns false when this message still has to wait for other messages of the chat: try again shortly.
   * `canRetry` is false on the last attempt, so a failure reaches staff instead of leaving the patient unanswered.
   */
  async handle(t: InboundResult, canRetry = true): Promise<boolean> {
    if (!t.conversationId) return true;
    try {
      if (t.optOut) {
        const lang = await this.recentLang(t.tenantId, t.conversationId);
        // The opt-out itself is already saved; if WhatsApp can't send right now (needs reconnecting), skip the confirmation instead of retrying.
        await this.messaging.send(t.tenantId, t.conversationId, { type: 'text', text: t.optOut === 'out' ? msg(lang).optedOut : msg(lang).optedIn }, { type: 'SYSTEM' }).catch((e: { response?: { code?: string } }) => {
          if (e?.response?.code !== 'WHATSAPP_NOT_CONNECTED') throw e;
        });
        await this.markHandled(t, [t.messageId]);
        return true;
      }
      if (await this.emergency(t)) return true;
      const ran = await this.queues.withLock(`convo:${t.conversationId}`, 90_000, () => this.reply(t, canRetry));
      // The turn may have been about earlier messages; then this one still waits for its own.
      return ran && !(await this.prisma.forTenant(t.tenantId).message.count({ where: { tenantId: t.tenantId, id: t.messageId, handledAt: null } }));
    } catch (e) {
      if (!canRetry) await this.conversations.flag(t.tenantId, t.conversationId, 'The assistant could not answer the latest message — please reply', 'PROVIDER_ERROR');
      throw e;
    }
  }

  private async markHandled(t: InboundResult, ids: string[]) {
    await this.prisma.forTenant(t.tenantId).message.updateMany({ where: { tenantId: t.tenantId, id: { in: ids }, handledAt: null }, data: { handledAt: new Date() } });
  }

  /**
   * Sending and recording a reply, one at a time per conversation. Held only for a moment, never while a model
   * is working, so an emergency reply can go out while another reply is being written.
   */
  private async deliver(t: InboundResult, fn: () => Promise<void>) {
    if (!(await this.queues.withLock(`send:${t.conversationId}`, 30_000, fn, 15_000))) throw new Error('Another reply is still being sent; retrying shortly');
  }

  /** Answers a message with an emergency phrase at once, by code. Returns false when the normal path should handle it. */
  private async emergency(t: InboundResult): Promise<boolean> {
    const db = this.prisma.forTenant(t.tenantId);
    const me = await db.message.findFirst({ where: { tenantId: t.tenantId, id: t.messageId }, select: { body: true, payload: true, handledAt: true } });
    if (!me || me.handledAt || (me.payload as { replyId?: string } | null)?.replyId || !isEmergency(me.body ?? '')) return false;
    const settings = await this.agent.settings(t.tenantId);
    if (await this.blocked(t, settings.enabled)) return false;
    let done = false;
    await this.deliver(t, async () => {
      // Staff may have the chat already, or the reply being written may have covered this message.
      const now = await db.message.findFirst({ where: { tenantId: t.tenantId, id: t.messageId }, select: { handledAt: true, conversation: { select: { mode: true } } } });
      if (now?.handledAt) done = true;
      if (done || now?.conversation.mode !== 'AI') return;
      await this.send(t, this.agent.emergency(await this.recentLang(t.tenantId, t.conversationId), settings.emergencyNumber));
      await this.markHandled(t, [t.messageId]);
      done = true;
    });
    return done;
  }

  /** Sends a turn's messages, then stores its pending action and hand-over. */
  private async send(t: InboundResult, out: Pick<TurnOutput, 'messages' | 'pending' | 'escalate'>) {
    for (const m of out.messages) await this.messaging.send(t.tenantId, t.conversationId, m, { type: 'AI' });
    if (out.pending !== undefined) {
      await this.prisma.forTenant(t.tenantId).conversation.update({
        where: { id: t.conversationId },
        data: { pendingAction: out.pending === null ? Prisma.DbNull : (out.pending as unknown as Prisma.InputJsonValue) },
      });
    }
    if (out.escalate) await this.conversations.escalate(t.tenantId, t.conversationId, { kind: out.escalate.kind ?? 'ASSISTANT', reason: out.escalate.reason, urgent: out.escalate.urgent });
  }

  /** Why the assistant may not answer this chat now, or null. */
  private async blocked(t: InboundResult, enabled: boolean): Promise<{ kind: HandoverKind; reason: string; handOver?: boolean } | null> {
    const db = this.prisma.forTenant(t.tenantId);
    const wa = await db.whatsAppAccount.findFirst({ where: { tenantId: t.tenantId }, select: { status: true } });
    if (wa?.status !== 'CONNECTED') return { kind: 'NOT_CONNECTED', reason: 'New patient message — WhatsApp needs reconnecting, so no reply can be sent yet' };
    if (!enabled) return { kind: 'ASSISTANT_OFF', reason: 'New patient message — the AI assistant is switched off' };
    if (await this.plans.conversationOverLimit(t.tenantId, t.conversationId)) {
      return { kind: 'LIMIT', reason: 'Monthly conversation limit of your plan reached — the assistant is paused for new chats; please reply' };
    }
    const recentAi = await db.message.count({ where: { tenantId: t.tenantId, conversationId: t.conversationId, senderType: 'AI', createdAt: { gt: new Date(Date.now() - 3600_000) } } });
    if (recentAi >= MAX_AI_MESSAGES_PER_HOUR) return { kind: 'LIMIT', reason: 'Unusually long conversation — the assistant paused; please take over', handOver: true };
    return null;
  }

  private async recentLang(tenantId: string, conversationId: string): Promise<Lang> {
    const rows = await this.prisma.forTenant(tenantId).message.findMany({
      where: { tenantId, conversationId, direction: 'INBOUND' },
      select: { body: true, payload: true },
      orderBy: { createdAt: 'desc' },
      take: HISTORY,
    });
    return langOf(rows.map((r) => ((r.payload as { replyId?: string } | null)?.replyId ? `[button: tap] ${r.body ?? ''}` : (r.body ?? ''))));
  }

  private async reply(t: InboundResult, canRetry = true) {
    const db = this.prisma.forTenant(t.tenantId);
    const convo = await db.conversation.findFirst({
      where: { tenantId: t.tenantId, id: t.conversationId },
      select: { mode: true, status: true, handedOverAt: true, updatedAt: true, pendingAction: true, patient: { select: { id: true, name: true } }, tenant: { select: { timezone: true, name: true } } },
    });
    const me = await db.message.findFirst({ where: { tenantId: t.tenantId, id: t.messageId }, select: { createdAt: true, handledAt: true } });
    if (!convo || !me || me.handledAt) return; // answered together with another message, or a retried job
    const settings = await this.agent.settings(t.tenantId);

    if (convo.mode === 'HUMAN') {
      // Staff are handling this chat. After the clinic's idle limit without staff activity, the
      // assistant takes it back so a forgotten chat never leaves the patient unanswered.
      const idleSince = convo.handedOverAt ?? convo.updatedAt;
      const limit = settings.autoHandbackMinutes;
      if (!settings.enabled || !limit || Date.now() - idleSince.getTime() < limit * 60_000) {
        await this.conversations.nudge(t.tenantId, t.conversationId);
        await this.markHandled(t, [t.messageId]);
        return;
      }
      await db.conversation.update({ where: { id: t.conversationId }, data: { mode: 'AI', assignedUserId: null, handedOverAt: null } });
      this.log.log('Assistant took back an idle hand-over');
    }

    // Staff answered after this message and gave the chat back. A reminder or booking notice (SYSTEM) is not an answer.
    const staffAnswered = await db.message.count({ where: { tenantId: t.tenantId, conversationId: t.conversationId, direction: 'OUTBOUND', senderType: 'STAFF', createdAt: { gt: me.createdAt } } });
    if (staffAnswered) return this.markHandled(t, [t.messageId]);

    const stop = await this.blocked(t, settings.enabled);
    if (stop) {
      if (stop.handOver) await this.conversations.escalate(t.tenantId, t.conversationId, stop);
      else await this.conversations.flag(t.tenantId, t.conversationId, stop.reason, stop.kind);
      return this.markHandled(t, [t.messageId]);
    }

    // What is waiting for an answer: transcribe voice notes, and hand files to staff.
    const unanswered = await db.message.findMany({
      where: { tenantId: t.tenantId, conversationId: t.conversationId, direction: 'INBOUND', handledAt: null },
      select: { id: true, type: true, body: true, payload: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const batch = nextTurn(unanswered, !!convo.pendingAction);
    const waiting = batch.map((m) => m.id);
    const lang = await this.recentLang(t.tenantId, t.conversationId);
    const unheard = await this.transcribeVoiceNotes(t, batch);
    const hasText = batch.some((m) => m.type !== 'audio' && m.type !== 'image' && m.type !== 'document' && m.type !== 'video' && m.type !== 'sticker');
    const files = batch.filter((m) => ['image', 'document', 'video'].includes(m.type));
    const heardVoice = batch.some((m) => m.type === 'audio') && unheard === 0;
    if (unheard && !hasText) {
      await this.sendNotice(t, convo, settings, lang);
      await this.messaging.send(t.tenantId, t.conversationId, { type: 'text', text: msg(lang).voiceUnsupported }, { type: 'AI' });
      await this.conversations.flag(t.tenantId, t.conversationId, 'The patient sent a voice note the assistant could not understand — please listen and reply', 'VOICE');
      return this.markHandled(t, waiting);
    }
    // Only files, no words: the assistant cannot see them, so staff take a look.
    const captioned = files.some((f) => (f.payload as { media?: { caption?: boolean } } | null)?.media?.caption);
    if (files.length && !hasText && !heardVoice && !captioned) {
      await this.sendNotice(t, convo, settings, lang);
      await this.messaging.send(t.tenantId, t.conversationId, { type: 'text', text: msg(lang).mediaReceived }, { type: 'AI' });
      await this.conversations.flag(t.tenantId, t.conversationId, `The patient sent ${files.length > 1 ? `${files.length} files` : 'a file'} — please take a look`, 'MEDIA');
      return this.markHandled(t, waiting);
    }

    const rows = await db.message.findMany({
      where: { tenantId: t.tenantId, conversationId: t.conversationId },
      select: { id: true, direction: true, senderType: true, body: true, payload: true, handledAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: HISTORY,
    });
    // Messages left for a later turn are not shown yet.
    const seen = rows.reverse().filter((r) => r.direction !== 'INBOUND' || r.handledAt || waiting.includes(r.id));
    const lastReply = seen.findLast((r) => r.senderType === 'AI');
    const out = await this.agent.run({
      history: toTranscript(seen),
      ctx: { tenantId: t.tenantId, patientId: convo.patient.id, patientName: convo.patient.name, timeZone: convo.tenant.timezone, dryRun: false, conversationId: t.conversationId },
      pending: (convo.pendingAction as PendingAction | null) ?? null,
      purpose: 'reply',
      sawQuestion: !lastReply || batch.at(-1)!.createdAt > lastReply.createdAt,
      canRetry,
    });

    await this.deliver(t, async () => {
      // While this reply was being written, an emergency or a member of staff may have taken over the chat.
      const now = await db.conversation.findFirst({ where: { tenantId: t.tenantId, id: t.conversationId }, select: { mode: true } });
      if (now?.mode !== 'AI') {
        this.log.log('Reply dropped: the chat went to staff while it was being written');
        if (out.executed) await this.send(t, { messages: out.messages, pending: out.pending });
        return this.markHandled(t, waiting);
      }
      // Patient notice before the first reply, unless this reply is about an emergency (that comes first).
      if (!out.escalate?.urgent) await this.sendNotice(t, convo, settings, out.lang ?? lang);
      await this.send(t, out.escalate && !out.messages.length ? { ...out, messages: [{ type: 'text', text: msg(out.lang ?? lang).handoff }] } : out);
      await this.markHandled(t, waiting);
    });
  }

  /** The automated-assistant notice, once per patient, before the assistant's first message. */
  private async sendNotice(
    t: InboundResult,
    convo: { patient: { id: string }; tenant: { name: string } },
    settings: { assistantName: string; greeting: string | null },
    lang: Lang,
  ) {
    const db = this.prisma.forTenant(t.tenantId);
    const patientConvos = await db.conversation.findMany({ where: { tenantId: t.tenantId, patientId: convo.patient.id }, select: { id: true } });
    const before = await db.message.count({ where: { tenantId: t.tenantId, conversationId: { in: patientConvos.map((c) => c.id) }, senderType: 'AI' } });
    if (!before) await this.messaging.send(t.tenantId, t.conversationId, { type: 'text', text: firstContactNotice(convo.tenant.name, settings.assistantName, settings.greeting, lang) }, { type: 'AI' });
  }

  /**
   * Turns new voice notes into text the assistant can read (stored on the message, so staff see it
   * too). Returns how many could not be transcribed.
   */
  private async transcribeVoiceNotes(t: InboundResult, batch: InboundRow[]): Promise<number> {
    let unheard = 0;
    for (const m of batch) {
      if (m.type !== 'audio') continue;
      const payload = (m.payload as { media?: MediaRef } | null) ?? {};
      const ref = payload.media;
      if (ref?.transcript) continue;
      if (!ref || ref.transcriptError || !this.llm.provider.transcribe) {
        unheard++;
        continue;
      }
      let transcript = '';
      let error: string | undefined;
      try {
        const file = await this.media.download(t.tenantId, ref.id);
        const r = await this.llm.provider.transcribe(file.bytes, file.mimeType);
        await this.agent.logUsage({ tenantId: t.tenantId, conversationId: t.conversationId }, r.usage, r.model, 'transcribe');
        transcript = r.text.replace(/\s+/g, ' ').trim().slice(0, 2000);
        if (!transcript || /^\[?unclear\]?$/i.test(transcript)) error = 'No clear speech';
      } catch (e) {
        error = (e as Error).message.slice(0, 200);
        this.log.warn(`Voice note not transcribed: ${error}`);
      }
      const media = { ...ref, ...(error ? { transcriptError: error } : { transcript }) };
      await this.prisma.forTenant(t.tenantId).message.update({
        where: { id: m.id },
        data: { payload: { ...payload, media } as unknown as Prisma.InputJsonValue, ...(error ? {} : { body: `[Voice message] ${transcript}` }) },
      });
      if (error) unheard++;
    }
    return unheard;
  }
}
