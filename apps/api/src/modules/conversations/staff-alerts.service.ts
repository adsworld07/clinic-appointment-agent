import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { QueueService, QUEUES } from '../../common/queue/queue.service.js';
import { EmailService } from '../../common/email/email.service.js';
import { ENV, type Env } from '../../config/env.js';

interface AlertJob {
  tenantId: string;
  conversationId: string;
  reason: string;
  urgent: boolean;
}

/** Non-urgent alerts for the same chat are sent at most this often. */
const THROTTLE_MS = 10 * 60_000;

/**
 * Tells clinic staff by email when a patient needs a person (hand-over, emergency, voice note,
 * a message in a chat staff are handling). Owners, admins and staff get them unless they turned
 * them off; doctors do not. The dashboard also alerts with sound and desktop notifications.
 */
@Injectable()
export class StaffAlertsService implements OnModuleInit {
  private readonly log = new Logger('StaffAlerts');

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    private readonly email: EmailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    this.queues.process<AlertJob>(QUEUES.alerts, (job) => this.deliver(job.data), 5);
  }

  /** Queues an alert unless one went out for this chat in the last few minutes (urgent ones always go). */
  async notify(tenantId: string, conversationId: string, reason: string, urgent = false) {
    const now = new Date();
    const claimed = await this.prisma.forTenant(tenantId).conversation.updateMany({
      where: { tenantId, id: conversationId, ...(urgent ? {} : { OR: [{ alertedAt: null }, { alertedAt: { lt: new Date(now.getTime() - THROTTLE_MS) } }] }) },
      data: { alertedAt: now },
    });
    if (!claimed.count) return false;
    await this.queues.add(QUEUES.alerts, 'alert', { tenantId, conversationId, reason: reason.slice(0, 300), urgent } satisfies AlertJob);
    return true;
  }

  async deliver(job: AlertJob) {
    const db = this.prisma.forTenant(job.tenantId);
    const convo = await db.conversation.findFirst({
      where: { tenantId: job.tenantId, id: job.conversationId },
      select: { patient: { select: { name: true, phone: true } }, tenant: { select: { name: true } } },
    });
    if (!convo) return;
    const members = await db.tenantUser.findMany({
      where: { tenantId: job.tenantId, handoverAlerts: true, role: { in: ['OWNER', 'ADMIN', 'STAFF'] } },
      select: { user: { select: { email: true } } },
    });
    const who = `${convo.patient.name ?? 'A patient'} (number ending ${convo.patient.phone.slice(-4)})`;
    const link = `${this.env.APP_URL}/conversations?c=${job.conversationId}`;
    const subject = `${job.urgent ? 'URGENT: ' : ''}A patient needs a person — ${convo.tenant.name}`;
    const text = [
      `${who} needs someone from the clinic on WhatsApp.`,
      '',
      `Why: ${job.reason}`,
      '',
      `Open the chat: ${link}`,
      '',
      'You get these emails because you are on the clinic team in ClinicDesk. You can turn them off on your account page.',
    ].join('\n');
    let failed = 0;
    for (const m of members) {
      try {
        await this.email.send({ to: m.user.email, subject, text });
      } catch (e) {
        failed++;
        this.log.warn(`Alert email failed: ${(e as Error).message}`);
      }
    }
    if (failed && failed === members.length) throw new Error('Could not send any staff alert email'); // retried by the queue
  }
}
