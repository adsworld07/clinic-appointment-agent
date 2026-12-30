/**
 * Fills a DEMO database with a fictional clinic, so the product can be explored straight away.
 *
 *   node dist/demo/seed.js             wipe the demo database and seed it again
 *   node dist/demo/seed.js --if-empty  only seed when it has no clinics yet (Docker start-up)
 *
 * It wipes data, so it refuses to run against any database whose name does not end in "_demo".
 * Content is the same on every run (fixed random seed) and dated relative to today.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import pg from 'pg';
import { addDays, hhmmOf, localDate, minutesOf, weekdayOf, zonedToUtc } from '@clinic/shared';
import { validateEnv } from '../config/env.js';
import { Prisma, type AppointmentStatus, type MessageStatus, type SenderType } from '../generated/prisma/client.js';
import { PrismaService } from '../common/prisma/prisma.service.js';
import { firstContactNotice } from '../modules/assistant/turn.processor.js';
import { MESSAGES } from '../modules/assistant/language.js';
import { choicesMessage } from '../modules/assistant/tools.js';
import { displayText } from '../modules/whatsapp/messaging.service.js';
import { renderTemplate, templateCategory, TEMPLATE_KEYS, TEMPLATE_LANGUAGE } from '../modules/whatsapp/templates.js';
import type { OutgoingContent } from '../modules/whatsapp/transport.js';
import { CLINIC_HOURS, DEMO_CLINIC, DEMO_OWNER, DEMO_STAFF, DOCTORS, KNOWLEDGE, PATIENT_NAMES, phoneFor } from './demo-data.js';

const TZ = DEMO_CLINIC.timezone;
const ASSISTANT = 'Asha';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** The safety check that makes the wipe below acceptable. */
export function assertDemoDatabase(url: string | undefined): string {
  const name = url ? new URL(url).pathname.slice(1) : '';
  if (!name.endsWith('_demo')) throw new Error(`Refusing to seed "${name || 'unknown'}": the demo seed wipes its database, so the name must end in "_demo"`);
  return name;
}

