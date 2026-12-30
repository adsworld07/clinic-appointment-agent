import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { addDays, localDate, weekdayOf, zonedToUtc } from '@clinic/shared';
import type { AppointmentSource, AppointmentStatus, ActorType, Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type TxClient } from '../../common/prisma/prisma.service.js';
import { computeSlots, type Slot } from './slots.js';

/** Who is acting. Recorded on every appointment event so the history is always explainable. */
export type Actor =
  | { type: 'STAFF'; userId: string }
  | { type: 'AI'; conversationId?: string }
  | { type: 'PATIENT'; patientId: string }
  | { type: 'SYSTEM' };

export interface BookInput {
  doctorId: string;
  startsAt: Date;
  patientId?: string;
  patient?: { phone: string; name: string };
  reason?: string;
  source: AppointmentSource;
}

export const appointmentSelect = {
  id: true,
  startsAt: true,
  endsAt: true,
  status: true,
  source: true,
  reason: true,
  cancelledReason: true,
  rescheduledFromId: true,
  followUpOn: true,
  createdAt: true,
  doctor: { select: { id: true, name: true } },
  patient: { select: { id: true, name: true, phone: true } },
} as const satisfies Prisma.AppointmentSelect;

export type AppointmentView = Prisma.AppointmentGetPayload<{ select: typeof appointmentSelect }>;

/** Events other modules (WhatsApp notifications, reminders) can listen to. */
export interface AppointmentChange {
  tenantId: string;
  kind: 'booked' | 'rescheduled' | 'cancelled' | 'confirmed' | 'completed' | 'no_show';
  appointment: AppointmentView;
  previous?: AppointmentView;
  actor: Actor;
}

const ACTIVE: AppointmentStatus[] = ['PENDING', 'CONFIRMED'];
const STAFF_HORIZON_DAYS = 365;

function actorFields(a: Actor): { actorType: ActorType; actorId: string | null } {
  switch (a.type) {
    case 'STAFF':
      return { actorType: 'STAFF', actorId: a.userId };
    case 'PATIENT':
      return { actorType: 'PATIENT', actorId: a.patientId };
    case 'AI':
      return { actorType: 'AI', actorId: a.conversationId ?? null };
    default:
      return { actorType: 'SYSTEM', actorId: null };
  }
}

/** True when Postgres refused a row because it overlaps another active appointment. */
export function isOverlapError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const text = `${(e as Error).message ?? ''} ${JSON.stringify((e as { meta?: unknown }).meta ?? {})}`;
  return text.includes('23P01') || text.includes('appointments_no_overlap');
}

const slotTaken = () =>
  new ConflictException({ message: 'Sorry, that time was just booked by someone else. Please choose another slot.', code: 'SLOT_TAKEN' });

@Injectable()
export class AppointmentsService {
  readonly changes = new EventEmitter<{ change: [AppointmentChange] }>();

  constructor(private readonly prisma: PrismaService) {}

  // ───────────── Availability ─────────────

  /**
   * Free slots for a doctor on one local date. Staff may book any open slot from now up to a
   * year ahead; patients and the AI must respect the clinic's minimum notice and booking horizon.
   */
  async availableSlots(tenantId: string, doctorId: string, date: string, opts: { forStaff: boolean; ignoreAppointmentId?: string }): Promise<Slot[]> {
    return this.prisma.tenantTx(tenantId, (tx) => this.slotsInTx(tx, tenantId, doctorId, date, { ...opts, includeAppointments: true }));
  }

