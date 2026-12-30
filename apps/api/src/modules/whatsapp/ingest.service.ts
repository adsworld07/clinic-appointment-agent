import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, type MessageStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { QueueService, QUEUES } from '../../common/queue/queue.service.js';
import { MockTransport } from './transport.js';
import { AccountHealthService, type AccountUpdateValue } from './account-health.service.js';
import { TemplatesService, type TemplateStatusEvent } from './templates.service.js';
import { optWord } from '../assistant/language.js';

// ── The parts of Meta's webhook payload we use ──
interface WaContact {
  wa_id: string;
  profile?: { name?: string };
}
export interface WaInboundMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string; description?: string } };
  button?: { payload?: string; text?: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  image?: { id?: string; mime_type?: string; caption?: string };
  document?: { id?: string; mime_type?: string; caption?: string; filename?: string };
  audio?: { id?: string; mime_type?: string; voice?: boolean };
  video?: { id?: string; mime_type?: string; caption?: string };
}
interface WaStatus {
  id: string;
  /** sent | delivered | read | failed (others ignored) */
  status: string;
  timestamp: string;
  recipient_id: string;
  pricing?: { billable?: boolean; category?: string };
  errors?: { code: number; title?: string; message?: string; error_data?: { details?: string } }[];
}
interface WaChangeValue {
  messaging_product?: string;
  metadata?: { phone_number_id: string; display_phone_number?: string };
  contacts?: WaContact[];
  messages?: WaInboundMessage[];
  statuses?: WaStatus[];
}
export interface WaWebhookPayload {
  object?: string;
  entry?: { id: string; changes?: { field: string; value: WaChangeValue }[] }[];
}


const RANK: Record<MessageStatus, number> = { RECEIVED: 0, QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3, FAILED: 4 };

const media = (x: { id?: string; mime_type?: string; caption?: string } | undefined, filename?: string): Record<string, unknown> | null =>
  x?.id
    ? { media: { id: x.id, mimeType: x.mime_type ?? 'application/octet-stream', ...(filename ? { filename: filename.slice(0, 200) } : {}), ...(x.caption?.trim() ? { caption: true } : {}) } }
    : null;

/** Plain-text summary of any inbound message, for the inbox and for the AI. */
export function describeInbound(m: WaInboundMessage): { body: string | null; payload: Record<string, unknown> | null } {
  switch (m.type) {
    case 'text':
      return { body: m.text?.body ?? '', payload: null };
    case 'interactive': {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      return { body: r?.title ?? null, payload: r ? { replyId: r.id } : null };
    }
    case 'button':
      return { body: m.button?.text ?? null, payload: m.button?.payload ? { replyId: m.button.payload } : null };
    case 'location':
      return { body: `[Location] ${m.location?.name ?? ''} ${m.location?.address ?? ''}`.trim(), payload: { ...m.location } };
    case 'image':
      return { body: m.image?.caption ? `[Photo] ${m.image.caption}` : '[Photo]', payload: media(m.image) };
    case 'document':
      return { body: `[Document] ${m.document?.filename ?? ''}${m.document?.caption ? ` ${m.document.caption}` : ''}`.trim(), payload: media(m.document, m.document?.filename) };
    case 'audio':
      return { body: '[Voice message]', payload: media(m.audio) };
    case 'video':
      return { body: m.video?.caption ? `[Video] ${m.video.caption}` : '[Video]', payload: media(m.video) };
    case 'sticker':
      return { body: '[Sticker]', payload: null };
    default:
      return { body: `[Unsupported message: ${m.type}]`, payload: null };
  }
}

export interface InboundResult {
  tenantId: string;
  conversationId: string;
  messageId: string;
  optOut: 'out' | 'in' | null;
}

