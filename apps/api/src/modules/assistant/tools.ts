import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { addDays, localDate, localTime, weekdayOf, WEEKDAYS, zonedToUtc } from '@clinic/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AppointmentsService, type AppointmentView } from '../appointments/appointments.service.js';
import type { OutgoingContent } from '../whatsapp/transport.js';
import type { ToolSpec } from './llm/types.js';
import { msg, type Lang } from './language.js';
import { doctorsFor, namesDoctor, readSpecialty } from '../doctors/specialties.js';
import { isRelativesName, nameFromPatient, sameName, startsName } from './names.js';

/** Everything a tool may touch is fixed by the server here — never taken from the AI's arguments. */
export interface ToolContext {
  tenantId: string;
  /** The patient this conversation belongs to: the person who owns the WhatsApp number (null in the sandbox). */
  patientId: string | null;
  patientName: string | null;
  timeZone: string;
  /** Sandbox: read real data, but never change anything. */
  dryRun: boolean;
  conversationId?: string;
  /** Language of the patient's latest messages, for the fixed texts (confirmations). */
  lang?: Lang;
  /** What the patient typed in this chat (no button taps). New names must come from here; without it none are accepted. */
  said?: string[];
  /** A kind of doctor that was searched for in this turn and that the clinic does not have. */
  missingSpecialty?: string;
}

/** A change the patient must explicitly confirm before it happens. */
export interface PendingAction {
  id: string;
  kind: 'book' | 'reschedule' | 'cancel';
  summary: string;
  doctorId?: string;
  startsAt?: string;
  appointmentId?: string;
  /** Booking for the contact themself: their name, if they gave it (saved on the record). */
  patientName?: string;
  /** Booking for a family member: an existing member's id, or a new member's name and relation. */
  forPatientId?: string;
  familyName?: string;
  relation?: string;
  reason?: string;
  expiresAt: string;
}

export interface FinalOutput {
  messages: OutgoingContent[];
  pending?: PendingAction | null;
  escalate?: { reason: string; urgent: boolean };
}

export type ToolOutcome = { result: unknown } | { final: FinalOutput };

const PENDING_TTL_MS = 30 * 60_000;

