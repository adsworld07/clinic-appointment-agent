import { ConflictException, Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import type { Job } from 'bullmq';
import type { Prisma, SenderType } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { QueueService, QUEUES } from '../../common/queue/queue.service.js';
import { GraphError } from './graph.client.js';
import { AccountHealthService, isCredentialError } from './account-health.service.js';
import { TransportRegistry, type OutgoingContent } from './transport.js';
import { ENV, developerConnectionsAllowed, type Env } from '../../config/env.js';

/** WhatsApp allows free-form replies only within 24 hours of the patient's last message. */
export const SERVICE_WINDOW_MS = 24 * 3600 * 1000;

export function windowState(lastInboundAt: Date | null, now = new Date()) {
  const closesAt = lastInboundAt ? new Date(lastInboundAt.getTime() + SERVICE_WINDOW_MS) : null;
  return { open: !!closesAt && closesAt > now, closesAt };
}

/** What we show in the inbox for an outgoing message. */
export function displayText(c: OutgoingContent): string {
  switch (c.type) {
    case 'text':
      return c.text;
    case 'buttons':
      return `${c.text}\n${c.buttons.map((b) => `[${b.title}]`).join(' ')}`;
    case 'list':
      return `${c.text}\n${c.rows.map((r) => `• ${r.title}`).join('\n')}`;
    case 'template':
      return c.preview ?? `[Template ${c.name}] ${c.bodyParams.join(' · ')}`;
  }
}

export interface Sender {
  type: SenderType;
  userId?: string;
}

interface SendJob {
  tenantId: string;
  messageId: string;
}

@Injectable()
export class MessagingService implements OnModuleInit {
  private readonly log = new Logger('WhatsAppSend');

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    private readonly transports: TransportRegistry,
    private readonly health: AccountHealthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    this.queues.process<SendJob>(QUEUES.outbound, (job) => this.deliver(job), 10);
  }

  /**
   * Queues a message to a patient. Free-form content needs an open 24-hour window;
   * outside it only approved templates may be sent, and never to patients who opted out.
   */
  async send(tenantId: string, conversationId: string, content: OutgoingContent, sender: Sender, opts: { proactive?: boolean } = {}) {
    const db = this.prisma.forTenant(tenantId);
    const convo = await db.conversation.findFirst({
      where: { tenantId, id: conversationId },
      select: { id: true, lastInboundAt: true, patient: { select: { optedOutAt: true } } },
    });
    if (!convo) throw new NotFoundException('Conversation not found');
    const account = await db.whatsAppAccount.findFirst({ where: { tenantId, status: 'CONNECTED' }, select: { id: true } });
    if (!account) throw new ConflictException({ message: 'WhatsApp is not connected for this clinic', code: 'WHATSAPP_NOT_CONNECTED' });
    if (content.type !== 'template' && !windowState(convo.lastInboundAt).open) {
      throw new ConflictException({
        message: 'More than 24 hours have passed since the patient’s last message. WhatsApp only allows approved template messages now.',
        code: 'WINDOW_CLOSED',
      });
    }
    if (opts.proactive && convo.patient.optedOutAt) {
      throw new ConflictException({ message: 'This patient has opted out of WhatsApp messages', code: 'OPTED_OUT' });
    }

    const text = displayText(content);
    const msg = await this.prisma.tenantTx(tenantId, async (tx) => {
      const m = await tx.message.create({
        data: {
          tenantId,
          conversationId,
          direction: 'OUTBOUND',
          type: content.type,
          body: text,
          payload: content as unknown as Prisma.InputJsonValue,
          status: 'QUEUED',
          senderType: sender.type,
          senderUserId: sender.userId,
        },
        select: { id: true, body: true, status: true, senderType: true, createdAt: true, direction: true, type: true },
      });
      await tx.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: m.createdAt, lastMessagePreview: text.slice(0, 200) } });
      return m;
    });
    await this.queues.add(QUEUES.outbound, 'send', { tenantId, messageId: msg.id } satisfies SendJob, { jobId: `send-${msg.id}` });
    return msg;
  }

  /** Worker: hands one queued message to WhatsApp. Temporary failures are retried with backoff. */
  private async deliver(job: Job<SendJob>) {
    const { tenantId, messageId } = job.data;
    const db = this.prisma.forTenant(tenantId);
    const m = await db.message.findFirst({
      where: { tenantId, id: messageId },
      select: { status: true, payload: true, conversation: { select: { waId: true } } },
    });
    if (!m || m.status !== 'QUEUED') return; // already handled
    const account = await db.whatsAppAccount.findFirst({ where: { tenantId, status: 'CONNECTED' }, select: { id: true, provider: true, phoneNumberId: true, accessTokenEnc: true, developerConnection: true } });
    if (!account) return this.fail(tenantId, messageId, 'NOT_CONNECTED', 'WhatsApp was disconnected before the message could be sent');
    // A developer test connection must never send from a production server, even if one is in the database.
    if (account.developerConnection && !developerConnectionsAllowed(this.env)) {
      return this.fail(tenantId, messageId, 'DEVELOPER_CONNECTION', 'This number was connected for testing and cannot send from a production server. Connect it with Facebook instead.');
    }

    try {
      const { waMessageId } = await this.transports.for(account).send(account, m.conversation.waId, m.payload as unknown as OutgoingContent);
      await db.message.updateMany({ where: { id: messageId, status: 'QUEUED' }, data: { waMessageId, status: 'SENT', sentAt: new Date() } });
    } catch (e) {
      // Our access is no longer valid: never retry; flag the clinic to reconnect (once).
      if (isCredentialError(e)) {
        await this.health.onCredentialError(tenantId, account.id, e, 'send');
        return this.fail(tenantId, messageId, String(e.code), 'WhatsApp needs reconnecting: Meta no longer accepts ClinicDesk’s access');
      }
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      const retryable = !(e instanceof GraphError) || e.retryable;
      if (retryable && !lastAttempt) throw e;
      const err = e as Error & { code?: number };
      this.log.warn(`Message ${messageId} failed: ${err.message}`);
      await this.fail(tenantId, messageId, String(err.code ?? 'SEND_FAILED'), err.message);
    }
  }

  private async fail(tenantId: string, messageId: string, code: string, message: string) {
    await this.prisma.forTenant(tenantId).message.updateMany({ where: { id: messageId }, data: { status: 'FAILED', errorCode: code, errorMessage: message.slice(0, 500) } });
  }
}