@Injectable()
export class IngestService implements OnModuleInit {
  private readonly log = new Logger('WhatsAppIngest');

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    private readonly mock: MockTransport,
    private readonly templates: TemplatesService,
    private readonly health: AccountHealthService,
  ) {}

  onModuleInit() {
    this.queues.process<{ eventId: string }>(QUEUES.webhooks, (job) => this.processEvent(job.data.eventId), 10);
    this.mock.onStatus = (phoneNumberId, id, status, recipient) =>
      this.applyStatus(phoneNumberId, { id, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: recipient });
  }

  /** Stores a delivery and queues it. Called by the webhook endpoint and by the simulator. */
  async accept(payload: WaWebhookPayload, provider: 'meta' | 'mock') {
    const ev = await this.prisma.admin.webhookEvent.create({
      data: { provider, signatureValid: true, payload: payload as Prisma.InputJsonValue },
      select: { id: true },
    });
    await this.queues.add(QUEUES.webhooks, 'event', { eventId: ev.id }, { jobId: ev.id });
    return ev.id;
  }

  async processEvent(eventId: string) {
    const ev = await this.prisma.admin.webhookEvent.findUnique({ where: { id: eventId } });
    if (!ev || ev.processedAt) return;
    const payload = ev.payload as WaWebhookPayload;
    const problems: string[] = [];
    let tenantId: string | null = null;

    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field === 'account_update') {
          const affected = await this.health.applyAccountUpdate(entry.id, change.value as unknown as AccountUpdateValue);
          if (affected[0]) tenantId = affected[0];
          continue;
        }
        if (change.field === 'message_template_status_update') {
          await this.templates.applyStatusEvent(entry.id, change.value as unknown as TemplateStatusEvent);
          continue;
        }
        if (change.field !== 'messages') continue;
        const v = change.value;
        const phoneNumberId = v.metadata?.phone_number_id;
        if (!phoneNumberId) continue;
        for (const m of v.messages ?? []) {
          const contact = v.contacts?.find((c) => c.wa_id === m.from) ?? v.contacts?.[0];
          const r = await this.handleInbound(phoneNumberId, m, contact?.profile?.name);
          if (!r) problems.push(`No connected clinic for phone_number_id ${phoneNumberId}`);
          else tenantId = r.tenantId;
        }
        for (const s of v.statuses ?? []) await this.applyStatus(phoneNumberId, s);
      }
    }
    await this.prisma.admin.webhookEvent.update({
      where: { id: eventId },
      data: { processedAt: new Date(), tenantId, error: problems.length ? [...new Set(problems)].join('; ') : null },
    });
  }

  /**
   * Routes one inbound message to its clinic by the number it was sent TO (phone_number_id),
   * never by the sender. Returns null for a number no clinic has connected.
   * Duplicate deliveries (same wamid) are ignored.
   */
  async handleInbound(phoneNumberId: string, m: WaInboundMessage, profileName?: string): Promise<InboundResult | null> {
    // A clinic whose access needs reconnecting still receives patients' messages (staff can see them); replies wait for reconnection.
    const account = await this.prisma.admin.whatsAppAccount.findFirst({ where: { phoneNumberId, status: { in: ['CONNECTED', 'NEEDS_RECONNECT'] } }, select: { tenantId: true } });
    if (!account) {
      this.log.warn(`Inbound message for unknown number ${phoneNumberId}`);
      return null;
    }
    const tenantId = account.tenantId;
    const { body, payload } = describeInbound(m);
    // WhatsApp timestamps have 1-second resolution, so messages are ordered by when we received
    // them; the patient's own send time is kept in sent_at and drives the 24-hour reply window.
    const sentAt = new Date(Math.min(Number(m.timestamp) * 1000 || Date.now(), Date.now()));
    const optOut: InboundResult['optOut'] = m.type === 'text' ? optWord(body ?? '') : null;

    // Two first messages from a new patient can race to create the patient/conversation rows.
    // The loser gets a unique-constraint error and simply tries again (the rows exist by then).
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await this.prisma.tenantTx(tenantId, async (tx) => {
        const dup = await tx.message.findUnique({ where: { waMessageId: m.id }, select: { id: true } });
        if (dup) return null;
        const patient = await tx.patient.upsert({
          where: { tenantId_phone_memberKey: { tenantId, phone: m.from, memberKey: '' } },
          create: { tenantId, phone: m.from, name: profileName?.slice(0, 150) || null },
          update: {},
          select: { id: true, name: true },
        });
        if (!patient.name && profileName) await tx.patient.update({ where: { id: patient.id }, data: { name: profileName.slice(0, 150) } });
        if (optOut === 'out') await tx.patient.update({ where: { id: patient.id }, data: { optedOutAt: new Date(), consentStatus: 'WITHDRAWN' } });
        if (optOut === 'in') await tx.patient.update({ where: { id: patient.id }, data: { optedOutAt: null } });

        const convo = await tx.conversation.upsert({
          where: { tenantId_patientId: { tenantId, patientId: patient.id } },
          create: { tenantId, patientId: patient.id, waId: m.from },
          update: {},
          select: { id: true },
        });
        const msg = await tx.message.create({
          data: {
            tenantId,
            conversationId: convo.id,
            direction: 'INBOUND',
            waMessageId: m.id,
            type: m.type,
            body,
            payload: (payload as Prisma.InputJsonValue) ?? undefined,
            status: 'RECEIVED',
            senderType: 'PATIENT',
            sentAt,
          },
          select: { id: true },
        });
        await tx.conversation.update({
          where: { id: convo.id },
          data: { lastMessageAt: new Date(), lastInboundAt: sentAt, unreadCount: { increment: 1 }, lastMessagePreview: body?.slice(0, 200), status: 'OPEN' },
        });
        return { tenantId, conversationId: convo.id, messageId: msg.id, optOut };
      });
        if (!result) return { tenantId, conversationId: '', messageId: '', optOut: null }; // duplicate delivery
        await this.queues.add(QUEUES.conversation, 'turn', result, { jobId: `turn-${result.messageId}`, attempts: 3 });
        return result;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        const already = await this.prisma.admin.message.findUnique({ where: { waMessageId: m.id }, select: { id: true } });
        if (already) return { tenantId, conversationId: '', messageId: '', optOut: null }; // same delivery processed in parallel
        if (attempt >= 3) throw e;
      }
    }
  }

  /** Delivery receipts. Status only moves forward (sent → delivered → read); failures always apply. */
  async applyStatus(phoneNumberId: string, s: WaStatus) {
    const map: Record<string, MessageStatus> = { sent: 'SENT', delivered: 'DELIVERED', read: 'READ', failed: 'FAILED' };
    const next = map[s.status];
    if (!next) return;
    const found = await this.prisma.admin.message.findUnique({ where: { waMessageId: s.id }, select: { id: true, tenantId: true } });
    if (!found) {
      // The send job may not have stored the wamid yet: retry this event shortly.
      throw new Error(`Status for unknown message ${s.id.slice(0, 24)}… (${phoneNumberId})`);
    }
    const at = new Date(Number(s.timestamp) * 1000 || Date.now());
    const lower = (Object.keys(RANK) as MessageStatus[]).filter((k) => RANK[k] < RANK[next]);
    const err = s.errors?.[0];
    await this.prisma.forTenant(found.tenantId).message.updateMany({
      where: { id: found.id, ...(next === 'FAILED' ? {} : { status: { in: lower } }) },
      data: {
        status: next,
        ...(next === 'SENT' ? { sentAt: at } : {}),
        ...(next === 'DELIVERED' ? { deliveredAt: at } : {}),
        ...(next === 'READ' ? { readAt: at } : {}),
        ...(err ? { errorCode: String(err.code), errorMessage: (err.error_data?.details ?? err.message ?? err.title ?? '').slice(0, 500) } : {}),
        ...(s.pricing ? { pricingCategory: s.pricing.category ?? null, billable: s.pricing.billable ?? null } : {}),
      },
    });
  }

  /** Builds a Meta-shaped payload for a simulated patient message (test number only). */
  static simulatedPayload(
    phoneNumberId: string,
    from: string,
    name: string,
    content: { text?: string; replyId?: string; replyTitle?: string; media?: { kind: 'audio' | 'image' | 'document'; id: string; mimeType: string; filename?: string } },
  ): WaWebhookPayload {
    const base = { from, id: `wamid.SIM.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)) };
    const md = content.media;
    const message: WaInboundMessage = md
      ? md.kind === 'audio'
        ? { ...base, type: 'audio', audio: { id: md.id, mime_type: md.mimeType, voice: true } }
        : md.kind === 'image'
          ? { ...base, type: 'image', image: { id: md.id, mime_type: md.mimeType, caption: content.text } }
          : { ...base, type: 'document', document: { id: md.id, mime_type: md.mimeType, filename: md.filename, caption: content.text } }
      : content.replyId
        ? { ...base, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: content.replyId, title: content.replyTitle ?? content.replyId } } }
        : { ...base, type: 'text', text: { body: content.text ?? '' } };
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'SIMULATED',
          changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, contacts: [{ wa_id: from, profile: { name } }], messages: [message] } }],
        },
      ],
    };
  }
}
