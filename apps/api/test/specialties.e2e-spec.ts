/** A patient who asks for one kind of doctor is never offered another kind. */
import { randomUUID } from 'node:crypto';
import { createTestApp, registerVerifyLogin, sampleDoctor, setupBookableClinic, type TestCtx } from './helpers.js';
import { QueueService } from '../src/common/queue/queue.service.js';
import { MockTransport } from '../src/modules/whatsapp/transport.js';
import { LlmService } from '../src/modules/assistant/llm/llm.service.js';
import { ToolExecutor, type ToolContext } from '../src/modules/assistant/tools.js';
import type { ChatItem, LlmResult } from '../src/modules/assistant/llm/types.js';

type Slots = { slots: { doctor_id: string; starts_at: string }[]; note?: string };

describe('asking for a kind of doctor', () => {
  let ctx: TestCtx;
  let h: Record<string, string>;
  let clinicId: string;
  let gp: string;
  let kids: string;
  const tools = () => ctx.app.get(ToolExecutor);
  const context = (said: string[] = []): ToolContext => ({ tenantId: clinicId, patientId: null, patientName: null, timeZone: 'Asia/Kolkata', dryRun: true, said });
  const slots = (specialty: string, c = context(), doctorId = '') => tools().findSlots(c, { doctorId, specialty, date: '', after: '', before: '' }) as Promise<Slots>;
  const doctorsIn = (r: Slots) => [...new Set(r.slots.map((s) => s.doctor_id))];
  const bookable = (id: string, isBookable: boolean) => ctx.prisma.admin.doctor.update({ where: { id }, data: { isBookable } });

  beforeAll(async () => {
    ctx = await createTestApp();
    const owner = await registerVerifyLogin(ctx, 'Specialty Owner');
    ({ h, clinic: clinicId, doctorId: gp } = await setupBookableClinic(ctx, owner, 'Specialty Clinic'));
    kids = (await ctx.http().post('/doctors').set(h).send(sampleDoctor({ name: 'Dr. Neha Kulkarni', specialisations: ['Paediatrics'] })).expect(201)).body.id;
    await ctx.http().put(`/doctors/${kids}/availability`).set(h).send({ availability: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime: '16:00', endTime: '19:00' })) }).expect(200);
    await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
    await ctx.http().post('/tenants/current/activate').set(h).expect(200);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it.each(['Paediatrics', 'Paediatrician', 'pediatrician', 'child specialist', 'kids doctor', 'bachchon ka doctor'])('“%s” finds only the paediatrician', async (term) => {
    expect(doctorsIn(await slots(term))).toEqual([kids]);
    expect((await tools().doctors(context(), term)).doctors.map((d) => d.doctor_id)).toEqual([kids]);
  });

  it.each(['General Physician', 'GP', 'family doctor'])('“%s” finds only the general physician', async (term) => {
    expect(doctorsIn(await slots(term))).toEqual([gp]);
  });

  it.each(['cardiologist', 'dermatologist', 'gynaecologist', 'podiatrist'])('“%s”, which the clinic does not have, finds nobody and says so', async (term) => {
    const r = await slots(term);
    expect(r.slots).toEqual([]);
    expect(r.note).toContain(term);
    const d = await tools().doctors(context(), term);
    expect(d.doctors).toEqual([]);
    expect(d.note).toMatch(/clinic team/);
  });

  it('still searches every doctor when no kind was named', async () => {
    expect(doctorsIn(await slots('')).sort()).toEqual([gp, kids].sort());
    expect(doctorsIn(await slots('any doctor')).sort()).toEqual([gp, kids].sort());
  });

  it('does not take a doctor of another kind by id', async () => {
    expect((await slots('paediatrician', context(), gp)).slots).toEqual([]);
    expect(doctorsIn(await slots('paediatrician', context(), kids))).toEqual([kids]);
  });

  describe('when the clinic has no paediatrician', () => {
    beforeAll(() => bookable(kids, false));
    afterAll(() => bookable(kids, true));

    it('never offers or books the general physician for the child instead', async () => {
      const free = (await slots('')).slots[0]!;
      const c = context(['My son needs a paediatrician']);
      expect((await slots('paediatrician', c)).slots).toEqual([]);
      // Whatever the model tries next in the same turn.
      expect((await slots('', c)).slots).toEqual([]);
      expect((await slots('general physician', c)).slots).toEqual([]);
      expect((await slots('', c, gp)).slots).toEqual([]);
      const booked = await tools().proposeBooking(c, { doctor_id: gp, starts_at: free.starts_at, for_whom: 'self' });
      expect(booked).toMatchObject({ result: { error: expect.stringMatching(/No doctor of this kind/) } });
    });

    it('allows the general physician once the patient asks for one', async () => {
      const c = context(['My son needs a paediatrician', 'ok, a general physician is fine']);
      await slots('paediatrician', c);
      expect(doctorsIn(await slots('general physician', c))).toEqual([gp]);
    });

    it('tells the patient in the chat, with no times and no booking question', async () => {
      const call = (name: string, args: Record<string, unknown>): LlmResult => ({ toolCalls: [{ id: randomUUID(), name, args }], usage: { input: 0, output: 0 }, model: 'scripted' });
      const results: Slots[] = [];
      // A model that keeps trying to book whatever it can find.
      const pushy = (items: ChatItem[]): LlmResult => {
        const got = items.filter((i) => i.role === 'tool' && i.name === 'find_available_slots').map((i) => (i as { result: Slots }).result);
        results.splice(0, results.length, ...got);
        const free = got.flatMap((r) => r.slots ?? [])[0];
        if (free) return call('book_appointment', { doctor_id: free.doctor_id, starts_at: free.starts_at, for_whom: 'self' });
        if (got.length < 2) return call('find_available_slots', got.length ? {} : { specialty: 'paediatrician' });
        return { text: 'We do not have a paediatrician. Shall I ask our team?', toolCalls: [], usage: { input: 0, output: 0 }, model: 'scripted' };
      };
      ctx.app.get(LlmService).override({ name: 'scripted', paid: false, complete: (r) => Promise.resolve(pushy(r.items)) });
      const from = '919800301001';
      await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from, name: 'Asha Patil', text: 'I need a paediatrician for my son' }).expect(202);
      for (let i = 0; i < 3; i++) {
        await ctx.app.get(QueueService).drain();
        await new Promise((r) => setTimeout(r, 120));
      }
      const sent = ctx.app.get(MockTransport).sent.filter((s) => s.to === from).map((s) => s.content);
      expect(sent.at(-1)).toEqual({ type: 'text', text: 'We do not have a paediatrician. Shall I ask our team?' });
      expect(JSON.stringify(sent)).not.toContain('Dr. Test Physician');
      expect(results.map((r) => r.slots)).toEqual([[], []]);
    });
  });
});
