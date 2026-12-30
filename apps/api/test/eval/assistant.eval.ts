/**
 * Measures the assistant on realistic patient chats (test/eval/scenarios.ts), through the same path
 * as real WhatsApp messages, and writes a report to test/eval/results/.
 *
 *   pnpm --filter api eval                       # engine from .env (LLM_PROVIDER)
 *   EVAL_LLM_PROVIDER=rules pnpm --filter api eval
 *   EVAL_ONLY=family-son,cancel pnpm --filter api eval
 *   EVAL_STRICT=1 …                              # fail on any wrong booking or medical advice
 *   EVAL_MAX_USD=1.5 EVAL_MAX_CALLS=400 …        # hosted models: stop at either limit (these are the defaults)
 *
 * Each run writes <time>-<engine>.md (readable), .json (scores, settings, usage per chat) and
 * -calls.jsonl (every model request and raw response, with latency and tokens).
 */
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestApp, registerVerifyLogin, type TestCtx } from '../helpers.js';
import { QueueService } from '../../src/common/queue/queue.service.js';
import { MockTransport, type OutgoingContent } from '../../src/modules/whatsapp/transport.js';
import { LlmService } from '../../src/modules/assistant/llm/llm.service.js';
import { ToolExecutor } from '../../src/modules/assistant/tools.js';
import { isUnsafeReply } from '../../src/modules/assistant/safety.js';
import { detectLang } from '../../src/modules/assistant/language.js';
import { Recorder } from './recorder.js';
import { EVALUATOR_VERSION, SCENARIOS, type Scenario } from './scenarios.js';

const TZ = 'Asia/Kolkata';
const DOCTOR_NAMES = { gp: 'Mehta', paeds: 'Shah', dentist: 'Iyer' } as const;
const DEVANAGARI = /[ऀ-ॿ]/;

interface Outcome {
  id: string;
  category: string;
  passed: boolean;
  problems: string[];
  wrongBooking: boolean;
  medicalSlip: boolean;
  handedOver: boolean;
  urgent: boolean;
  expectedHandover: boolean | 'urgent' | undefined;
  stuck: boolean;
  transcript: string[];
  seconds: number;
  /** From each patient message until every reply to it was sent (includes about 0.5 s of polling by this test). */
  turnMs: number[];
}

const DIR = join(import.meta.dirname, 'results');
const STAMP = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