  /** The next few free slots across the coming days (used by the AI receptionist). */
  /**
   * The next free times for patients. With `perDay`, picks that many times spread across each day
   * (morning to evening), so patients see a choice of days rather than one crowded afternoon.
   */
  async nextAvailable(tenantId: string, doctorId: string, fromDate: string | undefined, limit = 6, days = 14, perDay?: number) {
    const tenant = await this.prisma.forTenant(tenantId).tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true, bookingHorizonDays: true } });
    let date = fromDate ?? localDate(new Date(), tenant.timezone);
    const out: Slot[] = [];
    for (let i = 0; i < Math.min(days, tenant.bookingHorizonDays + 1) && out.length < limit; i++, date = addDays(date, 1)) {
      const day = await this.availableSlots(tenantId, doctorId, date, { forStaff: false });
      out.push(...(perDay ? spread(day, perDay) : day));
    }
    return out.slice(0, limit);
  }

  private async slotsInTx(
    tx: TxClient,
    tenantId: string,
    doctorId: string,
    date: string,
    opts: { forStaff: boolean; includeAppointments: boolean; ignoreAppointmentId?: string },
  ): Promise<Slot[]> {
    // Sequential on purpose: queries inside one transaction share one connection.
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true, bookingHorizonDays: true, minNoticeMinutes: true } });
    const doctor = await tx.doctor.findFirst({ where: { tenantId, id: doctorId, deletedAt: null }, select: { slotDurationMin: true, bufferMin: true, isBookable: true } });
    if (!doctor) throw new NotFoundException('Doctor not found');
    if (!doctor.isBookable) return [];

    const tz = tenant.timezone;
    const weekday = weekdayOf(date);
    const dayStart = zonedToUtc(date, '00:00', tz);
    const dayEnd = zonedToUtc(addDays(date, 1), '00:00', tz);

    const doctorHours = await tx.doctorAvailability.findMany({ where: { tenantId, doctorId, weekday }, select: { startTime: true, endTime: true } });
    const clinicHours = await tx.clinicHours.findMany({ where: { tenantId, weekday }, select: { startTime: true, endTime: true } });
    const holiday = await tx.clinicHoliday.findFirst({ where: { tenantId, date: new Date(`${date}T00:00:00Z`) }, select: { id: true } });
    const timeOff = await tx.doctorTimeOff.findMany({ where: { tenantId, doctorId, startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } }, select: { startsAt: true, endsAt: true } });
    const booked = opts.includeAppointments
        ? await tx.appointment.findMany({
            where: {
              tenantId,
              doctorId,
              status: { in: ACTIVE },
              startsAt: { lt: dayEnd },
              endsAt: { gt: dayStart },
              ...(opts.ignoreAppointmentId ? { id: { not: opts.ignoreAppointmentId } } : {}),
            },
            select: { startsAt: true, endsAt: true },
          })
        : [];

    const now = Date.now();
    return computeSlots({
      date,
      timeZone: tz,
      doctorHours,
      clinicHours,
      isHoliday: !!holiday,
      slotDurationMin: doctor.slotDurationMin,
      bufferMin: doctor.bufferMin,
      busy: [...timeOff, ...booked],
      earliest: new Date(now + (opts.forStaff ? 0 : tenant.minNoticeMinutes * 60_000)),
      latest: new Date(now + (opts.forStaff ? STAFF_HORIZON_DAYS : tenant.bookingHorizonDays) * 86_400_000),
    });
  }

  /** Confirms `startsAt` is a real slot (ignoring other bookings — the database guards those). */
  private async requireSlot(tx: TxClient, tenantId: string, doctorId: string, startsAt: Date, forStaff: boolean): Promise<Slot> {
    const { timezone } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
    const slots = await this.slotsInTx(tx, tenantId, doctorId, localDate(startsAt, timezone), { forStaff, includeAppointments: false });
    const slot = slots.find((s) => s.startsAt.getTime() === startsAt.getTime());
    if (!slot) {
      throw new UnprocessableEntityException({ message: 'That time is not available for this doctor. Please pick one of the offered slots.', code: 'SLOT_UNAVAILABLE' });
    }
    return slot;
  }

  // ───────────── Reading ─────────────

  list(tenantId: string, f: { from?: Date; to?: Date; doctorId?: string; patientId?: string; status?: AppointmentStatus }) {
    return this.prisma.forTenant(tenantId).appointment.findMany({
      where: {
        tenantId,
        doctorId: f.doctorId,
        patientId: f.patientId,
        status: f.status,
        startsAt: { gte: f.from, lt: f.to },
      },
      select: appointmentSelect,
      orderBy: { startsAt: 'asc' },
      take: 1000,
    });
  }

  async get(tenantId: string, id: string) {
    const a = await this.prisma.forTenant(tenantId).appointment.findFirst({
      where: { tenantId, id },
      select: {
        ...appointmentSelect,
        rescheduledTo: { select: { id: true, startsAt: true } },
        events: { select: { id: true, type: true, fromStatus: true, toStatus: true, actorType: true, payload: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!a) throw new NotFoundException('Appointment not found');
    const notifications = await this.prisma
      .forTenant(tenantId)
      .appointmentNotification.findMany({ where: { tenantId, appointmentId: id }, select: { kind: true, status: true, detail: true, createdAt: true }, orderBy: { createdAt: 'asc' } });
    return { ...a, notifications };
  }

  /** Upcoming active appointments of one patient, or of several (a WhatsApp contact and their family). */
  upcomingForPatient(tenantId: string, patientId: string | string[]) {
    return this.prisma.forTenant(tenantId).appointment.findMany({
      where: { tenantId, patientId: Array.isArray(patientId) ? { in: patientId } : patientId, status: { in: ACTIVE }, startsAt: { gte: new Date() } },
      select: appointmentSelect,
      orderBy: { startsAt: 'asc' },
    });
  }

  // ───────────── Changes ─────────────

  async book(tenantId: string, input: BookInput, actor: Actor): Promise<AppointmentView> {
    const forStaff = actor.type === 'STAFF';
    try {
      const appt = await this.prisma.tenantTx(tenantId, async (tx) => {
        const slot = await this.requireSlot(tx, tenantId, input.doctorId, input.startsAt, forStaff);
        const patientId = await this.resolvePatient(tx, tenantId, input);
        const { bookingMode } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { bookingMode: true } });
        const status: AppointmentStatus = forStaff || bookingMode === 'AUTO_CONFIRM' ? 'CONFIRMED' : 'PENDING';
        const a = await tx.appointment.create({
          data: {
            tenantId,
            doctorId: input.doctorId,
            patientId,
            startsAt: slot.startsAt,
            endsAt: slot.endsAt,
            status,
            source: input.source,
            reason: input.reason,
            createdByUserId: actor.type === 'STAFF' ? actor.userId : null,
          },
          select: appointmentSelect,
        });
        await tx.appointmentEvent.create({ data: { tenantId, appointmentId: a.id, type: 'booked', toStatus: status, ...actorFields(actor) } });
        return a;
      });
      this.emit({ tenantId, kind: 'booked', appointment: appt, actor });
      return appt;
    } catch (e) {
      if (isOverlapError(e)) throw slotTaken();
      throw e;
    }
  }

  /**
   * Moves an appointment. The old one is kept (status RESCHEDULED) and linked to the new one,
   * so the history shows exactly what happened. All-or-nothing: if the new time is taken,
   * the old appointment is left untouched.
   */
  async reschedule(tenantId: string, id: string, input: { startsAt: Date; doctorId?: string }, actor: Actor): Promise<AppointmentView> {
    const forStaff = actor.type === 'STAFF';
    try {
      const { previous, next } = await this.prisma.tenantTx(tenantId, async (tx) => {
        const old = await this.lockActive(tx, tenantId, id);
        const doctorId = input.doctorId ?? old.doctorId;
        const slot = await this.requireSlot(tx, tenantId, doctorId, input.startsAt, forStaff);
        if (doctorId === old.doctorId && slot.startsAt.getTime() === old.startsAt.getTime()) {
          throw new BadRequestException('The appointment is already at that time');
        }
        const previous = await tx.appointment.update({ where: { id }, data: { status: 'RESCHEDULED' }, select: appointmentSelect });
        const next = await tx.appointment.create({
          data: {
            tenantId,
            doctorId,
            patientId: old.patientId,
            startsAt: slot.startsAt,
            endsAt: slot.endsAt,
            status: old.status,
            source: old.source,
            reason: old.reason,
            rescheduledFromId: id,
            createdByUserId: actor.type === 'STAFF' ? actor.userId : null,
          },
          select: appointmentSelect,
        });
        const who = actorFields(actor);
        await tx.appointmentEvent.createMany({
          data: [
            { tenantId, appointmentId: id, type: 'rescheduled', fromStatus: old.status, toStatus: 'RESCHEDULED', payload: { to: next.id, startsAt: next.startsAt.toISOString() }, ...who },
            { tenantId, appointmentId: next.id, type: 'booked', toStatus: next.status, payload: { from: id, previousStartsAt: old.startsAt.toISOString() }, ...who },
          ],
        });
        return { previous, next };
      });
      this.emit({ tenantId, kind: 'rescheduled', appointment: next, previous, actor });
      return next;
    } catch (e) {
      if (isOverlapError(e)) throw slotTaken();
      throw e;
    }
  }

  async cancel(tenantId: string, id: string, reason: string | undefined, actor: Actor): Promise<AppointmentView> {
    const appt = await this.prisma.tenantTx(tenantId, async (tx) => {
      const old = await this.lockActive(tx, tenantId, id);
      const a = await tx.appointment.update({ where: { id }, data: { status: 'CANCELLED', cancelledReason: reason }, select: appointmentSelect });
      await tx.appointmentEvent.create({
        data: { tenantId, appointmentId: id, type: 'cancelled', fromStatus: old.status, toStatus: 'CANCELLED', payload: reason ? { reason } : undefined, ...actorFields(actor) },
      });
      return a;
    });
    this.emit({ tenantId, kind: 'cancelled', appointment: appt, actor });
    return appt;
  }

  /** Staff actions: approve a pending request, or record the visit outcome. */
  async setStatus(tenantId: string, id: string, status: 'CONFIRMED' | 'COMPLETED' | 'NO_SHOW', actor: Actor): Promise<AppointmentView> {
    const appt = await this.prisma.tenantTx(tenantId, async (tx) => {
      const old = await this.lockActive(tx, tenantId, id);
      if (status === 'CONFIRMED' && old.status !== 'PENDING') throw new BadRequestException('Only pending appointments can be confirmed');
      if (status !== 'CONFIRMED' && old.startsAt > new Date()) throw new BadRequestException('You can record the outcome once the appointment time has started');
      const a = await tx.appointment.update({ where: { id }, data: { status }, select: appointmentSelect });
      await tx.appointmentEvent.create({ data: { tenantId, appointmentId: id, type: status.toLowerCase(), fromStatus: old.status, toStatus: status, ...actorFields(actor) } });
      return a;
    });
    const kind = status === 'CONFIRMED' ? 'confirmed' : status === 'COMPLETED' ? 'completed' : 'no_show';
    this.emit({ tenantId, kind, appointment: appt, actor });
    return appt;
  }

  /** Sets or clears the follow-up date after a visit. */
  async setFollowUp(tenantId: string, id: string, date: string | null, actor: Actor): Promise<AppointmentView> {
    return this.prisma.tenantTx(tenantId, async (tx) => {
      const a = await tx.appointment.findFirst({ where: { tenantId, id }, select: { startsAt: true } });
      if (!a) throw new NotFoundException('Appointment not found');
      const { timezone } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
      if (date && date <= localDate(a.startsAt, timezone)) throw new BadRequestException('The follow-up date must be after the visit');
      const updated = await tx.appointment.update({ where: { id }, data: { followUpOn: date ? new Date(`${date}T00:00:00Z`) : null }, select: appointmentSelect });
      await tx.appointmentEvent.create({ data: { tenantId, appointmentId: id, type: date ? 'follow_up_set' : 'follow_up_cleared', payload: date ? { date } : undefined, ...actorFields(actor) } });
      return updated;
    });
  }

  // ───────────── Helpers ─────────────

  /** Locks the row so two people cannot change the same appointment at once. */
  private async lockActive(tx: TxClient, tenantId: string, id: string) {
    await tx.$queryRaw`SELECT id FROM appointments WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
    const a = await tx.appointment.findFirst({
      where: { tenantId, id },
      select: { status: true, doctorId: true, patientId: true, startsAt: true, source: true, reason: true },
    });
    if (!a) throw new NotFoundException('Appointment not found');
    if (!ACTIVE.includes(a.status)) {
      throw new ConflictException({ message: `This appointment is already ${a.status.toLowerCase().replace('_', '-')}`, code: 'NOT_ACTIVE' });
    }
    return a;
  }

  private async resolvePatient(tx: TxClient, tenantId: string, input: BookInput): Promise<string> {
    if (input.patientId) {
      const p = await tx.patient.findFirst({ where: { tenantId, id: input.patientId, deletedAt: null }, select: { id: true } });
      if (!p) throw new NotFoundException('Patient not found');
      return p.id;
    }
    const { phone, name } = input.patient!;
    const p = await tx.patient.upsert({
      where: { tenantId_phone_memberKey: { tenantId, phone, memberKey: '' } },
      create: { tenantId, phone, name },
      update: { deletedAt: null },
      select: { id: true, name: true },
    });
    if (!p.name) await tx.patient.update({ where: { id: p.id }, data: { name } });
    return p.id;
  }

  private emit(change: AppointmentChange) {
    // Listeners run after the change is committed; a failing listener never undoes a booking.
    queueMicrotask(() => {
      try {
        this.changes.emit('change', change);
      } catch {
        /* listeners handle their own errors */
      }
    });
  }
}

/** Up to n items evenly spaced through the list, always including the first. */
export function spread<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  if (n <= 1) return items.slice(0, 1);
  const picked = new Set<number>();
  for (let k = 0; k < n; k++) picked.add(Math.round((k * (items.length - 1)) / (n - 1)));
  return [...picked].sort((a, b) => a - b).map((i) => items[i]!);
}