export const TOOLS: ToolSpec[] = [
  {
    name: 'get_clinic_info',
    description: 'Clinic name, address, phone, opening hours, upcoming closures and today’s notice from the clinic (e.g. a doctor running late).',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'list_doctors',
    description: 'Doctors who accept appointments, with specialisations, qualifications and consultation fee. Use the specialisations to suggest which doctor a patient should see (administrative routing only, never a diagnosis).',
    parameters: { type: 'object', properties: { specialty: { type: 'string', description: 'Optional filter: the kind of doctor, e.g. "dentist", "paediatrician", "skin". Not a symptom' } } },
  },
  {
    name: 'find_available_slots',
    description:
      'Free appointment times. Give doctor_id for one doctor, or leave it out to search every doctor (optionally filtered by specialty) for the earliest times. ' +
      'Use date for a specific day and after_time / before_time for a part of the day (e.g. "today at 5 pm" → date=today, after_time=16:30, before_time=18:00).',
    parameters: {
      type: 'object',
      properties: {
        doctor_id: { type: 'string', description: 'Optional. Leave out to search all doctors.' },
        specialty: { type: 'string', description: 'Optional, used when doctor_id is left out: the kind of doctor, e.g. "paediatrician". Not a symptom' },
        date: { type: 'string', description: 'YYYY-MM-DD in the clinic’s time zone (optional)' },
        after_time: { type: 'string', description: 'HH:MM, 24-hour clinic time (optional)' },
        before_time: { type: 'string', description: 'HH:MM, 24-hour clinic time (optional)' },
      },
    },
  },
  {
    name: 'get_doctor_schedule',
    description: 'Whether doctors are working on a date, their hours that day, and whether they are on leave. Use for “is the doctor in today?” or “when does Dr X sit?”.',
    parameters: {
      type: 'object',
      properties: { doctor_id: { type: 'string', description: 'Optional; all doctors when left out' }, date: { type: 'string', description: 'YYYY-MM-DD (default today)' } },
    },
  },
  {
    name: 'get_my_appointments',
    description: 'Upcoming appointments of this WhatsApp contact and of the family members they book for, plus the list of those family members.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'book_appointment',
    description:
      'Proposes a booking. The patient is then asked to tap Confirm; nothing is booked until they do. Only use a starts_at returned by find_available_slots. ' +
      'Set for_whom: "self" when the appointment is for the person writing, "family_member" when it is for someone else (child, parent, spouse…) — then patient_name must be that person’s name.',
    parameters: {
      type: 'object',
      properties: {
        doctor_id: { type: 'string' },
        starts_at: { type: 'string', description: 'ISO time exactly as returned by find_available_slots' },
        for_whom: { type: 'string', enum: ['self', 'family_member'] },
        patient_name: { type: 'string', description: 'Name of the person the appointment is for, exactly as the patient wrote it: same spelling and script. Never add or guess a surname' },
        relation: { type: 'string', description: 'For a family member: how they are related to the person writing, e.g. "son", "mother"' },
        reason: { type: 'string', description: 'Short administrative reason, e.g. "follow-up" (no medical detail needed)' },
      },
      required: ['doctor_id', 'starts_at', 'for_whom'],
    },
  },
  {
    name: 'reschedule_appointment',
    description: 'Proposes moving one of the appointments from get_my_appointments to a new free time (same doctor). The patient must confirm.',
    parameters: { type: 'object', properties: { appointment_id: { type: 'string' }, new_starts_at: { type: 'string' } }, required: ['appointment_id', 'new_starts_at'] },
  },
  {
    name: 'cancel_appointment',
    description: 'Proposes cancelling one of the appointments from get_my_appointments. The patient must confirm.',
    parameters: { type: 'object', properties: { appointment_id: { type: 'string' }, reason: { type: 'string' } }, required: ['appointment_id'] },
  },
  {
    name: 'search_knowledge_base',
    description: 'Searches the clinic’s own information (services, payment methods, reports, policies, directions, insurance, FAQs). Use before answering clinic questions.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'offer_choices',
    description: 'Sends the patient a message with tappable options (max 10), e.g. doctors or times. Ends your turn.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        choices: {
          type: 'array',
          items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' } }, required: ['id', 'title'] },
        },
      },
      required: ['text', 'choices'],
    },
  },
  {
    name: 'escalate_to_staff',
    description:
      'Hands the conversation to clinic staff: complaints, emergencies, billing disputes, reports or prescriptions (unless the clinic information explains the process), ' +
      'requests you cannot do with your tools, or when the patient asks for a person. Write your own short reply to the patient first if helpful; ends your turn.',
    parameters: { type: 'object', properties: { reason: { type: 'string' }, urgent: { type: 'boolean' } }, required: ['reason'] },
  },
  { name: 'save_patient_name', description: 'Saves the name of the person writing, when they tell you their own name.', parameters: { type: 'object', properties: { name: { type: 'string', description: 'Exactly as they wrote it; never add or guess a surname' } }, required: ['name'] } },
];

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);
const hhmm = (v: string) => (/^([01]?\d|2[0-3]):[0-5]\d$/.test(v) ? v.padStart(5, '0') : '');

/** At most this much knowledge-base text goes into the assistant's instructions; beyond it, the assistant searches. */
export const KNOWLEDGE_IN_PROMPT_CHARS = 12_000;

