import { Inject, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import { addDays, localDate, localTime, zonedToUtc } from '@clinic/shared';
import { Prisma, type NotificationKind } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { QueueService, QUEUES } from '../../common/queue/queue.service.js';
import { ENV, type Env } from '../../config/env.js';
import { AppointmentsService, type AppointmentChange } from '../appointments/appointments.service.js';
import { MessagingService, windowState } from '../whatsapp/messaging.service.js';
import { TemplatesService } from '../whatsapp/templates.service.js';
import { renderTemplate, TEMPLATE_LANGUAGE, type TemplateKey } from '../whatsapp/templates.js';

export interface NotifyJob {
  tenantId: string;
  appointmentId: string;
  kind: NotificationKind;
  /** ISO time of the appointment this notification is about. */
  startsAt: string;
}

const HOUR = 3600_000;
const MIN = 60_000;

/** When each reminder is due, and the latest it may still go out. */
export const REMINDERS = {
  REMINDER_24H: { before: 24 * HOUR, notLaterThan: 3 * HOUR },
  REMINDER_2H: { before: 2 * HOUR, notLaterThan: 15 * MIN },
} as const;

const TEMPLATE_FOR: Record<NotificationKind, TemplateKey> = {
  REMINDER_24H: 'appointment_reminder',
  REMINDER_2H: 'appointment_reminder',
  CONFIRMED: 'appointment_confirmed',
  RESCHEDULED: 'appointment_rescheduled',
  CANCELLED: 'appointment_cancelled',
  FOLLOW_UP: 'follow_up_reminder',
  NO_SHOW: 'missed_appointment',
  FEEDBACK: 'visit_feedback',
  DOCTOR_UNAVAILABLE: 'doctor_unavailable',
};

/** How long after a completed visit the feedback request goes out. */
export const FEEDBACK_DELAY_MS = 3 * HOUR;
/** Follow-up messages go out on the follow-up date between these local hours. */
const FOLLOW_UP_HOURS = { from: '09:30', to: '19:00' };

/**
 * Patient notifications on WhatsApp: reminders before appointments, and a message when staff
 * confirm, move or cancel an appointment. (When the assistant does it, the patient already got
 * the answer in the chat.) Every notification is sent at most once and respects opt-outs.
 */
@Injectable()
export class NotificationsService implements OnApplicationBootstrap {
  private readonly log = new Logger('Notifications');

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    private readonly appointments: AppointmentsService,
    private readonly messaging: MessagingService,
    private readonly templates: TemplatesService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap() {
    this.appointments.changes.on('change', (c) => void this.onChange(c).catch((e: Error) => this.log.error(`Could not queue notification: ${e.message}`)));
    this.queues.process<NotifyJob | Record<string, never>>(
      QUEUES.notifications,
      async (job) => {
        if (job.name === 'sweep') return (await this.sweep()) + (await this.sweepFollowUps());
        return this.deliver(job.data as NotifyJob);
      },
      5,
    );
    if (this.env.RUN_WORKERS && this.env.NODE_ENV !== 'test') {
      // Checks for due reminders every 5 minutes (one schedule shared by all API instances).
      await this.queues.queue(QUEUES.notifications).upsertJobScheduler('reminder-sweep', { every: 5 * MIN }, { name: 'sweep', data: {} });
    }
  }

  private async onChange(c: AppointmentChange) {
    if (c.actor.type !== 'STAFF') return;
    if (c.kind === 'no_show' || c.kind === 'completed') {
      const t = await this.prisma.forTenant(c.tenantId).tenant.findUniqueOrThrow({ where: { id: c.tenantId }, select: { noShowMessage: true, feedbackMessage: true } });
      const job = { tenantId: c.tenantId, appointmentId: c.appointment.id, startsAt: c.appointment.startsAt.toISOString() };
      if (c.kind === 'no_show' && t.noShowMessage) await this.enqueue({ ...job, kind: 'NO_SHOW' }, 10 * MIN);
      if (c.kind === 'completed' && t.feedbackMessage) await this.enqueue({ ...job, kind: 'FEEDBACK' }, FEEDBACK_DELAY_MS);
      return;
    }
    const kind: NotificationKind | null =
      c.kind === 'cancelled'
        ? 'CANCELLED'
        : c.kind === 'rescheduled'
          ? 'RESCHEDULED'
          : c.kind === 'confirmed' || (c.kind === 'booked' && c.appointment.status === 'CONFIRMED')
            ? 'CONFIRMED'
            : null;
    if (!kind) return;
    const t = await this.prisma.forTenant(c.tenantId).tenant.findUniqueOrThrow({ where: { id: c.tenantId }, select: { notifyOnChanges: true } });
    if (!t.notifyOnChanges) return;
    await this.enqueue({ tenantId: c.tenantId, appointmentId: c.appointment.id, kind, startsAt: c.appointment.startsAt.toISOString() });
  }

  private enqueue(job: NotifyJob, delay?: number) {
    return this.queues.add(QUEUES.notifications, 'notify', job, { jobId: `n-${job.appointmentId}-${job.kind}-${new Date(job.startsAt).getTime()}`, ...(delay ? { delay } : {}) });
  }

  /**
   * A doctor cannot see patients on a date: optionally blocks new bookings that day, and tells every
   * patient booked with them so they can choose a new time (the assistant helps them reschedule).
   */
  async doctorUnavailable(tenantId: string, doctorId: string, date: string, opts: { blockBookings: boolean; reason?: string }) {
    const db = this.prisma.forTenant(tenantId);
    const t = await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
    const doctor = await db.doctor.findFirst({ where: { tenantId, id: doctorId, deletedAt: null }, select: { id: true } });
    if (!doctor) throw new NotFoundException('Doctor not found');
    const from = zonedToUtc(date, '00:00', t.timezone);
    const to = zonedToUtc(addDays(date, 1), '00:00', t.timezone);
    if (opts.blockBookings) {
      const covered = await db.doctorTimeOff.findFirst({ where: { tenantId, doctorId, startsAt: { lte: from }, endsAt: { gte: to } }, select: { id: true } });
      if (!covered) await db.doctorTimeOff.create({ data: { tenantId, doctorId, startsAt: from, endsAt: to, reason: opts.reason?.slice(0, 200) || 'Doctor unavailable' } });
    }
    const affected = await db.appointment.findMany({
      where: { tenantId, doctorId, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gte: from, lt: to } },
      select: { id: true, startsAt: true },
    });
    for (const a of affected) await this.enqueue({ tenantId, appointmentId: a.id, kind: 'DOCTOR_UNAVAILABLE', startsAt: a.startsAt.toISOString() });
    return { notified: affected.length, blocked: opts.blockBookings };
  }

  /** Follow-up messages due today (all clinics). */
  async sweepFollowUps(now = new Date()) {
    const due = await this.prisma.admin.appointment.findMany({
      where: {
        followUpOn: { lte: new Date(now.getTime() + 14 * HOUR) },
        status: 'COMPLETED',
        tenant: { status: { not: 'SUSPENDED' }, followUpMessage: true },
      },
      select: { id: true, tenantId: true, startsAt: true, followUpOn: true, tenant: { select: { timezone: true } } },
      take: 2000,
    });
    if (!due.length) return 0;
    const done = await this.prisma.admin.appointmentNotification.findMany({ where: { appointmentId: { in: due.map((d) => d.id) }, kind: 'FOLLOW_UP' }, select: { appointmentId: true } });
    const has = new Set(done.map((d) => d.appointmentId));
    let queued = 0;
    for (const a of due) {
      if (has.has(a.id) || !a.followUpOn) continue;
      const today = localDate(now, a.tenant.timezone);
      const time = localTime(now, a.tenant.timezone);
      const followUp = a.followUpOn.toISOString().slice(0, 10);
      // On the day (or up to a week late, e.g. after downtime), during the day.
      if (followUp > today || followUp < addDays(today, -7) || time < FOLLOW_UP_HOURS.from || time >= FOLLOW_UP_HOURS.to) continue;
      await this.enqueue({ tenantId: a.tenantId, appointmentId: a.id, kind: 'FOLLOW_UP', startsAt: a.startsAt.toISOString() });
      queued++;
    }
    return queued;
  }

  /** Finds reminders that are due now (all clinics) and queues them. Returns how many were queued. */
  async sweep(now = new Date()) {
    const horizon = new Date(now.getTime() + REMINDERS.REMINDER_24H.before);
    const due = await this.prisma.admin.appointment.findMany({
      where: {
        status: 'CONFIRMED',
        startsAt: { gt: new Date(now.getTime() + REMINDERS.REMINDER_2H.notLaterThan), lte: horizon },
        tenant: { status: { not: 'SUSPENDED' }, OR: [{ reminder24h: true }, { reminder2h: true }] },
      },
      select: { id: true, tenantId: true, startsAt: true, createdAt: true, tenant: { select: { reminder24h: true, reminder2h: true } } },
      take: 5000,
    });
    if (!due.length) return 0;
    const done = await this.prisma.admin.appointmentNotification.findMany({
      where: { appointmentId: { in: due.map((d) => d.id) }, kind: { in: ['REMINDER_24H', 'REMINDER_2H'] } },
      select: { appointmentId: true, kind: true, startsAt: true },
    });
    const has = new Set(done.map((d) => `${d.appointmentId}|${d.kind}|${d.startsAt.getTime()}`));
    let queued = 0;
    for (const a of due) {
      const left = a.startsAt.getTime() - now.getTime();
      for (const kind of ['REMINDER_24H', 'REMINDER_2H'] as const) {
        const r = REMINDERS[kind];
        const enabled = kind === 'REMINDER_24H' ? a.tenant.reminder24h : a.tenant.reminder2h;
        // Due, not too late, and booked before the reminder time (no "reminder" right after booking).
        if (!enabled || left > r.before || left <= r.notLaterThan || a.createdAt.getTime() > a.startsAt.getTime() - r.before) continue;
        // The 2-hour reminder makes the 24-hour one pointless once we are past it.
        if (kind === 'REMINDER_24H' && left <= REMINDERS.REMINDER_2H.before && a.tenant.reminder2h) continue;
        if (has.has(`${a.id}|${kind}|${a.startsAt.getTime()}`)) continue;
        await this.enqueue({ tenantId: a.tenantId, appointmentId: a.id, kind, startsAt: a.startsAt.toISOString() });
        queued++;
      }
    }
    return queued;
  }

  /** Sends one notification (or records why it was skipped). Safe to run twice. */
  async deliver(job: NotifyJob) {
    const { tenantId, appointmentId, kind } = job;
    const startsAt = new Date(job.startsAt);
    const db = this.prisma.forTenant(tenantId);
    const appt = await db.appointment.findFirst({
      where: { tenantId, id: appointmentId },
      select: {
        status: true,
        startsAt: true,
        doctorId: true,
        patientId: true,
        followUpOn: true,
        doctor: { select: { name: true } },
        patient: {
          select: {
            id: true,
            name: true,
            phone: true,
            optedOutAt: true,
            deletedAt: true,
            // Family members are reached through the person whose WhatsApp it is.
            contact: { select: { id: true, name: true, phone: true, optedOutAt: true, deletedAt: true } },
          },
        },
        tenant: { select: { name: true, timezone: true, feedbackLink: true } },
      },
    });
    if (!appt) return 'gone';

    // Claim it first: the unique key means a second run stops here.
    let claimId: string;
    try {
      const row = await db.appointmentNotification.create({ data: { tenantId, appointmentId, kind, startsAt, status: 'SKIPPED', detail: 'in progress' }, select: { id: true } });
      claimId = row.id;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'duplicate';
      throw e;
    }
    const finish = (status: 'SENT' | 'SKIPPED' | 'FAILED', detail: string | null, messageId?: string) =>
      db.appointmentNotification.update({ where: { id: claimId }, data: { status, detail, messageId } }).then(() => status);

    const isReminder = kind === 'REMINDER_24H' || kind === 'REMINDER_2H';
    if (isReminder && (appt.status !== 'CONFIRMED' || appt.startsAt.getTime() !== startsAt.getTime())) return finish('SKIPPED', 'Appointment changed or cancelled');
    if (isReminder && startsAt.getTime() - Date.now() <= REMINDERS.REMINDER_2H.notLaterThan) return finish('SKIPPED', 'Too close to the appointment');
    if (kind === 'NO_SHOW' && appt.status !== 'NO_SHOW') return finish('SKIPPED', 'Visit outcome changed');
    if (kind === 'FEEDBACK' && appt.status !== 'COMPLETED') return finish('SKIPPED', 'Visit outcome changed');
    if (kind === 'DOCTOR_UNAVAILABLE' && (!['PENDING', 'CONFIRMED'].includes(appt.status) || appt.startsAt.getTime() !== startsAt.getTime())) return finish('SKIPPED', 'Appointment changed or cancelled');
    if (kind === 'FOLLOW_UP') {
      if (!appt.followUpOn) return finish('SKIPPED', 'Follow-up date removed');
      const booked = await db.appointment.count({
        where: { tenantId, patientId: appt.patientId, doctorId: appt.doctorId, startsAt: { gt: appt.startsAt }, status: { in: ['PENDING', 'CONFIRMED', 'COMPLETED'] } },
      });
      if (booked) return finish('SKIPPED', 'A follow-up visit is already booked');
    }
    const reach = appt.patient.contact ?? appt.patient;
    if (appt.patient.deletedAt || reach.deletedAt) return finish('SKIPPED', 'Patient record deleted');
    if (reach.optedOutAt) return finish('SKIPPED', 'Patient opted out of WhatsApp messages');
    const account = await db.whatsAppAccount.findFirst({ where: { tenantId, status: 'CONNECTED' }, select: { id: true } });
    if (!account) return finish('SKIPPED', 'WhatsApp is not connected');

    const convo = await this.conversationFor(tenantId, reach.id, reach.phone);
    const when = new Intl.DateTimeFormat('en-IN', { timeZone: appt.tenant.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
      .format(startsAt)
      .replace(/, (\d{1,2}:\d{2})/, ' at $1')
      .replace(/\b(am|pm)\b/, (m) => m.toUpperCase());
    const day = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(d);
    const dateParam = kind === 'FOLLOW_UP' ? day(appt.followUpOn!) : kind === 'FEEDBACK' ? day(new Date(`${localDate(startsAt, appt.tenant.timezone)}T00:00:00Z`)) : when;
    const params = [appt.patient.name?.split(/\s+/)[0] || 'there', appt.doctor.name, appt.tenant.name, dateParam];
    const key = TEMPLATE_FOR[kind];
    let text = renderTemplate(key, params);
    if (kind === 'FEEDBACK' && appt.tenant.feedbackLink) text += `\n\nYou can also leave us a review: ${appt.tenant.feedbackLink}`;

    try {
      let content;
      if (windowState(convo.lastInboundAt).open) content = { type: 'text' as const, text }; // free inside the 24-hour window
      else if (await this.templates.isApproved(tenantId, key)) content = { type: 'template' as const, name: key, language: TEMPLATE_LANGUAGE, bodyParams: params, preview: renderTemplate(key, params) };
      else return finish('SKIPPED', `WhatsApp template “${key}” is not approved yet`);
      const m = await this.messaging.send(tenantId, convo.id, content, { type: 'SYSTEM' }, { proactive: true });
      return finish('SENT', null, m.id);
    } catch (e) {
      return finish('FAILED', (e as Error).message.slice(0, 300));
    }
  }

  /** The patient's WhatsApp conversation (created for patients who were booked by staff and never wrote). */
  private async conversationFor(tenantId: string, patientId: string, phone: string) {
    return this.prisma.tenantTx(tenantId, (tx) =>
      tx.conversation.upsert({
        where: { tenantId_patientId: { tenantId, patientId } },
        create: { tenantId, patientId, waId: phone },
        update: {},
        select: { id: true, lastInboundAt: true },
      }),
    );
  }
}
