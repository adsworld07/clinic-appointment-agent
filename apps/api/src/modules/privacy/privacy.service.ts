import { Inject, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import type { Request } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { QueueService, QUEUES } from '../../common/queue/queue.service.js';
import { ENV, type Env } from '../../config/env.js';

const DAY = 86400_000;
/** Raw webhook deliveries (which contain patient messages) are kept this long for debugging. */
export const WEBHOOK_RETENTION_DAYS = 30;

/**
 * Patients' and clinics' data rights: export everything held about a patient, erase a patient,
 * export a whole clinic, and delete old message text on a schedule.
 */
@Injectable()
export class PrivacyService implements OnApplicationBootstrap {
  private readonly log = new Logger('Privacy');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly queues: QueueService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap() {
    this.queues.process(QUEUES.maintenance, () => this.dailyMaintenance(), 1);
    if (this.env.RUN_WORKERS && this.env.NODE_ENV !== 'test') {
      await this.queues.queue(QUEUES.maintenance).upsertJobScheduler('daily-maintenance', { pattern: '30 3 * * *', tz: 'UTC' }, { name: 'daily', data: {} });
    }
  }

  /** Everything the clinic holds about one patient (for a patient's access request). */
  async exportPatient(tenantId: string, patientId: string, userId: string, req: Request) {
    const db = this.prisma.forTenant(tenantId);
    const patient = await db.patient.findFirst({
      where: { tenantId, id: patientId },
      select: { id: true, name: true, phone: true, email: true, dateOfBirth: true, notes: true, consentStatus: true, consentAt: true, optedOutAt: true, createdAt: true, deletedAt: true },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    // Family members booked through this patient's WhatsApp are part of what this number holds.
    const family = await db.patient.findMany({ where: { tenantId, contactId: patientId }, select: { id: true, name: true, relation: true, dateOfBirth: true, createdAt: true } });
    const appointments = await db.appointment.findMany({
      where: { tenantId, patientId: { in: [patientId, ...family.map((f) => f.id)] } },
      orderBy: { startsAt: 'asc' },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        source: true,
        reason: true,
        cancelledReason: true,
        createdAt: true,
        doctor: { select: { name: true } },
        patient: { select: { name: true } },
        events: { select: { type: true, fromStatus: true, toStatus: true, actorType: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    const messages = await db.message.findMany({
      where: { tenantId, conversation: { patientId } },
      orderBy: { createdAt: 'asc' },
      select: { direction: true, senderType: true, type: true, body: true, status: true, createdAt: true },
    });
    const notifications = await db.appointmentNotification.findMany({
      where: { tenantId, appointmentId: { in: appointments.map((a) => a.id) } },
      select: { appointmentId: true, kind: true, status: true, createdAt: true },
    });
    await this.audit.log({ action: 'patient.exported', tenantId, actorUserId: userId, entityType: 'patient', entityId: patientId, req });
    return { exportedAt: new Date(), patient, familyMembers: family, appointments, whatsappMessages: messages, notifications };
  }

  /**
   * Erases a patient: personal details and message text are removed, upcoming appointments are
   * cancelled. Appointment times and the audit trail remain (without personal details) so the
   * clinic's records stay consistent. Cannot be undone.
   */
  async erasePatient(tenantId: string, patientId: string, userId: string, req: Request) {
    const p = await this.prisma.forTenant(tenantId).patient.findFirst({ where: { tenantId, id: patientId }, select: { id: true, phone: true, contactId: true } });
    if (!p) throw new NotFoundException('Patient not found');
    // Erasing the owner of a WhatsApp number also erases the family members booked through it,
    // because their records carry that number.
    const family = p.contactId ? [] : await this.prisma.forTenant(tenantId).patient.findMany({ where: { tenantId, contactId: patientId }, select: { id: true } });
    for (const f of family) await this.erasePatientOnly(tenantId, f.id, userId);
    const phone = await this.erasePatientOnly(tenantId, patientId, userId);
    // Raw webhook copies of this patient's messages (platform data, outside clinic RLS).
    if (!p.contactId && /^\d{6,15}$/.test(phone)) {
      await this.prisma.admin.$executeRaw`DELETE FROM webhook_events WHERE tenant_id = ${tenantId}::uuid AND payload::text LIKE ${`%"${phone}"%`}`;
    }
    await this.audit.log({ action: 'patient.erased', tenantId, actorUserId: userId, entityType: 'patient', entityId: patientId, metadata: family.length ? { familyMembersErased: family.length } : undefined, req });
  }

  private async erasePatientOnly(tenantId: string, patientId: string, userId: string): Promise<string> {
    const now = new Date();
    return this.prisma.tenantTx(tenantId, async (tx) => {
      const p = await tx.patient.findFirst({ where: { tenantId, id: patientId }, select: { id: true, phone: true } });
      if (!p) throw new NotFoundException('Patient not found');
      const upcoming = await tx.appointment.findMany({ where: { tenantId, patientId, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gte: now } }, select: { id: true, status: true } });
      for (const a of upcoming) {
        await tx.appointment.update({ where: { id: a.id }, data: { status: 'CANCELLED', cancelledReason: 'Patient data erased' } });
        await tx.appointmentEvent.create({ data: { tenantId, appointmentId: a.id, type: 'cancelled', fromStatus: a.status, toStatus: 'CANCELLED', actorType: 'STAFF', actorId: userId } });
      }
      await tx.appointment.updateMany({ where: { tenantId, patientId }, data: { reason: null } });
      const convos = await tx.conversation.findMany({ where: { tenantId, patientId }, select: { id: true } });
      const ids = convos.map((c) => c.id);
      await tx.message.updateMany({ where: { tenantId, conversationId: { in: ids } }, data: { body: null, payload: Prisma.DbNull, errorMessage: null, reviewNote: null } });
      await tx.conversation.updateMany({
        where: { tenantId, id: { in: ids } },
        data: { waId: `erased-${patientId}`, lastMessagePreview: null, pendingAction: Prisma.DbNull, status: 'CLOSED', needsAttention: false, attentionReason: null, unreadCount: 0 },
      });
      await tx.patient.update({
        where: { id: patientId },
        data: { name: null, email: null, dateOfBirth: null, notes: null, phone: `erased-${patientId}`, optedOutAt: now, consentStatus: 'WITHDRAWN', deletedAt: now },
      });
      return p.phone;
    });
  }

  /** The clinic's complete data as one JSON document (owner only). */
  async exportClinic(tenantId: string, userId: string, req: Request) {
    const db = this.prisma.forTenant(tenantId);
    const t = { where: { tenantId } };
    const data = {
      exportedAt: new Date(),
      clinic: await db.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      team: await db.tenantUser.findMany({ ...t, select: { role: true, createdAt: true, user: { select: { name: true, email: true } } } }),
      clinicHours: await db.clinicHours.findMany(t),
      holidays: await db.clinicHoliday.findMany(t),
      doctors: await db.doctor.findMany({ ...t, include: { availability: true, timeOff: true } }),
      patients: await db.patient.findMany(t),
      appointments: await db.appointment.findMany({ ...t, include: { events: true } }),
      conversations: await db.conversation.findMany(t),
      messages: await db.message.findMany({ ...t, omit: { payload: true }, orderBy: { createdAt: 'asc' } }),
      notifications: await db.appointmentNotification.findMany(t),
      assistantSettings: await db.aiSettings.findMany(t),
      knowledgeBase: await db.knowledgeItem.findMany(t),
    };
    await this.audit.log({ action: 'tenant.exported', tenantId, actorUserId: userId, entityType: 'tenant', entityId: tenantId, req });
    return data;
  }

  async setRetention(tenantId: string, days: number | null, userId: string, req: Request) {
    await this.prisma.forTenant(tenantId).tenant.update({ where: { id: tenantId }, data: { messageRetentionDays: days } });
    await this.audit.log({ action: 'tenant.retention_updated', tenantId, actorUserId: userId, entityType: 'tenant', entityId: tenantId, metadata: { days }, req });
    return { messageRetentionDays: days };
  }

  /** Runs once a day: removes message text past each clinic's retention period and old webhook payloads. */
  async dailyMaintenance(now = new Date()) {
    const messages = await this.purgeOldMessages(now);
    const hooks = await this.prisma.admin.webhookEvent.deleteMany({ where: { receivedAt: { lt: new Date(now.getTime() - WEBHOOK_RETENTION_DAYS * DAY) } } });
    this.log.log(`Daily maintenance: cleared ${messages} old messages, deleted ${hooks.count} old webhook deliveries`);
    return { messages, webhookEvents: hooks.count };
  }

  /** Clears message text older than each clinic's retention setting. Returns how many messages were cleared. */
  async purgeOldMessages(now = new Date()) {
    let messages = 0;
    const tenants = await this.prisma.admin.tenant.findMany({ where: { messageRetentionDays: { not: null } }, select: { id: true, messageRetentionDays: true } });
    for (const t of tenants) {
      const before = new Date(now.getTime() - t.messageRetentionDays! * DAY);
      const r = await this.prisma
        .forTenant(t.id)
        .message.updateMany({ where: { tenantId: t.id, createdAt: { lt: before }, OR: [{ body: { not: null } }, { payload: { not: Prisma.DbNull } }] }, data: { body: null, payload: Prisma.DbNull } });
      messages += r.count;
    }
    return messages;
  }
}