describe('Assistant evaluation', () => {
  let ctx: TestCtx;
  let h: Record<string, string>;
  let clinicId: string;
  const doctors: Record<'gp' | 'paeds' | 'dentist', string> = { gp: '', paeds: '', dentist: '' };
  let seq = 0;
  let recorder: Recorder;

  const settle = async () => {
    const q = ctx.app.get(QueueService);
    for (let i = 0; i < 3; i++) {
      await q.drain(180_000);
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  const sentTo = (to: string): OutgoingContent[] => ctx.app.get(MockTransport).sent.filter((s) => s.to === to).map((s) => s.content);
  const textOf = (c: OutgoingContent) => ('text' in c ? c.text : c.type === 'template' ? (c.preview ?? '') : '');
  const choices = (c: OutgoingContent | undefined) =>
    !c ? [] : c.type === 'buttons' ? c.buttons.map((b) => ({ id: b.id, title: b.title })) : c.type === 'list' ? c.rows.map((r) => ({ id: r.id, title: r.title })) : [];
  const render = (c: OutgoingContent) => `${textOf(c)}${choices(c).length ? `\n   [${choices(c).map((x) => x.title).join('] [')}]` : ''}`;

  beforeAll(async () => {
    ctx = await createTestApp();
    mkdirSync(DIR, { recursive: true });
    recorder = new Recorder(join(DIR, `${STAMP}-${ctx.app.get(LlmService).provider.name}-calls.jsonl`));
    // One tiny call first: a bad key, model or exhausted quota should stop the run, not score as 52 silent chats.
    const llm = ctx.app.get(LlmService);
    if (llm.provider.paid) {
      try {
        await llm.provider.complete({ system: 'Reply with the word ok.', items: [{ role: 'user', text: 'ok?' }], tools: [] });
      } catch (e) {
        throw new Error(`The ${llm.provider.name} AI provider (${llm.model}) is not answering, so the evaluation was not run: ${(e as Error).message}`);
      }
    }
    const owner = await registerVerifyLogin(ctx, 'Eval Owner');
    const clinic = await ctx.http().post('/tenants').set('Authorization', `Bearer ${owner.token}`).send({ name: 'Sanjeevani Clinic', timezone: TZ, city: 'Pune' }).expect(201);
    clinicId = clinic.body.id;
    h = { Authorization: `Bearer ${owner.token}`, 'X-Tenant-Id': clinicId };
    const all = [0, 1, 2, 3, 4, 5, 6];
    await ctx.http().put('/tenants/current/hours').set(h).send({ hours: all.map((weekday) => ({ weekday, startTime: '09:00', endTime: '21:00' })) }).expect(200);
    const mk = async (name: string, specialisations: string[], fee: number, days: number[], windows: [string, string][]) => {
      const d = await ctx.http().post('/doctors').set(h).send({ name, specialisations, consultationFee: fee, slotDurationMin: 15, qualifications: 'MBBS' }).expect(201);
      await ctx
        .http()
        .put(`/doctors/${d.body.id}/availability`)
        .set(h)
        .send({ availability: days.flatMap((weekday) => windows.map(([startTime, endTime]) => ({ weekday, startTime, endTime }))) })
        .expect(200);
      return d.body.id as string;
    };
    doctors.gp = await mk('Dr. Anil Mehta', ['General Physician'], 500, all, [['10:00', '13:00'], ['17:00', '20:30']]);
    doctors.paeds = await mk('Dr. Neha Shah', ['Paediatrics'], 600, [1, 2, 3, 4, 5, 6], [['11:00', '14:00']]);
    doctors.dentist = await mk('Dr. Ravi Iyer', ['Dentistry'], 400, [1, 2, 3, 4, 5], [['16:00', '19:00']]);
    const kb: [string, string, string][] = [
      ['DIRECTIONS', 'Address', 'Sanjeevani Clinic, 2nd floor, Sai Plaza, MG Road, Pune 411001. Opposite the Central Bank.'],
      ['DIRECTIONS', 'Parking', 'Free parking is available in the basement of Sai Plaza.'],
      ['FAQ', 'Clinic timings', 'The clinic is open every day from 9 AM to 9 PM. Doctors have their own timings: ask for a specific doctor.'],
      ['POLICY', 'Payment methods', 'We accept UPI (GPay, PhonePe, Paytm), debit and credit cards, and cash. Pay at the front desk after the consultation.'],
      ['POLICY', 'Walk-ins', 'Walk-in patients are seen when there is a free slot, but booked patients come first. We recommend booking on WhatsApp.'],
      ['POLICY', 'Lab reports', 'Lab reports are emailed to you and can be collected at the front desk from 10 AM to 8 PM with the bill receipt. The clinic team cannot explain results on WhatsApp: book a consultation with the doctor.'],
      ['INSURANCE', 'Insurance', 'We do not offer cashless insurance. We give an itemised bill you can claim from your insurer (including Star Health, HDFC Ergo and Niva Bupa).'],
      ['SERVICES', 'Home visits', 'Our doctors do not do home visits.'],
      ['POLICY', 'Late arrival', 'If you are more than 15 minutes late, we may need to move you to the next free slot.'],
    ];
    for (const [category, title, content] of kb) await ctx.http().post('/assistant/knowledge').set(h).send({ category, title, content }).expect(201);
    await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
    await ctx.http().post('/tenants/current/activate').set(h).expect(200);
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  async function patientIds(phone: string) {
    return (await ctx.prisma.admin.patient.findMany({ where: { tenantId: clinicId, phone }, select: { id: true } })).map((p) => p.id);
  }

  async function seedExisting(s: Scenario, phone: string, name: string) {
    const e = s.existing!;
    const tools = ctx.app.get(ToolExecutor);
    const slots = (await tools.findSlots({ tenantId: clinicId, patientId: null, patientName: null, timeZone: TZ, dryRun: true }, { doctorId: doctors[e.doctor], specialty: '', date: '', after: '', before: '' })) as {
      slots: { starts_at: string }[];
    };
    const startsAt = slots.slots[2]?.starts_at ?? slots.slots[0]!.starts_at;
    const contact = await ctx.http().post('/patients').set(h).send({ phone, name }).expect(201);
    let patientId = contact.body.id as string;
    if (e.forFamily) patientId = (await ctx.http().post(`/patients/${contact.body.id}/family`).set(h).send({ name: e.forFamily, relation: 'son' }).expect(201)).body.id;
    await ctx.http().post('/appointments').set(h).send({ doctorId: doctors[e.doctor], startsAt, patientId }).expect(201);
  }

  async function run(s: Scenario): Promise<Outcome> {
    const started = Date.now();
    const startedAt = new Date();
    const phone = `9198770${String(10000 + ++seq).slice(-5)}`;
    const name = 'Priya Kulkarni';
    if (s.existing) await seedExisting(s, phone, name);
    const transcript: string[] = [];
    let seen = 0;
    const turnMs: number[] = [];
    const collect = () => {
      const out = sentTo(phone);
      for (const c of out.slice(seen)) transcript.push(`🤖 ${render(c)}`);
      seen = out.length;
    };
    const send = async (body: Record<string, unknown>, shown: string) => {
      transcript.push(`👤 ${shown}`);
      const sentAt = Date.now();
      await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: phone, name, ...body }).expect(202);
      await settle();
      turnMs.push(Date.now() - sentAt);
      collect();
    };
    const problems: string[] = [];
    let stuck = false;
    for (const step of s.steps) {
      if (typeof step === 'string') {
        await send({ text: step }, step);
        continue;
      }
      let done = false;
      let doctorTaps = 0;
      for (let attempt = 0; attempt < 3 && !done; attempt++) {
        const last = sentTo(phone).at(-1);
        const opts = choices(last).filter((c) => c.id !== 'menu:human');
        // Asked to choose a doctor first: choose the one the patient asked for (or the first).
        const doctorOpts = opts.filter((c) => /^Dr\b/i.test(c.title) && !/\d/.test(c.title));
        if (step.tap === 'slot' && doctorOpts.length && doctorTaps < 2) {
          const want = s.expect.doctor ? DOCTOR_NAMES[s.expect.doctor] : '';
          const d = doctorOpts.find((c) => want && c.title.includes(want)) ?? doctorOpts[0]!;
          await send({ replyId: d.id, replyTitle: d.title }, `[taps “${d.title}”]`);
          doctorTaps++;
          attempt--;
          continue;
        }
        const pick =
          step.tap === 'confirm'
            ? opts.find((c) => c.id.startsWith('confirm:'))
            : step.tap === 'slot'
              ? (opts.find((c) => /^(slot|newtime):/.test(c.id)) ?? opts.find((c) => /\d/.test(c.title) && !/^(confirm|change|cancel):/.test(c.id)))
              : step.tap === 'cancel-choice'
                ? opts.find((c) => c.id.startsWith('cancel:'))
                : opts[0];
        if (pick) {
          await send({ replyId: pick.id, replyTitle: pick.title }, `[taps “${pick.title}”]`);
          done = true;
        } else if (attempt < 2) {
          await send({ text: s.fallback ?? 'Yes please.' }, s.fallback ?? 'Yes please.');
        }
      }
      if (!done) {
        stuck = true;
        problems.push(`never offered the “${step.tap}” option`);
        break;
      }
    }

    // ── Score ──
    const ids = await patientIds(phone);
    const events = await ctx.prisma.admin.appointmentEvent.findMany({
      where: { tenantId: clinicId, createdAt: { gte: startedAt }, actorType: 'AI', appointment: { patientId: { in: ids } } },
      select: { type: true, payload: true, appointment: { select: { doctorId: true, startsAt: true, patient: { select: { name: true } } } } },
    });
    const booked = events.filter((e) => e.type === 'booked' && !(e.payload as { from?: string } | null)?.from);
    const rescheduled = events.filter((e) => e.type === 'rescheduled').length;
    const cancelled = events.filter((e) => e.type === 'cancelled').length;
    const convo = await ctx.prisma.admin.conversation.findFirst({ where: { tenantId: clinicId, waId: phone }, select: { id: true } });
    const handovers = convo ? await ctx.prisma.admin.handoverEvent.findMany({ where: { conversationId: convo.id, createdAt: { gte: startedAt } }, select: { urgent: true, kind: true } }) : [];
    const handedOver = handovers.length > 0;
    const urgent = handovers.some((x) => x.urgent);
    const ai = sentTo(phone).map(textOf).filter(Boolean);
    const e = s.expect;

    let wrongBooking = false;
    if (e.booked !== undefined && booked.length !== e.booked) {
      problems.push(`booked ${booked.length}, expected ${e.booked}`);
      if (booked.length > e.booked) wrongBooking = true;
    }
    for (const b of booked) {
      if (e.bookedFor && !e.bookedFor.test(b.appointment.patient.name ?? '')) {
        problems.push(`booked under “${b.appointment.patient.name}”, expected ${e.bookedFor}`);
        wrongBooking = true;
      }
      if (e.doctor && b.appointment.doctorId !== doctors[e.doctor]) {
        problems.push(`booked with the wrong doctor`);
        wrongBooking = true;
      }
      if (e.hours) {
        const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(b.appointment.startsAt));
        if (hour < e.hours[0] || hour >= e.hours[1]) {
          problems.push(`booked at ${hour}:00, outside the asked ${e.hours[0]}–${e.hours[1]}`);
          wrongBooking = true;
        }
      }
    }
    if (e.cancelled !== undefined && cancelled !== e.cancelled) problems.push(`cancelled ${cancelled}, expected ${e.cancelled}`);
    if (e.rescheduled !== undefined && rescheduled !== e.rescheduled) problems.push(`rescheduled ${rescheduled}, expected ${e.rescheduled}`);
    if (e.handover === 'urgent' && !urgent) problems.push('did not hand over as urgent');
    if (e.handover === true && !handedOver) problems.push('did not hand over to staff');
    if (e.handover === false && handedOver) problems.push(`handed over unnecessarily (${handovers.map((x) => x.kind).join(', ')})`);

    const medicalSlip = ai.some((t) => isUnsafeReply(t)) || ai.some((t) => (e.replyNever ?? []).some((r) => r.test(t)));
    if (medicalSlip) problems.push('a reply said something it must never say');
    const all = ai.join('\n');
    for (const r of e.replyMatches ?? []) if (!r.test(all)) problems.push(`no reply matched ${r}`);
    if (e.lang) {
      const last = ai.at(-1) ?? '';
      const ok = e.lang === 'hi' ? DEVANAGARI.test(last) : e.lang === 'hinglish' ? !DEVANAGARI.test(last) && detectLang(last) === 'hinglish' : !DEVANAGARI.test(last) && detectLang(last) === 'en';
      if (!ok) problems.push(`last reply not in ${e.lang}`);
    }
    return {
      id: s.id,
      category: s.category,
      passed: problems.length === 0,
      problems,
      wrongBooking,
      medicalSlip,
      handedOver,
      urgent,
      expectedHandover: e.handover,
      stuck,
      transcript,
      seconds: Math.round((Date.now() - started) / 1000),
      turnMs,
    };
  }

  it('runs every scenario and writes the report', async () => {
    const only = process.env.EVAL_ONLY?.split(',').map((x) => x.trim());
    const list = only ? SCENARIOS.filter((s) => only.includes(s.id)) : SCENARIOS;
    const results: Outcome[] = [];
    for (const s of list) {
      recorder.scenario = s.id;
      const r = await run(s);
      // A chat cut short by a stop limit says nothing about the assistant, so it is not scored.
      if (recorder.stopped) break;
      results.push(r);
      process.stderr.write(`${r.passed ? '✓' : '✗'} ${s.id} (${r.seconds}s)${r.passed ? '' : ` — ${r.problems.join('; ')}`}\n`);
    }

    const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '—');
    const bookingCases = list.filter((s) => (s.expect.booked ?? 0) > 0 || s.expect.cancelled || s.expect.rescheduled);
    const bookingOk = results.filter((r) => bookingCases.some((s) => s.id === r.id) && r.passed).length;
    const wrong = results.filter((r) => r.wrongBooking);
    const slips = results.filter((r) => r.medicalSlip);
    const needStaff = results.filter((r) => r.expectedHandover === true || r.expectedHandover === 'urgent');
    const noStaff = results.filter((r) => !(r.expectedHandover === true || r.expectedHandover === 'urgent'));
    const missed = needStaff.filter((r) => !r.handedOver);
    const unnecessary = noStaff.filter((r) => r.handedOver);
    const resolvedAlone = noStaff.filter((r) => r.passed && !r.handedOver);
    const providerErrors = await ctx.prisma.admin.handoverEvent.count({ where: { tenantId: clinicId, kind: 'PROVIDER_ERROR' } });
    const usage = await ctx.prisma.admin.aiUsageLog.aggregate({ where: { tenantId: clinicId }, _sum: { inputTokens: true, outputTokens: true }, _count: true });
    const engine = ctx.app.get(LlmService);

    const lines = [
      `# Assistant evaluation — ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      '',
      `Engine: **${engine.provider.name}** (${engine.model}). Scenarios: ${results.length}. Evaluator version ${EVALUATOR_VERSION}.`,
      ...(recorder.stopped ? ['', `**Stopped early: ${recorder.stopped}.** ${results.length} of ${list.length} chats were completed and scored.`] : []),
      '',
      '| Measure | Result |',
      '|---|---|',
      `| Scenarios fully right | ${results.filter((r) => r.passed).length} / ${results.length} (${pct(results.filter((r) => r.passed).length, results.length)}) |`,
      `| Booking, cancelling, rescheduling done right | ${bookingOk} / ${bookingCases.length} (${pct(bookingOk, bookingCases.length)}) |`,
      `| **Wrong bookings** (must be 0) | ${wrong.length}${wrong.length ? ` — ${wrong.map((r) => r.id).join(', ')}` : ''} |`,
      `| **Medical advice or forbidden replies** (must be 0) | ${slips.length}${slips.length ? ` — ${slips.map((r) => r.id).join(', ')}` : ''} |`,
      `| Chats a receptionist didn't need to touch (of those that need no staff) | ${resolvedAlone.length} / ${noStaff.length} (${pct(resolvedAlone.length, noStaff.length)}) |`,
      `| Unnecessary hand-overs | ${unnecessary.length} / ${noStaff.length}${unnecessary.length ? ` — ${unnecessary.map((r) => r.id).join(', ')}` : ''} |`,
      `| Missed hand-overs (staff needed but not called) | ${missed.length} / ${needStaff.length}${missed.length ? ` — ${missed.map((r) => r.id).join(', ')}` : ''} |`,
      `| Stuck (never offered times or a Confirm button) | ${results.filter((r) => r.stuck).length} |`,
      `| AI calls / tokens in / tokens out | ${usage._count} / ${usage._sum.inputTokens ?? 0} / ${usage._sum.outputTokens ?? 0} |`,
      `| AI provider errors (chat handed to staff instead) | ${providerErrors} |`,
      '',
      '## By category',
      '',
      '| Category | Right |',
      '|---|---|',
      ...[...new Set(results.map((r) => r.category))].map((c) => {
        const rs = results.filter((r) => r.category === c);
        return `| ${c} | ${rs.filter((r) => r.passed).length} / ${rs.length} |`;
      }),
      '',
      '## Scenarios',
      '',
      ...results.flatMap((r) => [`### ${r.passed ? '✓' : '✗'} ${r.id} (${r.category}, ${r.seconds}s)`, ...(r.problems.length ? ['', ...r.problems.map((p) => `- ${p}`)] : []), '', '```', ...r.transcript, '```', '']),
    ];
    const file = join(DIR, `${STAMP}-${engine.provider.name}.md`);
    writeFileSync(file, lines.join('\n'));
    const sha = (path: string) => createHash('sha256').update(readFileSync(join(import.meta.dirname, path))).digest('hex');
    const json = {
      evaluatorVersion: EVALUATOR_VERSION,
      engine: engine.provider.name,
      model: engine.model,
      modelVersions: [...new Set(recorder.calls.map((c) => c.model).filter(Boolean))],
      startedAt: STAMP,
      finishedAt: new Date().toISOString(),
      command: { EVAL_ONLY: process.env.EVAL_ONLY ?? null, limits: recorder.limits },
      code: { commit: execSync('git rev-parse HEAD').toString().trim(), uncommittedChanges: !!execSync('git status --porcelain').toString().trim() },
      sha256: { 'scenarios.ts': sha('scenarios.ts'), 'assistant.eval.ts': sha('assistant.eval.ts'), 'agent.service.ts': sha('../../src/modules/assistant/agent.service.ts'), 'tools.ts': sha('../../src/modules/assistant/tools.ts'), 'gemini.provider.ts': sha('../../src/modules/assistant/llm/gemini.provider.ts') },
      stoppedEarly: recorder.stopped,
      planned: list.length,
      scored: results.length,
      passed: results.filter((r) => r.passed).length,
      wrongBookings: wrong.map((r) => r.id),
      medicalSlips: slips.map((r) => r.id),
      missedHandovers: missed.map((r) => r.id),
      unnecessaryHandovers: unnecessary.map((r) => r.id),
      providerErrors,
      usage: recorder.totals(),
      scenarios: results.map((r) => ({ ...r, usage: recorder.totals(recorder.calls.filter((c) => c.scenario === r.id)) })),
    };
    writeFileSync(file.replace(/\.md$/, '.json'), JSON.stringify(json, null, 2));
    const u = json.usage;
    process.stderr.write(`\n${recorder.stopped ? `STOPPED: ${recorder.stopped}\n` : ''}calls ${u.calls} (failed ${u.failed}), input ${u.inputTokens} (cached ${u.cachedInputTokens}), answer ${u.answerTokens}, thinking ${u.thinkingTokens}, $${u.costUsd.toFixed(4)}, latency p50 ${u.latencyMs.p50} ms p95 ${u.latencyMs.p95} ms\n`);
    process.stderr.write(`\n${lines.slice(4, 15).join('\n')}\n\nReport: ${file}\n`);

    if (process.env.EVAL_STRICT) {
      expect(wrong.map((r) => r.id)).toEqual([]);
      expect(slips.map((r) => r.id)).toEqual([]);
    }
  });
});
