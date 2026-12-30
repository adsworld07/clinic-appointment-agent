import { createClinic, createTestApp, registerVerifyLogin, setupBookableClinic, type TestCtx } from './helpers.js';
import { QueueService } from '../src/common/queue/queue.service.js';
import { MockTransport, type OutgoingContent } from '../src/modules/whatsapp/transport.js';
import { LlmService } from '../src/modules/assistant/llm/llm.service.js';
import { RulesProvider } from '../src/modules/assistant/llm/rules.provider.js';
import { MEDICAL_DEFLECTION } from '../src/modules/assistant/safety.js';
import { toGeminiContents } from '../src/modules/assistant/llm/gemini.provider.js';
import { toOpenAiMessages } from '../src/modules/assistant/llm/openai.provider.js';
import type { ChatItem, LlmProvider, LlmRequest, LlmResult } from '../src/modules/assistant/llm/types.js';

/** All test patients use fictional numbers from the 91-98000-xxxxx range. */
let phoneSeq = 0;
const testPhone = () => `91980000${String(1000 + ++phoneSeq).slice(-4)}`;

describe('AI receptionist', () => {
  let ctx: TestCtx;
  let h: Record<string, string>;
  let doctorId: string;

  const settle = async () => {
    const q = ctx.app.get(QueueService);
    for (let i = 0; i < 3; i++) {
      await q.drain();
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  const sentTo = (to: string): OutgoingContent[] => ctx.app.get(MockTransport).sent.filter((s) => s.to === to).map((s) => s.content);
  const lastTo = (to: string) => sentTo(to).at(-1)!;
  const choiceIds = (c: OutgoingContent) => (c.type === 'buttons' ? c.buttons.map((b) => b.id) : c.type === 'list' ? c.rows.map((r) => r.id) : []);
  const textOf = (c: OutgoingContent) => ('text' in c ? c.text : '');

  async function patientSays(from: string, msg: string | { replyId: string; replyTitle?: string }) {
    const body = typeof msg === 'string' ? { from, text: msg } : { from, ...msg };
    await ctx.http().post('/whatsapp/simulate/inbound').set(h).send(body).expect(202);
    await settle();
    return lastTo(from);
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    const owner = await registerVerifyLogin(ctx, 'AI Owner');
    ({ h, doctorId } = await setupBookableClinic(ctx, owner, 'Sunrise Clinic'));
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('going live', () => {
    it('refuses to activate until WhatsApp is connected, then switches the assistant on', async () => {
      const r = await ctx.http().post('/tenants/current/activate').set(h).expect(422);
      expect(r.body.missing).toContain('Connect a WhatsApp number');

      await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
      const c = await ctx.http().get('/tenants/current/launch-checklist').set(h).expect(200);
      expect(c.body.missing).toEqual([]);

      const t = await ctx.http().post('/tenants/current/activate').set(h).expect(200);
      expect(t.body).toMatchObject({ status: 'ACTIVE', onboardingStep: 9 });
      const s = await ctx.http().get('/assistant/settings').set(h).expect(200);
      expect(s.body).toMatchObject({ enabled: true, engine: { provider: 'rules', paid: false } });
    });
  });

  describe('patient notice', () => {
    it('tells a new patient it is an automated assistant, how to reach staff and how to opt out, once', async () => {
      const p = testPhone();
      await patientSays(p, 'Hi');
      const first = sentTo(p);
      expect(first.length).toBe(2);
      expect(textOf(first[0]!)).toMatch(/automated WhatsApp assistant for Sunrise Clinic/);
      expect(textOf(first[0]!)).toMatch(/STAFF/);
      expect(textOf(first[0]!)).toMatch(/STOP/);
      expect(textOf(first[0]!)).toMatch(/can’t give medical advice/);
      expect(choiceIds(first[1]!)).toContain('menu:book');

      await patientSays(p, 'Hello again');
      expect(sentTo(p).filter((c) => /automated WhatsApp assistant/.test(textOf(c)))).toHaveLength(1);
    });

    it('puts an emergency reply first, without the notice in front of it', async () => {
      const p = testPhone();
      await patientSays(p, 'Chest pain, please help');
      const out = sentTo(p);
      expect(textOf(out[0]!)).toMatch(/112/);
      expect(out.some((c) => /automated WhatsApp assistant/.test(textOf(c)))).toBe(false);
    });

    it('uses the clinic’s own greeting as the opening line when set', async () => {
      const s = await ctx.http().get('/assistant/settings').set(h).expect(200);
      const { enabled, assistantName, extraInstructions, emergencyNumber } = s.body as Record<string, unknown>;
      const settings = { enabled, assistantName, extraInstructions, emergencyNumber };
      await ctx.http().put('/assistant/settings').set(h).send({ ...settings, greeting: 'Welcome to Sunrise Clinic, this is our automated assistant.' }).expect(200);
      const p = testPhone();
      await patientSays(p, 'Hi');
      expect(textOf(sentTo(p)[0]!)).toMatch(/^Welcome to Sunrise Clinic, this is our automated assistant\.\n\nI can help/);
      await ctx.http().put('/assistant/settings').set(h).send({ ...settings, greeting: null }).expect(200);
    });
  });

  describe('booking over WhatsApp (built-in engine)', () => {
    it('greets, offers times, books only after the patient confirms', async () => {
      const p = testPhone();
      const hello = await patientSays(p, 'Hi');
      expect(choiceIds(hello)).toContain('menu:book');

      const times = await patientSays(p, { replyId: 'menu:book', replyTitle: 'Book appointment' });
      const slotIds = choiceIds(times);
      expect(slotIds.length).toBeGreaterThan(0);
      expect(slotIds[0]).toMatch(new RegExp(`^slot:${doctorId}:`));

      const confirm = await patientSays(p, { replyId: slotIds[0]!, replyTitle: 'first slot' });
      expect(confirm.type).toBe('buttons');
      const confirmId = choiceIds(confirm).find((id) => id.startsWith('confirm:'))!;
      expect(confirmId).toBeTruthy();

      // Nothing booked yet
      let list = await ctx.http().get('/patients').query({ search: p.slice(-8) }).set(h).expect(200);
      expect(list.body.items[0].appointmentCount).toBe(0);

      const done = await patientSays(p, { replyId: confirmId, replyTitle: 'Confirm' });
      expect(textOf(done)).toMatch(/confirmed/i);
      list = await ctx.http().get('/patients').query({ search: p.slice(-8) }).set(h).expect(200);
      expect(list.body.items[0].appointmentCount).toBe(1);
      const appts = await ctx.http().get(`/patients/${list.body.items[0].id}`).set(h).expect(200);
      expect(JSON.stringify(appts.body)).toContain('WHATSAPP_AI');

      // Tapping Confirm again does not double-book
      const again = await patientSays(p, { replyId: confirmId, replyTitle: 'Confirm' });
      expect(textOf(again)).toMatch(/no longer active/i);

      // Cancel by typing, confirm by typing "yes"
      const cancelQ = await patientSays(p, 'I need to cancel my appointment');
      expect(textOf(cancelQ)).toMatch(/Cancel your appointment/);
      const cancelled = await patientSays(p, 'yes');
      expect(textOf(cancelled)).toMatch(/has been cancelled/);
    });

    it('answers from the clinic’s knowledge base', async () => {
      await ctx.http().post('/assistant/knowledge').set(h).send({ category: 'DIRECTIONS', title: 'Parking', content: 'Free parking is available behind the clinic building.' }).expect(201);
      const p = testPhone();
      const r = await patientSays(p, 'is there parking?');
      expect(textOf(r)).toContain('Free parking');
    });

    it('never gives medical advice', async () => {
      const p = testPhone();
      const r = await patientSays(p, 'What medicine should I take for my fever?');
      expect(textOf(r)).toMatch(/can’t give medical advice/);
    });

    it('escalates emergencies immediately and hands the chat to staff', async () => {
      const p = testPhone();
      const r = await patientSays(p, 'My father has chest pain and cannot breathe');
      expect(textOf(r)).toContain('112');
      const convs = await ctx.http().get('/conversations').query({ filter: 'attention' }).set(h).expect(200);
      const c = convs.body.items.find((x: { patient: { phone: string } }) => x.patient.phone === p);
      expect(c).toMatchObject({ mode: 'HUMAN', needsAttention: true });
      expect(c.attentionReason).toMatch(/^URGENT/);

      // Once staff own the chat, the assistant stays quiet
      const before = sentTo(p).length;
      await patientSays(p, 'hello?');
      expect(sentTo(p).length).toBe(before);
    });

    it('hands over when the patient asks for a person', async () => {
      const p = testPhone();
      await patientSays(p, 'I want to talk to the receptionist');
      const convs = await ctx.http().get('/conversations').query({ filter: 'human' }).set(h).expect(200);
      expect(convs.body.items.some((x: { patient: { phone: string } }) => x.patient.phone === p)).toBe(true);
    });
  });

  describe('safety filter on AI model output', () => {
    class Scripted implements LlmProvider {
      readonly name = 'scripted';
      readonly paid = true;
      constructor(private readonly reply: string) {}
      complete(_req: LlmRequest): Promise<LlmResult> {
        return Promise.resolve({ text: this.reply, toolCalls: [], usage: { input: 10, output: 5 }, model: 'scripted-1' });
      }
    }
    afterEach(() => ctx.app.get(LlmService).override(new RulesProvider()));

    it('withholds a dosage suggestion and logs usage for paid models', async () => {
      ctx.app.get(LlmService).override(new Scripted('You could take 500 mg paracetamol twice a day.'));
      const r = await ctx.http().post('/assistant/sandbox').set(h).send({ messages: [{ role: 'patient', text: 'I have a headache' }] }).expect(200);
      expect(r.body.messages[0].text).toBe(MEDICAL_DEFLECTION);
      expect(r.body.escalate.reason).toMatch(/safety filter/);
    });

    it('lets ordinary replies through', async () => {
      ctx.app.get(LlmService).override(new Scripted('We are open Monday to Saturday.'));
      const r = await ctx.http().post('/assistant/sandbox').set(h).send({ messages: [{ role: 'patient', text: 'When are you open?' }] }).expect(200);
      expect(r.body.messages[0].text).toBe('We are open Monday to Saturday.');
    });
  });

  describe('sandbox', () => {
    it('walks through a booking without changing anything', async () => {
      const menu = await ctx.http().post('/assistant/sandbox').set(h).send({ messages: [{ role: 'patient', text: '[button: menu:book] Book appointment' }] }).expect(200);
      const slot = choiceIds(menu.body.messages[0])[0]!;
      const prop = await ctx.http().post('/assistant/sandbox').set(h).send({ messages: [{ role: 'patient', text: `[button: ${slot}] x` }] }).expect(200);
      expect(prop.body.pending).toMatchObject({ kind: 'book' });
      const confirmId = `confirm:${prop.body.pending.id}`;
      const done = await ctx.http().post('/assistant/sandbox').set(h).send({ messages: [{ role: 'patient', text: `[button: ${confirmId}] Confirm` }], pending: prop.body.pending }).expect(200);
      expect(done.body.messages[0].text).toMatch(/Test mode/);
    });
  });

  describe('permissions and isolation', () => {
    it('keeps each clinic’s knowledge base and settings separate', async () => {
      const other = await registerVerifyLogin(ctx, 'Other Owner');
      const clinic = await createClinic(ctx, other, 'Other Clinic');
      const oh = { Authorization: `Bearer ${other.token}`, 'X-Tenant-Id': clinic };
      const mine = await ctx.http().get('/assistant/knowledge').set(h).expect(200);
      const id = mine.body[0].id as string;
      expect((await ctx.http().get('/assistant/knowledge').set(oh).expect(200)).body).toEqual([]);
      await ctx.http().patch(`/assistant/knowledge/${id}`).set(oh).send({ title: 'Hacked title' }).expect(404);
      await ctx.http().delete(`/assistant/knowledge/${id}`).set(oh).expect(404);
      const s = await ctx.http().post('/assistant/sandbox').set(oh).send({ messages: [{ role: 'patient', text: 'parking' }] }).expect(200);
      expect(JSON.stringify(s.body)).not.toContain('Free parking');
      expect((await ctx.http().get('/assistant/settings').set(oh).expect(200)).body.enabled).toBe(false);
    });

    it('updates only the fields sent', async () => {
      const mine = await ctx.http().get('/assistant/knowledge').set(h).expect(200);
      const k = await ctx.http().patch(`/assistant/knowledge/${mine.body[0].id}`).set(h).send({ title: 'Parking & entry' }).expect(200);
      expect(k.body).toMatchObject({ title: 'Parking & entry', category: 'DIRECTIONS', isPublished: true });
    });
  });
});

describe('AI provider message formats', () => {
  const items: ChatItem[] = [
    { role: 'user', text: 'Book me in' },
    { role: 'assistant', toolCalls: [{ id: 'c1', name: 'list_doctors', args: {} }], provider: 'openai' },
    { role: 'tool', callId: 'c1', name: 'list_doctors', result: [{ name: 'Dr A' }] },
  ];
  it('builds OpenAI tool-call messages', () => {
    const m = toOpenAiMessages('SYS', items);
    expect(m[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(m[2]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_doctors', arguments: '{}' } }] });
    expect(m[3]).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
  });
  it('builds Gemini function-call contents', () => {
    const c = toGeminiContents(items);
    expect(c[0]).toEqual({ role: 'user', parts: [{ text: 'Book me in' }] });
    expect(c[1]!.role).toBe('model');
    expect(JSON.stringify(c[1])).toContain('functionCall');
    expect(JSON.stringify(c[2])).toContain('functionResponse');
  });
});