/** Small seeded generator (mulberry32): the same demo every time. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const label = (d: Date) => {
  const day = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
  const time = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(d);
  return `${day}, ${time}`;
};

interface Msg {
  at: Date;
  from: SenderType;
  content: OutgoingContent;
  replyId?: string;
  id?: string;
}

interface Chat {
  patientId: string;
  messages: Msg[];
}

const text = (t: string): OutgoingContent => ({ type: 'text', text: t });

export async function seedDemo(opts: { ifEmpty?: boolean; now?: Date; log?: (s: string) => void } = {}) {
  const log = opts.log ?? (() => undefined);
  const env = validateEnv(process.env);
  assertDemoDatabase(env.DATABASE_URL);
  assertDemoDatabase(env.DATABASE_ADMIN_URL);
  assertDemoDatabase(process.env.DATABASE_MIGRATOR_URL);
  const prisma = new PrismaService(env);
  try {
    if (opts.ifEmpty && (await prisma.admin.tenant.count())) {
      log('Demo data is already there; nothing to do.');
      return;
    }
    await wipe(process.env.DATABASE_MIGRATOR_URL!);
    await fill(prisma, opts.now ?? new Date());
    log(`Demo clinic ready. Log in with ${DEMO_OWNER.email} / ${DEMO_OWNER.password}`);
  } finally {
    await prisma.onModuleDestroy();
  }
}

async function wipe(migratorUrl: string) {
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  try {
    const { rows } = await c.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'");
    if (!rows.length) throw new Error('The demo database has no tables yet. Run the migrations first.');
    await c.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} CASCADE`);
  } finally {
    await c.end();
  }
}

/** Inserts the fictional clinic. Never deletes anything; the wipe above is what needs a demo database. */
export async function fill(prisma: PrismaService, now: Date) {
  const rnd = random(2026);
  const pick = <T>(list: T[]) => list[Math.floor(rnd() * list.length)]!;
  const today = localDate(now, TZ);
  const ago = (ms: number) => new Date(now.getTime() - ms);
  /** Moves a time to between 8 am and 9:30 pm on the same day: patients rarely write at 3 am. */
  const daytime = (d: Date) => zonedToUtc(localDate(d, TZ), hhmmOf(8 * 60 + Math.floor(rnd() * 13.5 * 60)), TZ);
  const tenantId = randomUUID();

  // ── People ──
  const [ownerId, staffId] = [randomUUID(), randomUUID()];
  await prisma.admin.user.createMany({
    data: await Promise.all(
      [
        { id: ownerId, ...DEMO_OWNER },
        { id: staffId, ...DEMO_STAFF },
      ].map(async ({ password, ...u }) => ({ ...u, emailVerifiedAt: ago(40 * DAY), passwordHash: await argon2.hash(password, { type: argon2.argon2id }) })),
    ),
  });

  const doctors = DOCTORS.map((d) => ({ ...d, id: randomUUID() as string }));
  const patients = PATIENT_NAMES.map((name, i) => ({ id: randomUUID() as string, name, phone: phoneFor(i) }));
  const byName = (name: string) => patients.find((p) => p.name === name)!;

  // ── Appointments: three weeks of history and the coming week ──
  type Appt = { id: string; doctorId: string; doctorName: string; patientId: string; startsAt: Date; endsAt: Date; status: AppointmentStatus; ai: boolean; createdAt: Date; reason: string };
  const appts: Appt[] = [];
  // The featured chats below tell their own story, so these patients get no random bookings.
  const featured = new Set(['Meera Kulkarni', 'Rohan Desai', 'Sana Qureshi', 'Vikram Rao', 'Lakshmi Pillai', 'Arjun Bhat']);
  const regulars = patients.filter((p) => !featured.has(p.name));
  for (let day = -24; day <= 7; day++) {
    const date = addDays(today, day);
    const seenToday = new Set<string>();
    for (const d of doctors) {
      for (const [weekdays, start, end] of d.hours) {
        if (!weekdays.includes(weekdayOf(date))) continue;
        for (let m = minutesOf(start); m + d.slotMin <= minutesOf(end); m += d.slotMin) {
          const load = day <= 0 ? d.load * 1.5 : d.load * (1 - day / 11);
          if (rnd() > load) continue;
          const patient = pick(regulars);
          if (seenToday.has(patient.id)) continue;
          const startsAt = zonedToUtc(date, hhmmOf(m), TZ);
          let createdAt = daytime(new Date(startsAt.getTime() - (1 + rnd() * 3.5) * DAY));
          if (createdAt > ago(3 * HOUR)) createdAt = daytime(ago((1 + rnd() * 2) * DAY)); // must already have been booked
          seenToday.add(patient.id);
          const past = startsAt < now;
          const r = rnd();
          appts.push({
            id: randomUUID(),
            doctorId: d.id,
            doctorName: d.name,
            patientId: patient.id,
            startsAt,
            endsAt: new Date(startsAt.getTime() + d.slotMin * MIN),
            status: r < 0.08 ? 'CANCELLED' : !past ? 'CONFIRMED' : r < 0.15 ? 'NO_SHOW' : 'COMPLETED',
            ai: rnd() < 0.68,
            createdAt,
            reason: pick(d.reasons),
          });
        }
      }
    }
  }

  // ── Conversations ──
  const chats = new Map<string, Chat>();
  const chat = (patientId: string) => {
    let c = chats.get(patientId);
    if (!c) chats.set(patientId, (c = { patientId, messages: [] }));
    return c;
  };
  const m = MESSAGES.en;
  const notice = text(firstContactNotice(DEMO_CLINIC.name, ASSISTANT, null));
  const slotList = (doctor: string, chosen: Date): OutgoingContent =>
    choicesMessage(
      `Here are the next free times with ${doctor}. Which suits you?`,
      [0, 1, 2, 3].map((k) => new Date(chosen.getTime() + k * HOUR)).map((d) => ({ id: `slot:${d.toISOString()}`, title: label(d) })),
    );
  const bookingChat = (a: { patientId: string; doctorName: string; startsAt: Date }, at: Date, ask: string): Msg[] => {
    const t = (s: number) => new Date(at.getTime() - (150 - s) * 1000);
    const confirm = { id: `confirm:${randomUUID().slice(0, 8)}`, title: m.confirmBtn };
    return [
      { at: t(0), from: 'PATIENT', content: text(ask) },
      { at: t(6), from: 'AI', content: slotList(a.doctorName, a.startsAt) },
      { at: t(70), from: 'PATIENT', content: text(label(a.startsAt)), replyId: 'slot' },
      { at: t(74), from: 'AI', content: { type: 'buttons', text: m.confirmPrompt(`Book an appointment with ${a.doctorName} on ${label(a.startsAt)}?`, 'book'), buttons: [confirm, { id: confirm.id.replace('confirm', 'change'), title: m.changeBtn }] } },
      { at: t(146), from: 'PATIENT', content: text(m.confirmBtn), replyId: confirm.id },
      { at: t(150), from: 'AI', content: text(`✅ Your appointment is confirmed: ${a.doctorName}, ${label(a.startsAt)}. If you need to change it, just message us here.`) },
    ];
  };
  const asks = ['Hi, I would like to book an appointment', 'Can I get an appointment this week please?', 'Is the doctor available? I want to book a visit', 'Hello, need an appointment'];
  for (const a of appts) if (a.ai) chat(a.patientId).messages.push(...bookingChat(a, a.createdAt, pick(asks)));

  // Reminders that would already have gone out (also stops the live sweep from sending them again).
  const notifications: Prisma.AppointmentNotificationCreateManyInput[] = [];
  const nameOf = new Map(patients.map((p) => [p.id, p.name]));
  for (const a of appts) {
    const due = new Date(a.startsAt.getTime() - DAY);
    if (a.status === 'CANCELLED' || due > now || a.createdAt > due) continue;
    const id = randomUUID();
    const when = label(a.startsAt).replace(/, (?=\d{1,2}:)/, ' at ');
    const sentAt = new Date(due.getTime() + 2 * MIN);
    if (sentAt > now) continue;
    chat(a.patientId).messages.push({ id, at: sentAt, from: 'SYSTEM', content: text(renderTemplate('appointment_reminder', [nameOf.get(a.patientId)!.split(' ')[0]!, a.doctorName, DEMO_CLINIC.name, when])) });
    notifications.push({ tenantId, appointmentId: a.id, kind: 'REMINDER_24H', startsAt: a.startsAt, status: 'SENT', messageId: id, createdAt: sentAt });
    const due2 = new Date(a.startsAt.getTime() - 2 * HOUR);
    if (due2 <= now && a.startsAt > now) notifications.push({ tenantId, appointmentId: a.id, kind: 'REMINDER_2H', startsAt: a.startsAt, status: 'SENT', createdAt: due2 });
  }

  // Older questions staff or the assistant dealt with, so the review and analytics pages have variety.
  const handovers: { patientId: string; kind: string; reason: string; urgent: boolean; at: Date }[] = [];
  const answers = KNOWLEDGE.slice(0, 6);
  const questions = ['Where can I park?', 'Do you take UPI?', 'Do you have cashless insurance?', 'I may be 10 minutes late, is that ok?', 'Can I just walk in?', 'How do I collect my lab report?'];
  regulars.forEach((p, i) => {
    const at = daytime(ago((2 + rnd() * 18) * DAY));
    const k = i % answers.length;
    chat(p.id).messages.push({ at, from: 'PATIENT', content: text(questions[k]!) }, { at: new Date(at.getTime() + 5000), from: 'AI', content: text(answers[k]!.content) });
    if (i % 6 === 2) {
      const t = new Date(at.getTime() + 10 * MIN);
      chat(p.id).messages.push(
        { at: t, from: 'PATIENT', content: text('STAFF') },
        { at: new Date(t.getTime() + 3000), from: 'AI', content: text(m.handoff) },
        { at: new Date(t.getTime() + 14 * MIN), from: 'STAFF', content: text('Hello, this is Arun from the front desk. How can I help?') },
      );
      handovers.push({ patientId: p.id, kind: 'PATIENT_ASKED', reason: 'Patient asked to talk to staff', urgent: false, at: new Date(t.getTime() + 3000) });
    }
  });

  // ── Featured chats from today: one per behaviour worth seeing ──
  const state = new Map<string, Partial<Prisma.ConversationCreateManyInput>>();
  const say = (name: string, start: number, lines: [SenderType, OutgoingContent | string][], extra: Partial<Prisma.ConversationCreateManyInput> = {}) => {
    const p = byName(name);
    lines.forEach(([from, c], i) => chat(p.id).messages.push({ at: ago(start * MIN - i * 25_000), from, content: typeof c === 'string' ? text(c) : c }));
    state.set(p.id, extra);
    return p;
  };
  const handedOver = (p: { id: string }, minutes: number, kind: string, reason: string, urgent: boolean) => handovers.push({ patientId: p.id, kind, reason, urgent, at: ago(minutes * MIN) });

  const urgent = say(
    'Vikram Rao',
    18,
    [['PATIENT', 'My father has chest pain and is sweating a lot'], ['AI', m.emergency('112')]],
    { mode: 'HUMAN', needsAttention: true, attentionReason: 'URGENT: Possible medical emergency', handedOverAt: ago(17 * MIN), unreadCount: 1 },
  );
  handedOver(urgent, 17, 'EMERGENCY', 'Possible medical emergency', true);

  const billing = say(
    'Sana Qureshi',
    42,
    [['PATIENT', 'I was charged twice for my last visit. I want to talk to a person about a refund'], ['AI', notice], ['AI', m.handoff]],
    { mode: 'HUMAN', needsAttention: true, attentionReason: 'Patient asked to talk to staff', handedOverAt: ago(41 * MIN), unreadCount: 1 },
  );
  handedOver(billing, 41, 'PATIENT_ASKED', 'Patient asked to talk to staff', false);

  say('Rohan Desai', 65, [['PATIENT', 'Do you have parking? And can I pay by UPI?'], ['AI', notice], ['AI', `${KNOWLEDGE[0]!.content}\n\n${KNOWLEDGE[1]!.content}`], ['PATIENT', 'Great, thank you']]);

  const medical = say('Lakshmi Pillai', 95, [
    ['PATIENT', 'I have a fever since yesterday, which tablet should I take?'],
    ['AI', notice],
    ['AI', choicesMessage(m.medical, [{ id: 'menu:book', title: 'Book appointment' }, { id: 'menu:human', title: 'Talk to staff' }])],
  ]);

  const helped = say(
    'Arjun Bhat',
    150,
    [
      ['PATIENT', 'Can I talk to someone about my bill?'],
      ['AI', notice],
      ['AI', m.handoff],
      ['STAFF', 'Hi Arjun, this is Arun at the front desk. I can see your bill. What would you like to check?'],
      ['PATIENT', 'I need an itemised copy for insurance'],
      ['STAFF', 'Of course. It will be ready at the front desk this evening.'],
    ],
    { mode: 'HUMAN', assignedUserId: staffId, handedOverAt: ago(148 * MIN) },
  );
  handedOver(helped, 149, 'PATIENT_ASKED', 'Patient asked to talk to staff', false);

  // Meera booked in Hinglish today; her appointment is real and in the diary.
  const meera = byName('Meera Kulkarni');
  const gp = doctors[0]!;
  let date = addDays(today, 2);
  while (weekdayOf(date) === 0) date = addDays(date, 1);
  const free = ['11:10', '11:30', '11:50', '12:10', '12:30'].map((t) => zonedToUtc(date, t, TZ)).find((s) => !appts.some((a) => a.doctorId === gp.id && a.status === 'CONFIRMED' && a.startsAt.getTime() === s.getTime()));
  if (free) {
    const at = ago(125 * MIN);
    const h = MESSAGES.hinglish;
    const confirmId = `confirm:${randomUUID().slice(0, 8)}`;
    appts.push({ id: randomUUID(), doctorId: gp.id, doctorName: gp.name, patientId: meera.id, startsAt: free, endsAt: new Date(free.getTime() + gp.slotMin * MIN), status: 'CONFIRMED', ai: true, createdAt: at, reason: 'New consultation' });
    say('Meera Kulkarni', 128, [
      ['PATIENT', 'Namaste, mujhe Dr Mehta ka appointment chahiye'],
      ['AI', firstContactNotice(DEMO_CLINIC.name, ASSISTANT, null, 'hinglish')],
      ['AI', choicesMessage(`${gp.name} ke saath agle khaali time yeh hain. Kaun sa time theek rahega?`, [0, 1, 2].map((k) => new Date(free.getTime() + k * HOUR)).map((d) => ({ id: `slot:${d.toISOString()}`, title: label(d) })))],
      ['PATIENT', label(free)],
      ['AI', { type: 'buttons', text: h.confirmPrompt(`${gp.name} ke saath ${label(free)} ka appointment book karein?`, 'book'), buttons: [{ id: confirmId, title: h.confirmBtn }, { id: confirmId.replace('confirm', 'change'), title: h.changeBtn }] }],
      ['PATIENT', h.confirmBtn],
      ['AI', `✅ Aapka appointment confirm ho gaya hai: ${gp.name}, ${label(free)}. Kuch badalna ho to bas yahan message karein.`],
    ]);
  }

  // ── Write everything, in the clinic's own Row Level Security context ──
  await prisma.tenantTx(tenantId, async (tx) => {
    await tx.tenant.create({ data: { id: tenantId, ...DEMO_CLINIC, status: 'ACTIVE', onboardingStep: 9, createdAt: ago(40 * DAY) } });
    await tx.tenantUser.createMany({ data: [{ tenantId, userId: ownerId, role: 'OWNER' }, { tenantId, userId: staffId, role: 'STAFF' }] });
    await tx.clinicHours.createMany({ data: CLINIC_HOURS.flatMap(([days, startTime, endTime]) => days.map((weekday) => ({ tenantId, weekday, startTime, endTime }))) });
    await tx.doctor.createMany({
      data: doctors.map((d) => ({ id: d.id, tenantId, name: d.name, specialisations: d.specialisations, qualifications: d.qualifications, consultationFeeMinor: d.feeRupees * 100, slotDurationMin: d.slotMin })),
    });
    await tx.doctorAvailability.createMany({ data: doctors.flatMap((d) => d.hours.flatMap(([days, startTime, endTime]) => days.map((weekday) => ({ tenantId, doctorId: d.id, weekday, startTime, endTime })))) });
    await tx.aiSettings.create({ data: { tenantId, enabled: true, assistantName: ASSISTANT } });
    for (const k of KNOWLEDGE) await tx.knowledgeItem.create({ data: { tenantId, ...k }, select: { id: true } });
    await tx.whatsAppAccount.create({
      data: { tenantId, provider: 'MOCK', status: 'CONNECTED', phoneNumberId: 'test-riverside-demo', displayPhoneNumber: DEMO_CLINIC.phone, verifiedName: DEMO_CLINIC.name, qualityRating: 'GREEN', connectedAt: ago(39 * DAY) },
    });
    // On a simulated number templates count as approved straight away (see TemplatesService.sync).
    await tx.waTemplate.createMany({ data: TEMPLATE_KEYS.map((name) => ({ tenantId, name, language: TEMPLATE_LANGUAGE, category: templateCategory(name), status: 'APPROVED' })) });
  });

  const firstSeen = (id: string) => new Date(Math.min(ago(DAY).getTime(), ...(chats.get(id)?.messages ?? []).map((x) => x.at.getTime()), ...appts.filter((a) => a.patientId === id).map((a) => a.createdAt.getTime())));
  const conversationIds = new Map([...chats.keys()].map((id) => [id, randomUUID()]));
  const messages: Prisma.MessageCreateManyInput[] = [];
  const conversations: Prisma.ConversationCreateManyInput[] = [];
  for (const c of chats.values()) {
    const p = patients.find((x) => x.id === c.patientId)!;
    const sorted = [...c.messages].sort((a, b) => a.at.getTime() - b.at.getTime());
    const last = sorted.at(-1)!;
    conversations.push({
      id: conversationIds.get(p.id)!,
      tenantId,
      patientId: p.id,
      waId: p.phone,
      lastMessageAt: last.at,
      lastInboundAt: sorted.filter((x) => x.from === 'PATIENT').at(-1)?.at ?? null,
      lastMessagePreview: displayText(last.content).slice(0, 200),
      createdAt: sorted[0]!.at,
      ...state.get(p.id),
    });
    for (const x of sorted) {
      const inbound = x.from === 'PATIENT';
      messages.push({
        id: x.id ?? randomUUID(),
        tenantId,
        conversationId: conversationIds.get(p.id)!,
        direction: inbound ? 'INBOUND' : 'OUTBOUND',
        waMessageId: `wamid.DEMO.${randomUUID()}`,
        type: inbound ? (x.replyId ? 'interactive' : 'text') : x.content.type,
        body: displayText(x.content),
        payload: inbound ? (x.replyId ? { replyId: x.replyId } : undefined) : (x.content as unknown as Prisma.InputJsonValue),
        status: (inbound ? 'RECEIVED' : 'READ') satisfies MessageStatus,
        senderType: x.from,
        senderUserId: x.from === 'STAFF' ? staffId : null,
        sentAt: x.at,
        handledAt: inbound ? x.at : null,
        createdAt: x.at,
      });
    }
  }

  await prisma.tenantTx(tenantId, async (tx) => {
    await tx.patient.createMany({ data: patients.map((p) => ({ id: p.id, tenantId, name: p.name, phone: p.phone, createdAt: firstSeen(p.id) })) });
    await tx.appointment.createMany({
      data: appts.map(({ ai, doctorName: _name, ...a }) => ({ ...a, tenantId, source: ai ? ('WHATSAPP_AI' as const) : ('STAFF' as const), createdByUserId: ai ? null : staffId, cancelledReason: a.status === 'CANCELLED' ? 'Cancelled by patient on WhatsApp' : null })),
    });
    await tx.conversation.createMany({ data: conversations });
    await tx.message.createMany({ data: messages });
    await tx.appointmentEvent.createMany({
      data: appts.flatMap((a) => {
        const by = a.ai ? { actorType: 'AI' as const, actorId: conversationIds.get(a.patientId) ?? null } : { actorType: 'STAFF' as const, actorId: staffId };
        const booked = { tenantId, appointmentId: a.id, type: 'booked', toStatus: 'CONFIRMED' as const, ...by, createdAt: a.createdAt };
        if (a.status === 'CONFIRMED') return [booked];
        const cancelledAt = new Date((a.createdAt.getTime() + Math.min(a.startsAt.getTime(), now.getTime())) / 2);
        const end = a.status === 'CANCELLED' ? { ...by, createdAt: cancelledAt } : { actorType: 'STAFF' as const, actorId: staffId, createdAt: new Date(Math.min(a.endsAt.getTime(), now.getTime())) };
        return [booked, { tenantId, appointmentId: a.id, type: a.status.toLowerCase(), fromStatus: 'CONFIRMED' as const, toStatus: a.status, ...end }];
      }),
    });
    await tx.appointmentNotification.createMany({ data: notifications });
    await tx.handoverEvent.createMany({ data: handovers.map(({ patientId, at, ...h }) => ({ ...h, tenantId, conversationId: conversationIds.get(patientId)!, createdAt: at })) });
    // One reply staff marked as wrong, to show the review loop.
    const reply = await tx.message.findFirst({ where: { tenantId, conversationId: conversationIds.get(medical.id)!, senderType: 'AI' }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (reply) await tx.message.update({ where: { id: reply.id }, data: { reviewVerdict: 'WRONG', reviewNote: 'Could have named Dr. Mehta and offered his earliest time.', reviewedByUserId: staffId, reviewedAt: ago(60 * MIN) } });
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  await seedDemo({ ifEmpty: process.argv.includes('--if-empty'), log: (s) => console.log(s) }).catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}