@Injectable()
export class ToolExecutor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly appointments: AppointmentsService,
  ) {}

  label(d: Date | string, tz: string) {
    const date = new Date(d);
    const day = new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(date);
    const time = new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(date);
    return `${day}, ${time}`;
  }

  async run(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
    switch (name) {
      case 'get_clinic_info':
        return { result: await this.clinicInfo(ctx) };
      case 'list_doctors':
        return { result: await this.doctors(ctx, str(args.specialty, 80)) };
      case 'find_available_slots':
        return {
          result: await this.findSlots(ctx, { doctorId: str(args.doctor_id, 40), specialty: str(args.specialty, 80), date: str(args.date, 10), after: hhmm(str(args.after_time, 5)), before: hhmm(str(args.before_time, 5)) }),
        };
      case 'get_doctor_schedule':
        return { result: await this.doctorSchedule(ctx, str(args.doctor_id, 40), str(args.date, 10)) };
      case 'get_my_appointments':
        return { result: await this.myAppointments(ctx) };
      case 'book_appointment':
        return this.proposeBooking(ctx, args);
      case 'reschedule_appointment':
        return this.proposeReschedule(ctx, str(args.appointment_id, 40), str(args.new_starts_at, 40));
      case 'cancel_appointment':
        return this.proposeCancel(ctx, str(args.appointment_id, 40), str(args.reason, 300));
      case 'search_knowledge_base':
        return { result: await this.searchKnowledge(ctx.tenantId, str(args.query, 300)) };
      case 'offer_choices':
        return { final: { messages: [choicesMessage(str(args.text, 1000), Array.isArray(args.choices) ? (args.choices as { id: string; title: string; description?: string }[]) : [])] } };
      case 'escalate_to_staff':
        return { final: { messages: [], escalate: { reason: str(args.reason, 300) || 'Patient needs a staff member', urgent: args.urgent === true } } };
      case 'save_patient_name': {
        const n = this.ownName(ctx, str(args.name, 150));
        if (!n) return { result: { saved: false, error: 'Not saved: only save the writer’s own name, exactly as they wrote it in this chat.' } };
        if (n !== ctx.patientName && ctx.patientId && !ctx.dryRun) await this.prisma.forTenant(ctx.tenantId).patient.update({ where: { id: ctx.patientId }, data: { name: n } });
        ctx.patientName = n;
        return { result: { saved: true, name: n } };
      }
      default:
        return { result: { error: `Unknown tool ${name}` } };
    }
  }

  /** The clinic's notice for patients, if one is set and not expired. */
  async notice(tenantId: string): Promise<string | null> {
    const s = await this.prisma.forTenant(tenantId).aiSettings.findUnique({ where: { tenantId }, select: { notice: true, noticeUntil: true } });
    if (!s?.notice?.trim()) return null;
    if (s.noticeUntil && s.noticeUntil < new Date()) return null;
    return s.notice.trim();
  }

  async clinicInfo(ctx: ToolContext) {
    const db = this.prisma.forTenant(ctx.tenantId);
    const today = localDate(new Date(), ctx.timeZone);
    const [t, hours, holidays] = await Promise.all([
      db.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: { name: true, phone: true, email: true, addressLine: true, city: true, state: true, postalCode: true, description: true } }),
      db.clinicHours.findMany({ where: { tenantId: ctx.tenantId }, orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }] }),
      db.clinicHoliday.findMany({ where: { tenantId: ctx.tenantId, date: { gte: new Date(`${today}T00:00:00Z`), lte: new Date(`${addDays(today, 60)}T00:00:00Z`) } }, orderBy: { date: 'asc' } }),
    ]);
    const opening = [1, 2, 3, 4, 5, 6, 0].map((d) => {
      const r = hours.filter((h) => h.weekday === d);
      return `${WEEKDAYS[d]}: ${r.length ? r.map((h) => `${h.startTime}–${h.endTime}`).join(', ') : 'closed'}`;
    });
    return {
      name: t.name,
      phone: t.phone,
      email: t.email,
      address: [t.addressLine, t.city, t.state, t.postalCode].filter(Boolean).join(', ') || null,
      about: t.description,
      opening_hours: opening,
      closures: holidays.map((h) => `${h.date.toISOString().slice(0, 10)}: ${h.name}`),
      notice_today: await this.notice(ctx.tenantId),
      today,
    };
  }

  private async bookableDoctors(tenantId: string) {
    return this.prisma.forTenant(tenantId).doctor.findMany({
      where: { tenantId, deletedAt: null, isBookable: true },
      select: { id: true, name: true, specialisations: true, qualifications: true, consultationFeeMinor: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Notes that the clinic lacks this kind of doctor, so the rest of the turn cannot offer another kind instead. */
  private noSuchDoctor(ctx: ToolContext, specialty: string) {
    if (readSpecialty(specialty).kind === 'known') ctx.missingSpecialty = specialty;
    return noSuchDoctorNote(specialty);
  }

  /** A doctor the patient did not ask for, after the kind they did ask for was not found. */
  private isSubstitute(ctx: ToolContext, d: { name: string; specialisations: string[] }) {
    return !!ctx.missingSpecialty && !namesDoctor(ctx.said ?? [], d);
  }

  async doctors(ctx: ToolContext, specialty: string) {
    const rows = await this.bookableDoctors(ctx.tenantId);
    const found = doctorsFor(rows, specialty);
    return {
      doctors: found.map((d) => ({
        doctor_id: d.id,
        name: d.name,
        specialisations: d.specialisations,
        qualifications: d.qualifications,
        fee: `₹${(d.consultationFeeMinor / 100).toLocaleString('en-IN')}`,
      })),
      ...(rows.length && !found.length ? { note: this.noSuchDoctor(ctx, specialty) } : {}),
    };
  }

  /** Slots for one doctor, or the earliest slots across doctors, optionally within a date and time window. */
  async findSlots(ctx: ToolContext, q: { doctorId: string; specialty: string; date: string; after: string; before: string }) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : '';
    let doctors: { id: string; name: string; specialisations: string[] }[];
    if (q.doctorId) {
      if (!isUuid(q.doctorId)) return { error: 'Unknown doctor_id. Call list_doctors first, or leave doctor_id out to search all doctors.' };
      const d = await this.prisma.forTenant(ctx.tenantId).doctor.findFirst({ where: { tenantId: ctx.tenantId, id: q.doctorId, deletedAt: null, isBookable: true }, select: { id: true, name: true, specialisations: true } });
      if (!d) return { error: 'Unknown doctor_id. Call list_doctors first.' };
      if (!doctorsFor([d], q.specialty).length) return { slots: [], note: `${d.name} is not a doctor of this kind (${q.specialty}). Search by specialty without doctor_id, or leave specialty out if the patient chose ${d.name}.` };
      doctors = [d];
    } else {
      const all = await this.bookableDoctors(ctx.tenantId);
      doctors = doctorsFor(all, q.specialty);
      if (all.length && !doctors.length) return { slots: [], note: this.noSuchDoctor(ctx, q.specialty) };
    }
    if (!doctors.length) return { error: 'No doctors are accepting online bookings. Offer to have staff help.' };
    doctors = doctors.filter((d) => !this.isSubstitute(ctx, d));
    if (!doctors.length) return { slots: [], note: noSuchDoctorNote(ctx.missingSpecialty!) };

    const inWindow = (s: { startsAt: Date }) => {
      const t = localTime(s.startsAt, ctx.timeZone);
      return (!q.after || t >= q.after) && (!q.before || t < q.before);
    };
    const windowed = !!(q.after || q.before);
    const perDoctor = doctors.length === 1 ? 10 : 4;
    const found: { doctor: { id: string; name: string }; startsAt: Date }[] = [];
    for (const d of doctors.slice(0, 8)) {
      const list = date
        ? await this.appointments.availableSlots(ctx.tenantId, d.id, date, { forStaff: false })
        : await this.appointments.nextAvailable(ctx.tenantId, d.id, undefined, windowed ? 60 : 9, 14, windowed ? undefined : 3);
      found.push(...list.filter(inWindow).slice(0, perDoctor).map((s) => ({ doctor: d, startsAt: s.startsAt })));
    }
    found.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    const slots = found.slice(0, 10).map((s) => ({
      id: `slot:${s.doctor.id}:${s.startsAt.toISOString()}`,
      doctor_id: s.doctor.id,
      doctor: s.doctor.name,
      starts_at: s.startsAt.toISOString(),
      label: this.label(s.startsAt, ctx.timeZone),
    }));
    return {
      ...(doctors.length === 1 ? { doctor_id: doctors[0]!.id, doctor: doctors[0]!.name } : {}),
      slots,
      note: slots.length
        ? undefined
        : `No free times found${date ? ` on ${date}` : ''}${windowed ? ' in that part of the day' : ''}. Offer another day or time, ${!q.doctorId && q.specialty ? '' : 'another doctor of the same kind, '}or to have staff call back.`,
    };
  }

  /** Who is working on a date, their hours, and leave. */
  async doctorSchedule(ctx: ToolContext, doctorId: string, dateArg: string) {
    const db = this.prisma.forTenant(ctx.tenantId);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : localDate(new Date(), ctx.timeZone);
    const weekday = weekdayOf(date);
    const dayStart = zonedToUtc(date, '00:00', ctx.timeZone);
    const dayEnd = zonedToUtc(addDays(date, 1), '00:00', ctx.timeZone);
    const where = { tenantId: ctx.tenantId, deletedAt: null, ...(isUuid(doctorId) ? { id: doctorId } : {}) };
    const doctors = await db.doctor.findMany({ where, select: { id: true, name: true, isBookable: true }, orderBy: { name: 'asc' } });
    const holiday = await db.clinicHoliday.findFirst({ where: { tenantId: ctx.tenantId, date: new Date(`${date}T00:00:00Z`) }, select: { name: true } });
    const out = [];
    for (const d of doctors) {
      const hours = await db.doctorAvailability.findMany({ where: { tenantId: ctx.tenantId, doctorId: d.id, weekday }, select: { startTime: true, endTime: true }, orderBy: { startTime: 'asc' } });
      const off = await db.doctorTimeOff.findMany({ where: { tenantId: ctx.tenantId, doctorId: d.id, startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } }, select: { startsAt: true, endsAt: true } });
      const fullDayOff = off.some((o) => o.startsAt <= dayStart && o.endsAt >= dayEnd);
      out.push({
        doctor_id: d.id,
        doctor: d.name,
        working: !holiday && !fullDayOff && hours.length > 0,
        hours: hours.map((h) => `${h.startTime}–${h.endTime}`),
        on_leave: fullDayOff ? 'all day' : off.length ? off.map((o) => `${localTime(o.startsAt, ctx.timeZone)}–${localTime(o.endsAt, ctx.timeZone)}`).join(', ') : null,
      });
    }
    return { date, weekday: WEEKDAYS[weekday], clinic_closed: holiday ? `Clinic closed: ${holiday.name}` : null, doctors: out, notice_today: await this.notice(ctx.tenantId) };
  }

  /** The contact's family members (people they book for). */
  async family(ctx: ToolContext) {
    if (!ctx.patientId) return [];
    return this.prisma.forTenant(ctx.tenantId).patient.findMany({
      where: { tenantId: ctx.tenantId, contactId: ctx.patientId, deletedAt: null },
      select: { id: true, name: true, relation: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async myAppointments(ctx: ToolContext) {
    if (!ctx.patientId) return { appointments: [], family: [] };
    const family = await this.family(ctx);
    const list = await this.appointments.upcomingForPatient(ctx.tenantId, [ctx.patientId, ...family.map((f) => f.id)]);
    // Appointments the clinic has since marked the doctor unavailable for: the patient needs a new time.
    const off = list.length
      ? await this.prisma.forTenant(ctx.tenantId).doctorTimeOff.findMany({
          where: { tenantId: ctx.tenantId, doctorId: { in: [...new Set(list.map((a) => a.doctor.id))] }, startsAt: { lt: list.at(-1)!.endsAt }, endsAt: { gt: list[0]!.startsAt } },
          select: { doctorId: true, startsAt: true, endsAt: true },
        })
      : [];
    return {
      appointments: list.map((a) => ({
        ...this.describe(a, ctx),
        ...(off.some((o) => o.doctorId === a.doctor.id && o.startsAt < a.endsAt && o.endsAt > a.startsAt) ? { doctor_unavailable: 'The doctor is now unavailable at this time: offer to reschedule' } : {}),
      })),
      family: family.map((f) => ({ patient_id: f.id, name: f.name, relation: f.relation })),
    };
  }

  private describe(a: AppointmentView, ctx: ToolContext) {
    return {
      appointment_id: a.id,
      for: a.patient.id === ctx.patientId ? 'self' : (a.patient.name ?? 'family member'),
      doctor_id: a.doctor.id,
      doctor: a.doctor.name,
      starts_at: a.startsAt.toISOString(),
      label: this.label(a.startsAt, ctx.timeZone),
      status: a.status === 'PENDING' ? 'awaiting clinic approval' : 'confirmed',
    };
  }

  private async slotIsFree(ctx: ToolContext, doctorId: string, startsAt: Date, ignoreAppointmentId?: string) {
    const date = localDate(startsAt, ctx.timeZone);
    const free = await this.appointments.availableSlots(ctx.tenantId, doctorId, date, { forStaff: false, ignoreAppointmentId });
    return free.some((s) => s.startsAt.getTime() === startsAt.getTime());
  }

  /** Only the contact's own and their family's upcoming, active appointments. */
  private async ownAppointment(ctx: ToolContext, id: string) {
    if (!ctx.patientId || !isUuid(id)) return null;
    const family = await this.family(ctx);
    const list = await this.appointments.upcomingForPatient(ctx.tenantId, [ctx.patientId, ...family.map((f) => f.id)]);
    return list.find((a) => a.id === id) ?? null;
  }

  private pending(p: Omit<PendingAction, 'id' | 'expiresAt'>): PendingAction {
    return { ...p, id: randomUUID().slice(0, 8), expiresAt: new Date(Date.now() + PENDING_TTL_MS).toISOString() };
  }

  private confirmMessage(ctx: ToolContext, p: PendingAction, verb: 'book' | 'move' | 'cancel'): FinalOutput {
    const m = msg(ctx.lang ?? 'en');
    return {
      pending: p,
      messages: [{ type: 'buttons', text: m.confirmPrompt(p.summary, verb), buttons: [{ id: `confirm:${p.id}`, title: m.confirmBtn }, { id: `change:${p.id}`, title: m.changeBtn }] }],
    };
  }

  /**
   * The writer's own name, as far as they wrote it themselves; null when they did not, or when it is a relative's.
   * Part of the name on file ("Priya" of "Priya Kulkarni") keeps the fuller one.
   */
  private ownName(ctx: ToolContext, given: string): string | null {
    if (given && sameName(ctx.patientName, given)) return ctx.patientName;
    const name = nameFromPatient(given, ctx.said ?? []);
    if (!name || isRelativesName(name, ctx.said ?? [])) return null;
    return startsName(ctx.patientName, name) ? ctx.patientName : name;
  }

  async proposeBooking(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolOutcome> {
    const doctorId = str(args.doctor_id, 40);
    const startsAt = new Date(str(args.starts_at, 40));
    if (!isUuid(doctorId) || Number.isNaN(startsAt.getTime())) return { result: { error: 'Use a doctor_id and starts_at returned by find_available_slots.' } };
    const doctor = await this.prisma.forTenant(ctx.tenantId).doctor.findFirst({ where: { tenantId: ctx.tenantId, id: doctorId, deletedAt: null, isBookable: true }, select: { name: true, specialisations: true } });
    if (!doctor) return { result: { error: 'Unknown doctor. Call list_doctors.' } };
    if (this.isSubstitute(ctx, doctor)) return { result: { error: noSuchDoctorNote(ctx.missingSpecialty!) } };
    if (!(await this.slotIsFree(ctx, doctorId, startsAt))) return { result: { error: 'That time is no longer available. Call find_available_slots and offer other times.' } };

    const given = str(args.patient_name, 150);
    const forFamily = args.for_whom === 'family_member' && !sameName(ctx.patientName, given);
    const when = this.label(startsAt, ctx.timeZone);
    const reason = str(args.reason, 300) || undefined;
    if (forFamily) {
      const family = await this.family(ctx);
      const name = nameFromPatient(given, ctx.said ?? []);
      // "Aarav" is the Aarav already on file, unless there are two. The patient sees the full name before confirming.
      const alike = name ? family.filter((f) => startsName(f.name, name)) : [];
      const existing = family.find((f) => sameName(f.name, given)) ?? family.find((f) => name && sameName(f.name, name)) ?? (alike.length === 1 ? alike[0] : undefined);
      if (!existing && !name) {
        return { result: { error: 'patient_name must be the name of the family member exactly as the patient wrote it in this chat, in the same spelling and script. If they have not given it, ask for it, then call book_appointment again.' } };
      }
      const relation = str(args.relation, 40) || existing?.relation || undefined;
      const p = this.pending({
        kind: 'book',
        doctorId,
        startsAt: startsAt.toISOString(),
        forPatientId: existing?.id,
        familyName: existing ? undefined : name!,
        relation,
        reason,
        summary: summaryText(ctx.lang, 'book', { doctor: doctor.name, when, forName: existing?.name ?? name! }),
      });
      return { final: this.confirmMessage(ctx, p, 'book') };
    }
    if (given && !sameName(ctx.patientName, given) && isRelativesName(given, ctx.said ?? [])) {
      return { result: { error: 'The patient gave this as a relative’s name. If the appointment is for that person, use for_whom="family_member"; if it is not clear, ask who it is for.' } };
    }
    const name = this.ownName(ctx, given);
    const shownName = name || ctx.patientName || undefined;
    const p = this.pending({ kind: 'book', doctorId, startsAt: startsAt.toISOString(), patientName: name && name !== ctx.patientName ? name : undefined, reason, summary: summaryText(ctx.lang, 'book', { doctor: doctor.name, when, forName: shownName }) });
    return { final: this.confirmMessage(ctx, p, 'book') };
  }

  async proposeReschedule(ctx: ToolContext, appointmentId: string, newStartsAt: string): Promise<ToolOutcome> {
    const appt = await this.ownAppointment(ctx, appointmentId);
    if (!appt) return { result: { error: 'Appointment not found among this patient’s upcoming appointments. Call get_my_appointments.' } };
    const startsAt = new Date(newStartsAt);
    if (Number.isNaN(startsAt.getTime()) || !(await this.slotIsFree(ctx, appt.doctor.id, startsAt, appt.id))) {
      return { result: { error: 'That new time is not available. Call find_available_slots for this doctor.' } };
    }
    const forName = appt.patient.id === ctx.patientId ? undefined : (appt.patient.name ?? undefined);
    const p = this.pending({
      kind: 'reschedule',
      appointmentId: appt.id,
      doctorId: appt.doctor.id,
      startsAt: startsAt.toISOString(),
      summary: summaryText(ctx.lang, 'move', { doctor: appt.doctor.name, when: this.label(startsAt, ctx.timeZone), from: this.label(appt.startsAt, ctx.timeZone), forName }),
    });
    return { final: this.confirmMessage(ctx, p, 'move') };
  }

  async proposeCancel(ctx: ToolContext, appointmentId: string, reason: string): Promise<ToolOutcome> {
    const appt = await this.ownAppointment(ctx, appointmentId);
    if (!appt) return { result: { error: 'Appointment not found among this patient’s upcoming appointments. Call get_my_appointments.' } };
    const forName = appt.patient.id === ctx.patientId ? undefined : (appt.patient.name ?? undefined);
    const p = this.pending({ kind: 'cancel', appointmentId: appt.id, reason: reason || undefined, summary: summaryText(ctx.lang, 'cancel', { doctor: appt.doctor.name, when: this.label(appt.startsAt, ctx.timeZone), forName }) });
    return { final: this.confirmMessage(ctx, p, 'cancel') };
  }

  /**
   * Searches the clinic's published knowledge base: full-text (English stemming) first, then plain
   * word matching, which also finds Hindi and Hinglish words.
   */
  async searchKnowledge(tenantId: string, query: string) {
    const words = query.toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu)?.slice(0, 12) ?? [];
    if (!words.length) return { results: [] };
    const latin = words.filter((w) => /^[a-z0-9]+$/.test(w));
    let rows: { title: string; content: string; category: string }[] = [];
    if (latin.length) {
      const tsq = latin.join(' | ');
      rows = await this.prisma.tenantTx(tenantId, (tx) =>
        tx.$queryRaw<{ title: string; content: string; category: string }[]>(Prisma.sql`
          SELECT title, content, category::text AS category
          FROM knowledge_items, to_tsquery('english', ${tsq}) q
          WHERE tenant_id = ${tenantId}::uuid AND is_published AND search @@ q
          ORDER BY ts_rank(search, q) DESC
          LIMIT 4`),
      );
    }
    if (!rows.length) {
      const long = words.filter((w) => w.length >= 3).slice(0, 8);
      if (long.length) {
        const patterns = long.map((w) => `%${w.replace(/[%_\\]/g, '')}%`);
        rows = await this.prisma.tenantTx(tenantId, (tx) =>
          tx.$queryRaw<{ title: string; content: string; category: string }[]>(Prisma.sql`
            SELECT title, content, category::text AS category,
              (SELECT count(*) FROM unnest(${patterns}::text[]) p WHERE lower(title || ' ' || content) LIKE p) AS hits
            FROM knowledge_items
            WHERE tenant_id = ${tenantId}::uuid AND is_published AND lower(title || ' ' || content) LIKE ANY (${patterns}::text[])
            ORDER BY hits DESC
            LIMIT 4`),
        );
      }
    }
    return { results: rows.map((r) => ({ title: r.title, content: r.content.slice(0, 1500), category: r.category })) };
  }

  /** The whole published knowledge base, when it is small enough to give the assistant directly. */
  async knowledgeDigest(tenantId: string): Promise<string | null> {
    const items = await this.prisma.forTenant(tenantId).knowledgeItem.findMany({
      where: { tenantId, isPublished: true },
      select: { category: true, title: true, content: true },
      orderBy: [{ category: 'asc' }, { title: 'asc' }],
    });
    if (!items.length) return null;
    const text = items.map((i) => `### ${i.title} (${i.category.toLowerCase()})\n${i.content.trim()}`).join('\n\n');
    return text.length <= KNOWLEDGE_IN_PROMPT_CHARS ? text : null;
  }
}

/** What the model is told when the clinic has no doctor of the kind asked for. It is never given other doctors instead. */
function noSuchDoctorNote(specialty: string) {
  return readSpecialty(specialty).kind === 'known'
    ? `No doctor of this kind (${specialty}) takes bookings at this clinic. Tell the patient so clearly and offer to ask the clinic team. Do not suggest or book a doctor of another speciality instead.`
    : `“${specialty}” is not a speciality of any doctor here. If the patient asked for this kind of doctor, tell them the clinic does not have one and offer to ask the clinic team; do not suggest another kind instead. If it is a symptom, call list_doctors without specialty.`;
}

/** The one-line summary the patient confirms, in their language. */
function summaryText(lang: Lang | undefined, kind: 'book' | 'move' | 'cancel', v: { doctor: string; when: string; from?: string; forName?: string }) {
  const l = lang ?? 'en';
  if (l === 'hi') {
    const f = v.forName ? ` (${v.forName} के लिए)` : '';
    if (kind === 'book') return `${v.doctor} के साथ ${v.when} पर अपॉइंटमेंट बुक करें${f}?`;
    if (kind === 'move') return `${v.doctor} के साथ अपॉइंटमेंट${f} ${v.from} से ${v.when} पर बदलें?`;
    return `${v.doctor} के साथ ${v.when} का अपॉइंटमेंट${f} रद्द करें?`;
  }
  if (l === 'hinglish') {
    const f = v.forName ? ` (${v.forName} ke liye)` : '';
    if (kind === 'book') return `${v.doctor} ke saath ${v.when} ka appointment book karein${f}?`;
    if (kind === 'move') return `${v.doctor} ke saath appointment${f} ${v.from} se ${v.when} par badlein?`;
    return `${v.doctor} ke saath ${v.when} ka appointment${f} cancel karein?`;
  }
  if (kind === 'book') return `Book an appointment with ${v.doctor} on ${v.when}${v.forName ? ` for ${v.forName}` : ''}?`;
  if (kind === 'move') return `Move ${v.forName ? `${v.forName}’s` : 'your'} appointment with ${v.doctor} from ${v.from} to ${v.when}?`;
  return `Cancel ${v.forName ? `${v.forName}’s` : 'your'} appointment with ${v.doctor} on ${v.when}?`;
}

/** Buttons for up to 3 short options, otherwise a list (WhatsApp limits). */
export function choicesMessage(text: string, choices: { id: string; title: string; description?: string }[]): OutgoingContent {
  const valid = choices.filter((c) => c && typeof c.id === 'string' && typeof c.title === 'string').slice(0, 10);
  if (!valid.length) return { type: 'text', text };
  if (valid.length <= 3 && valid.every((c) => c.title.length <= 20 && !c.description)) {
    return { type: 'buttons', text, buttons: valid.map((c) => ({ id: c.id.slice(0, 200), title: c.title })) };
  }
  return { type: 'list', text, buttonLabel: 'Choose', rows: valid.map((c) => ({ id: c.id.slice(0, 200), title: c.title, description: c.description })) };
}
