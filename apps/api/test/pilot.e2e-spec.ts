/**
 * Pilot readiness: languages, family bookings, voice notes and files, staff alerts, automatic
 * hand-back, the assistant's new tools, outgoing messages and the assistant review page.
 */
import { randomUUID } from 'node:crypto';
import { createTestApp, registerVerifyLogin, sampleDoctor, setupBookableClinic, type TestCtx } from './helpers.js';
import { QueueService } from '../src/common/queue/queue.service.js';
import { MockTransport, type OutgoingContent } from '../src/modules/whatsapp/transport.js';
import { LlmService } from '../src/modules/assistant/llm/llm.service.js';
import { RulesProvider } from '../src/modules/assistant/llm/rules.provider.js';
import { ToolExecutor } from '../src/modules/assistant/tools.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { detectLang, isStaffRequest, isYes } from '../src/modules/assistant/language.js';
import { isEmergency } from '../src/modules/assistant/safety.js';
import { TurnProcessor } from '../src/modules/assistant/turn.processor.js';
import { MessagingService } from '../src/modules/whatsapp/messaging.service.js';
import { LlmError } from '../src/modules/assistant/llm/types.js';
import type { ChatItem, LlmProvider, LlmRequest, LlmResult, TranscriptResult } from '../src/modules/assistant/llm/types.js';

let phoneSeq = 0;
const testPhone = () => `91980010${String(1000 + ++phoneSeq).slice(-4)}`;

const call = (name: string, args: Record<string, unknown> = {}): LlmResult => ({ toolCalls: [{ id: randomUUID(), name, args }], usage: { input: 0, output: 0 }, model: 'scripted' });
const say = (text: string): LlmResult => ({ text, toolCalls: [], usage: { input: 0, output: 0 }, model: 'scripted' });

/** The result of `name` called since the patient's latest message, if any. */
function resultOf<T>(items: ChatItem[], name: string): T | undefined {
  const lastUser = items.map((x, i) => (x.role === 'user' ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  const hit = items.slice(lastUser + 1).find((i) => i.role === 'tool' && i.name === name);
  return hit?.role === 'tool' ? (hit.result as T) : undefined;
}

class Scripted implements LlmProvider {
  readonly name = 'scripted';
  readonly paid = false;
  lastSystem = '';
  transcribe?: (audio: Buffer, mimeType: string) => Promise<TranscriptResult>;
  constructor(private readonly fn: (req: LlmRequest) => LlmResult) {}
  complete(req: LlmRequest): Promise<LlmResult> {
    this.lastSystem = req.system;
    return Promise.resolve(this.fn(req));
  }
}

describe('Pilot readiness', () => {
  let ctx: TestCtx;
  let h: Record<string, string>;
  let doctorId: string;
  let clinicId: string;

  const settle = async () => {
    const q = ctx.app.get(QueueService);
    for (let i = 0; i < 3; i++) {
      await q.drain();
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  const sentTo = (to: string): OutgoingContent[] => ctx.app.get(MockTransport).sent.filter((s) => s.to === to).map((s) => s.content);
  const textOf = (c: OutgoingContent | undefined) => (c && 'text' in c ? c.text : '');
  const choiceIds = (c: OutgoingContent) => (c.type === 'buttons' ? c.buttons.map((b) => b.id) : c.type === 'list' ? c.rows.map((r) => r.id) : []);
  const llm = () => ctx.app.get(LlmService);

  async function patientSays(from: string, msg: string | { replyId: string; replyTitle?: string }, name = 'Test Patient') {
    const body = typeof msg === 'string' ? { from, name, text: msg } : { from, name, ...msg };
    await ctx.http().post('/whatsapp/simulate/inbound').set(h).send(body).expect(202);
    await settle();
    return sentTo(from).at(-1)!;
  }
  async function patientSends(from: string, media: { kind: 'audio' | 'image' | 'document'; mimeType: string; filename?: string }, text?: string) {
    await ctx
      .http()
      .post('/whatsapp/simulate/inbound')
      .set(h)
      .send({ from, name: 'Media Patient', ...(text ? { text } : {}), media: { ...media, dataBase64: Buffer.from('fake-file-bytes').toString('base64') } })
      .expect(202);
    await settle();
  }
  async function convoOf(phone: string) {
    const list = await ctx.http().get('/conversations').query({ search: phone.slice(-8) }).set(h).expect(200);
    const c = list.body.items[0];
    return (await ctx.http().get(`/conversations/${c.id}`).set(h).expect(200)).body;
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    const owner = await registerVerifyLogin(ctx, 'Pilot Owner');
    ({ h, doctorId, clinic: clinicId } = await setupBookableClinic(ctx, owner, 'Pilot Clinic'));
    await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
    await ctx.http().post('/tenants/current/activate').set(h).expect(200);
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  afterEach(() => llm().override(new RulesProvider()));

  describe('language', () => {
    it('recognises Hindi, Hinglish and English', () => {
      expect(detectLang('नमस्ते, मुझे अपॉइंटमेंट चाहिए')).toBe('hi');
      expect(detectLang('Mujhe kal doctor ko dikhana hai')).toBe('hinglish');
      expect(detectLang('kal appointment chahiye')).toBe('hinglish');
      expect(detectLang('I would like to book an appointment for tomorrow')).toBe('en');
      expect(detectLang('Can I come at 5 to see the doctor?')).toBe('en');
    });

    it('sends the patient notice in Hindi or Hinglish when the patient writes that way', async () => {
      const a = testPhone();
      await patientSays(a, 'नमस्ते, मुझे अपॉइंटमेंट चाहिए');
      expect(textOf(sentTo(a)[0])).toMatch(/स्वचालित WhatsApp सहायक/);
      expect(textOf(sentTo(a)[0])).toMatch(/STAFF/);
      const b = testPhone();
      await patientSays(b, 'Namaste, mujhe kal appointment chahiye');
      expect(textOf(sentTo(b)[0])).toMatch(/automated WhatsApp assistant .* se baat kar rahe hain/);
    });

    it('understands Hindi and Hinglish confirmations and requests for a person', () => {
      for (const y of ['haan', 'Haan ji', 'theek hai', 'हाँ', 'ठीक है', 'yes', 'ok']) expect(isYes(y)).toBe(true);
      for (const n of ['no', 'nahi', 'yes but tomorrow']) expect(isYes(n)).toBe(false);
      for (const s of ['STAFF', 'staff', 'I want to talk to a person', 'staff se baat karni hai', 'स्टाफ से बात करनी है']) expect(isStaffRequest(s)).toBe(true);
      expect(isStaffRequest('Is the staff parking free?')).toBe(false);
    });
  });

  describe('emergencies', () => {
    it('catches Hindi and Hinglish emergencies but not questions about the clinic', () => {
      expect(isEmergency('papa ko seene mein dard ho raha hai')).toBe(true);
      expect(isEmergency('मेरी माँ बेहोश हो गई हैं')).toBe(true);
      expect(isEmergency('my son is having a seizure')).toBe(true);
      expect(isEmergency('Do you handle emergency cases?')).toBe(false);
      expect(isEmergency('What is your emergency number?')).toBe(false);
      expect(isEmergency('Is there an emergency ward?')).toBe(false);
      expect(isEmergency('This is an emergency, my father fell')).toBe(true);
    });

    it('answers a Hinglish emergency in Hinglish, hands over as urgent and emails staff', async () => {
      const p = testPhone();
      const before = ctx.email.sent.length;
      const r = await patientSays(p, 'Papa ko seene mein dard ho raha hai');
      expect(textOf(r)).toMatch(/turant 112/);
      const c = await convoOf(p);
      expect(c).toMatchObject({ mode: 'HUMAN', needsAttention: true });
      const mail = ctx.email.sent.slice(before).find((m) => /URGENT: A patient needs a person/.test(m.subject));
      expect(mail?.text).toContain(`/conversations?c=${c.id}`);
      expect(mail?.text).not.toContain('seene'); // message content stays out of email
    });

    it('a question about emergency services is answered, not escalated', async () => {
      const p = testPhone();
      await patientSays(p, 'Do you handle emergency cases?');
      expect((await convoOf(p)).mode).toBe('AI');
    });
  });

  describe('hand-over', () => {
    it('STAFF always reaches a person, even with an AI model that would not hand over', async () => {
      llm().override(new Scripted(() => say('I can help you with that!')));
      const p = testPhone();
      const r = await patientSays(p, 'STAFF');
      expect(textOf(r)).toMatch(/passed this to our clinic team/);
      const c = await convoOf(p);
      expect(c).toMatchObject({ mode: 'HUMAN', needsAttention: true });
    });

    it('hands the chat to staff when the AI provider is still failing on the last retry', async () => {
      llm().override(new Scripted(() => {
        throw new LlmError('AI provider error 429: quota exceeded', true);
      }));
      const p = testPhone();
      await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: p, name: 'Quota Patient', text: 'What are your timings?' }).expect(202);
      await settle();
      expect(sentTo(p)).toHaveLength(0); // first attempt failed; the queue will retry
      const c = await convoOf(p);
      const last = c.messages.filter((m: { direction: string }) => m.direction === 'INBOUND').at(-1);
      await ctx.app.get(TurnProcessor).handle({ tenantId: clinicId, conversationId: c.id, messageId: last.id, optOut: null }, false);
      expect(sentTo(p).map(textOf).join('\n')).toMatch(/passed this to our clinic team/);
      expect(await convoOf(p)).toMatchObject({ mode: 'HUMAN', needsAttention: true });
      expect(await ctx.prisma.admin.handoverEvent.count({ where: { conversationId: c.id, kind: 'PROVIDER_ERROR' } })).toBe(1);
    });

    it('still answers a patient when a reminder went out between their message and the reply', async () => {
      let fail = true;
      const rules = new RulesProvider();
      llm().override(new Scripted((req) => {
        if (fail) throw new LlmError('AI provider error 503', true);
        return (rules as unknown as { decide(i: ChatItem[]): LlmResult }).decide(req.items);
      }));
      const p = testPhone();
      await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: p, name: 'Race Patient', text: 'What are your timings?' }).expect(202);
      await settle();
      const c = await convoOf(p);
      await ctx.app.get(MessagingService).send(clinicId, c.id, { type: 'text', text: 'Reminder: your appointment is tomorrow.' }, { type: 'SYSTEM' });
      fail = false;
      const last = c.messages.filter((m: { direction: string }) => m.direction === 'INBOUND').at(-1);
      await ctx.app.get(TurnProcessor).handle({ tenantId: clinicId, conversationId: c.id, messageId: last.id, optOut: null });
      const texts = sentTo(p).map(textOf);
      expect(texts[0]).toMatch(/Reminder/);
      expect(texts.length).toBeGreaterThan(1); // the notice and an answer followed
      expect((await convoOf(p)).mode).toBe('AI');
    });

    it('takes an idle hand-over back to the assistant, and alerts staff while they hold it', async () => {
      const p = testPhone();
      await patientSays(p, 'I want to talk to a person');
      const c = await convoOf(p);
      expect(c.mode).toBe('HUMAN');

      // Still with staff: no reply, but staff are nudged (throttled, so reset the throttle first).
      await ctx.prisma.admin.conversation.update({ where: { id: c.id }, data: { alertedAt: null } });
      const mails = ctx.email.sent.length;
      const before = sentTo(p).length;
      await patientSays(p, 'hello?');
      expect(sentTo(p).length).toBe(before);
      expect(ctx.email.sent.slice(mails).some((m) => /needs a person/.test(m.subject))).toBe(true);

      // Five hours without staff activity (the default limit is four): the assistant answers again.
      await ctx.prisma.admin.conversation.update({ where: { id: c.id }, data: { handedOverAt: new Date(Date.now() - 5 * 3600_000) } });
      const r = await patientSays(p, 'Hi');
      expect(choiceIds(r)).toContain('menu:book');
      expect((await convoOf(p)).mode).toBe('AI');
    });

    it('never takes a chat back when the clinic sets the limit to 0', async () => {
      const s = (await ctx.http().get('/assistant/settings').set(h).expect(200)).body;
      await ctx.http().put('/assistant/settings').set(h).send({ enabled: true, assistantName: s.assistantName, emergencyNumber: s.emergencyNumber, autoHandbackMinutes: 0 }).expect(200);
      const p = testPhone();
      await patientSays(p, 'STAFF');
      const c = await convoOf(p);
      await ctx.prisma.admin.conversation.update({ where: { id: c.id }, data: { handedOverAt: new Date(Date.now() - 48 * 3600_000) } });
      const before = sentTo(p).length;
      await patientSays(p, 'Hi');
      expect(sentTo(p).length).toBe(before);
      await ctx.http().put('/assistant/settings').set(h).send({ enabled: true, assistantName: s.assistantName, emergencyNumber: s.emergencyNumber, autoHandbackMinutes: 240 }).expect(200);
    });

    it('lets a team member turn alert emails off', async () => {
      expect((await ctx.http().get('/team/me').set(h).expect(200)).body.handoverAlerts).toBe(true);
      await ctx.http().put('/team/me/alerts').set(h).send({ handoverAlerts: false }).expect(200);
      const mails = ctx.email.sent.length;
      await patientSays(testPhone(), 'STAFF');
      expect(ctx.email.sent.length).toBe(mails);
      await ctx.http().put('/team/me/alerts').set(h).send({ handoverAlerts: true }).expect(200);
    });

    it('counts chats that need attention for the dashboard alert', async () => {
      const r = await ctx.http().get('/conversations/summary').set(h).expect(200);
      expect(r.body.attention).toBeGreaterThan(0);
      expect(r.body.urgent).toBeGreaterThan(0);
      expect(r.body.latest.id).toBeTruthy();
    });
  });

  describe('confirmations', () => {
    it('a typed “yes” only books when the last message asked for confirmation', async () => {
      const p = testPhone();
      const times = await patientSays(p, { replyId: 'menu:book', replyTitle: 'Book appointment' });
      await patientSays(p, { replyId: choiceIds(times)[0]!, replyTitle: 'slot' });
      await patientSays(p, 'what are your timings?');
      await patientSays(p, 'yes');
      const list = await ctx.http().get('/patients').query({ search: p.slice(-8) }).set(h).expect(200);
      expect(list.body.items[0].appointmentCount).toBe(0);
    });
  });

  describe('family members', () => {
    it('books for a family member without renaming the person writing, and keeps both in view', async () => {
      llm().override(
        new Scripted((req) => {
          const slots = resultOf<{ slots: { starts_at: string }[] }>(req.items, 'find_available_slots');
          if (!slots) return call('find_available_slots', { doctor_id: doctorId });
          return call('book_appointment', { doctor_id: doctorId, starts_at: slots.slots[0]!.starts_at, for_whom: 'family_member', patient_name: 'Rohan Patil', relation: 'son' });
        }),
      );
      const p = testPhone();
      const confirm = await patientSays(p, 'Please book for my son Rohan Patil', 'Asha Patil');
      expect(textOf(confirm)).toMatch(/for Rohan Patil/);
      const done = await patientSays(p, { replyId: choiceIds(confirm).find((i) => i.startsWith('confirm:'))!, replyTitle: 'Confirm' }, 'Asha Patil');
      expect(textOf(done)).toMatch(/confirmed for Rohan Patil/);

      const contact = (await ctx.http().get('/patients').query({ search: 'Asha Patil' }).set(h).expect(200)).body.items[0];
      const detail = (await ctx.http().get(`/patients/${contact.id}`).set(h).expect(200)).body;
      expect(detail.name).toBe('Asha Patil');
      expect(detail.family).toEqual([expect.objectContaining({ name: 'Rohan Patil', relation: 'son' })]);
      const rohan = (await ctx.http().get(`/patients/${detail.family[0].id}`).set(h).expect(200)).body;
      expect(rohan).toMatchObject({ contactId: contact.id, phone: p });
      expect(rohan.appointments).toHaveLength(1);

      // The inbox shows the family member's appointment on the contact's chat.
      const c = await convoOf(p);
      expect(c.upcoming[0].patient.name).toBe('Rohan Patil');

      // The assistant sees it as theirs to change, and knows the family.
      const mine = await ctx.app.get(ToolExecutor).myAppointments({ tenantId: clinicId, patientId: contact.id, patientName: 'Asha Patil', timeZone: 'Asia/Kolkata', dryRun: true });
      expect(mine.appointments[0]).toMatchObject({ for: 'Rohan Patil' });
      expect(mine.family).toEqual([expect.objectContaining({ name: 'Rohan Patil' })]);

      // Doctor unavailable that day: the message goes to the contact's WhatsApp, naming the patient.
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(rohan.appointments[0].startsAt));
      const r = await ctx.http().post(`/doctors/${doctorId}/unavailable`).set(h).send({ date }).expect(200);
      expect(r.body.notified).toBeGreaterThanOrEqual(1);
      await settle();
      expect(textOf(sentTo(p).at(-1))).toMatch(/Hello Rohan, we are sorry: Dr\. Test Physician at Pilot Clinic is unavailable/);
      const after = await ctx.app.get(ToolExecutor).myAppointments({ tenantId: clinicId, patientId: contact.id, patientName: 'Asha Patil', timeZone: 'Asia/Kolkata', dryRun: true });
      expect(after.appointments[0]).toHaveProperty('doctor_unavailable');
      // New bookings that day are blocked.
      const free = await ctx.http().get('/appointments/slots').query({ doctorId, date }).set(h).expect(200);
      expect(free.body).toEqual([]);
    });

    it('lets staff add a family member', async () => {
      const contact = (await ctx.http().get('/patients').query({ search: 'Asha Patil' }).set(h).expect(200)).body.items[0];
      const m = await ctx.http().post(`/patients/${contact.id}/family`).set(h).send({ name: 'Meera Patil', relation: 'mother' }).expect(201);
      expect(m.body).toMatchObject({ name: 'Meera Patil', contactId: contact.id });
      await ctx.http().post(`/patients/${m.body.id}/family`).set(h).send({ name: 'X Y' }).expect(409);
    });
  });

  describe('voice notes and files', () => {
    it('asks for text and alerts staff when no speech-to-text is available', async () => {
      const p = testPhone();
      await patientSends(p, { kind: 'audio', mimeType: 'audio/ogg; codecs=opus' });
      expect(textOf(sentTo(p).at(-1))).toMatch(/can’t listen to voice messages/);
      const c = await convoOf(p);
      expect(c).toMatchObject({ mode: 'AI', needsAttention: true });
      // Staff can play it.
      const voice = c.messages.find((m: { type: string }) => m.type === 'audio');
      const file = await ctx.http().get(`/conversations/${c.id}/messages/${voice.id}/media`).set(h).expect(200);
      expect(file.headers['content-type']).toMatch(/audio\/ogg/);
    });

    it('transcribes a voice note and answers it', async () => {
      const s = new Scripted((req) => {
        const last = [...req.items].reverse().find((i) => i.role === 'user');
        return say(last?.role === 'user' && /kal appointment/.test(last.text) ? 'Zaroor, kal ke liye time dekhte hain.' : 'Sorry?');
      });
      s.transcribe = () => Promise.resolve({ text: 'Mujhe kal appointment chahiye', usage: { input: 1, output: 1 }, model: 'scripted' });
      llm().override(s);
      const p = testPhone();
      await patientSends(p, { kind: 'audio', mimeType: 'audio/ogg' });
      expect(textOf(sentTo(p).at(-1))).toBe('Zaroor, kal ke liye time dekhte hain.');
      const c = await convoOf(p);
      expect(c.messages.find((m: { type: string }) => m.type === 'audio').body).toBe('[Voice message] Mujhe kal appointment chahiye');
      expect(c.needsAttention).toBe(false);
    });

    it('passes a photo to staff, who can open it', async () => {
      const p = testPhone();
      await patientSends(p, { kind: 'image', mimeType: 'image/jpeg' });
      expect(textOf(sentTo(p).at(-1))).toMatch(/received your file/);
      const c = await convoOf(p);
      expect(c.needsAttention).toBe(true);
      const photo = c.messages.find((m: { type: string }) => m.type === 'image');
      const file = await ctx.http().get(`/conversations/${c.id}/messages/${photo.id}/media`).set(h).expect(200);
      expect(file.headers['content-type']).toBe('image/jpeg');
      expect(Buffer.from(file.body as Buffer).toString()).toBe('fake-file-bytes');
    });
  });

  describe('assistant tools', () => {
    let secondDoctor: string;
    beforeAll(async () => {
      const d = await ctx.http().post('/doctors').set(h).send(sampleDoctor({ name: 'Dr. Kids Specialist', specialisations: ['Paediatrics'] })).expect(201);
      secondDoctor = d.body.id;
      await ctx.http().put(`/doctors/${secondDoctor}/availability`).set(h).send({ availability: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime: '16:00', endTime: '19:00' })) }).expect(200);
    });

    it('finds the earliest times across doctors, within a part of the day, and by everyday specialty words', async () => {
      const tools = ctx.app.get(ToolExecutor);
      const c = { tenantId: clinicId, patientId: null, patientName: null, timeZone: 'Asia/Kolkata', dryRun: true };
      const all = (await tools.findSlots(c, { doctorId: '', specialty: '', date: '', after: '', before: '' })) as { slots: { doctor_id: string }[] };
      expect(new Set(all.slots.map((s) => s.doctor_id)).size).toBe(2);
      const evening = (await tools.findSlots(c, { doctorId: '', specialty: '', date: '', after: '16:30', before: '18:00' })) as { slots: { doctor_id: string; starts_at: string }[] };
      expect(evening.slots.length).toBeGreaterThan(0);
      for (const s of evening.slots) {
        const t = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(new Date(s.starts_at));
        expect(t >= '16:30' && t < '18:00').toBe(true);
        expect(s.doctor_id).toBe(secondDoctor);
      }
      const kids = (await tools.findSlots(c, { doctorId: '', specialty: 'child', date: '', after: '', before: '' })) as { slots: { doctor_id: string }[] };
      expect(kids.slots.every((s) => s.doctor_id === secondDoctor)).toBe(true);
    });

    it('says who is working on a day', async () => {
      const r = await ctx.app.get(ToolExecutor).doctorSchedule({ tenantId: clinicId, patientId: null, patientName: null, timeZone: 'Asia/Kolkata', dryRun: true }, secondDoctor, '2027-01-04');
      expect(r.doctors[0]).toMatchObject({ doctor: 'Dr. Kids Specialist', working: true, hours: ['16:00–19:00'] });
      const sunday = await ctx.app.get(ToolExecutor).doctorSchedule({ tenantId: clinicId, patientId: null, patientName: null, timeZone: 'Asia/Kolkata', dryRun: true }, secondDoctor, '2027-01-03');
      expect(sunday.doctors[0]!.working).toBe(false);
    });

    it('gives the assistant the whole knowledge base and today’s notice, and finds Hindi words', async () => {
      await ctx.http().post('/assistant/knowledge').set(h).send({ category: 'POLICY', title: 'Payment methods', content: 'We accept UPI, cards and cash at the front desk.' }).expect(201);
      await ctx.http().post('/assistant/knowledge').set(h).send({ category: 'DIRECTIONS', title: 'पार्किंग', content: 'पार्किंग क्लिनिक के पीछे मुफ़्त है।' }).expect(201);
      await ctx.http().put('/assistant/notice').set(h).send({ notice: 'Dr. Test Physician is running 30 minutes late today.' }).expect(200);
      const s = new Scripted(() => say('ok'));
      llm().override(s);
      await ctx.http().post('/assistant/sandbox').set(h).send({ messages: [{ role: 'patient', text: 'Do you take UPI?' }] }).expect(200);
      expect(s.lastSystem).toContain('We accept UPI, cards and cash');
      expect(s.lastSystem).toContain('running 30 minutes late');
      expect(s.lastSystem).toMatch(/ask who the appointment is for/);

      const kb = await ctx.app.get(ToolExecutor).searchKnowledge(clinicId, 'पार्किंग कहाँ है');
      expect(kb.results[0]?.title).toBe('पार्किंग');

      await ctx.http().put('/assistant/notice').set(h).send({ notice: null }).expect(200);
      await ctx.http().post('/assistant/sandbox').set(h).send({ messages: [{ role: 'patient', text: 'hi' }] }).expect(200);
      expect(s.lastSystem).not.toContain('running 30 minutes late');
    });

    it('never puts a family member’s name on the person writing', async () => {
      const tools = ctx.app.get(ToolExecutor);
      const contact = (await ctx.http().get('/patients').query({ search: 'Asha Patil' }).set(h).expect(200)).body.items[0];
      const c = { tenantId: clinicId, patientId: contact.id, patientName: 'Asha Patil', timeZone: 'Asia/Kolkata', dryRun: true, lang: 'en' as const };
      const slots = (await tools.findSlots(c, { doctorId: secondDoctor, specialty: '', date: '', after: '', before: '' })) as { slots: { starts_at: string }[] };
      const missing = await tools.proposeBooking(c, { doctor_id: secondDoctor, starts_at: slots.slots[0]!.starts_at, for_whom: 'family_member' });
      expect(missing).toMatchObject({ result: { error: expect.stringMatching(/name of the family member/) } });
      const existing = await tools.proposeBooking(c, { doctor_id: secondDoctor, starts_at: slots.slots[0]!.starts_at, for_whom: 'family_member', patient_name: 'rohan patil' });
      expect(existing).toMatchObject({ final: { pending: { forPatientId: expect.any(String) } } });
    });
  });

  describe('patient names', () => {
    /** Books like a model that sends `args`, and returns what the patient is asked to confirm. */
    const bookAs = (args: Record<string, unknown>) =>
      new Scripted((req) => {
        const booked = resultOf<{ error?: string }>(req.items, 'book_appointment');
        if (booked?.error) return say(`REFUSED ${booked.error}`);
        const slots = resultOf<{ slots: { starts_at: string }[] }>(req.items, 'find_available_slots');
        if (!slots) return call('find_available_slots', { doctor_id: doctorId });
        return call('book_appointment', { doctor_id: doctorId, starts_at: slots.slots[0]!.starts_at, ...args });
      });
    const confirm = (p: string, c: OutgoingContent, name: string) =>
      patientSays(p, { replyId: choiceIds(c).find((i) => i.startsWith('confirm:'))!, replyTitle: 'Confirm' }, name);
    const recordsOf = (phone: string) =>
      ctx.prisma.admin.patient.findMany({ where: { tenantId: clinicId, phone }, select: { name: true, memberKey: true }, orderBy: { createdAt: 'asc' } });

    it('drops a surname the model added to a child’s name, on screen and on the record', async () => {
      llm().override(bookAs({ for_whom: 'family_member', patient_name: 'Aarav Kulkarni', relation: 'son' }));
      const p = testPhone();
      const ask = await patientSays(p, 'Please book for my son Aarav', 'Priya Kulkarni');
      expect(textOf(ask)).toMatch(/Aarav/);
      expect(textOf(ask)).not.toMatch(/Kulkarni/);
      expect(textOf(await confirm(p, ask, 'Priya Kulkarni'))).not.toMatch(/Kulkarni/);
      expect((await recordsOf(p)).map((r) => r.name)).toEqual(['Priya Kulkarni', 'Aarav']);

      // Next time, "Aarav Kulkarni" is the same Aarav, not a second record.
      const again = await patientSays(p, 'One more appointment for Aarav please', 'Priya Kulkarni');
      await confirm(p, again, 'Priya Kulkarni');
      expect(await recordsOf(p)).toHaveLength(2);
    });

    it('does not book for a family member whose name the patient never gave', async () => {
      llm().override(bookAs({ for_whom: 'family_member', patient_name: 'Rahul Verma', relation: 'son' }));
      const p = testPhone();
      expect(textOf(await patientSays(p, 'Please book for my son', 'Priya Kulkarni'))).toMatch(/^REFUSED .*name of the family member/);
      expect(await recordsOf(p)).toHaveLength(1);
    });

    it('never renames the person writing to a name they did not give, or to their child’s', async () => {
      const tools = ctx.app.get(ToolExecutor);
      const c = { tenantId: clinicId, patientId: randomUUID(), patientName: 'Priya', timeZone: 'Asia/Kolkata', dryRun: true, lang: 'en' as const };
      const slots = (await tools.findSlots(c, { doctorId: doctorId, specialty: '', date: '', after: '', before: '' })) as { slots: { starts_at: string }[] };
      const book = (patientName: string, said: string[]) =>
        tools.proposeBooking({ ...c, said }, { doctor_id: doctorId, starts_at: slots.slots[0]!.starts_at, for_whom: 'self', patient_name: patientName });
      const invented = await book('Priya Sharma', ['I want an appointment']);
      expect(invented).toMatchObject({ final: { pending: { kind: 'book', patientName: undefined } } });
      expect(await book('Priya Sharma', ['I am Priya Sharma'])).toMatchObject({ final: { pending: { patientName: 'Priya Sharma' } } });
      expect(await book('Aarav', ['book for my son Aarav'])).toMatchObject({ result: { error: expect.stringMatching(/family_member/) } });
    });

    it('saves only a name the patient wrote', async () => {
      const save = (name: string) =>
        new Scripted((req) => {
          const r = resultOf<{ saved: boolean }>(req.items, 'save_patient_name');
          return r ? say(`saved=${r.saved}`) : call('save_patient_name', { name });
        });
      const p = testPhone();
      llm().override(save('Meera Iyer'));
      expect(textOf(await patientSays(p, 'I would like some information', 'Meera'))).toBe('saved=false');
      expect((await recordsOf(p))[0]!.name).toBe('Meera');
      expect(textOf(await patientSays(p, 'I am Meera Iyer', 'Meera'))).toBe('saved=true');
      expect((await recordsOf(p))[0]!.name).toBe('Meera Iyer');
    });
  });

  describe('language after taps', () => {
    it('stays in Hinglish when the patient taps a time with an English label', async () => {
      const p = testPhone();
      await patientSays(p, 'Namaste, mujhe appointment chahiye');
      /** Taps the first option whose id starts with `prefix`, sending the label the patient sees. */
      const tap = (c: OutgoingContent, prefix: string) => {
        const o = (c.type === 'buttons' ? c.buttons : c.type === 'list' ? c.rows : []).find((x) => x.id.startsWith(prefix))!;
        return patientSays(p, { replyId: o.id, replyTitle: o.title });
      };
      const doctors = await patientSays(p, { replyId: 'menu:book', replyTitle: 'Book appointment' });
      const times = choiceIds(doctors).some((i) => i.startsWith('doctor:')) ? await tap(doctors, 'doctor:') : doctors; // one doctor: straight to times
      const ask = await tap(times, 'slot:');
      const done = await tap(ask, 'confirm:');
      expect(detectLang(textOf(ask))).toBe('hinglish');
      expect(detectLang(textOf(done))).toBe('hinglish');
    });
  });

  describe('outgoing messages', () => {
    async function pastVisit(phone: string, status: 'COMPLETED' | 'NO_SHOW', daysAgo = 1) {
      const patient = await ctx.prisma.admin.patient.findFirst({ where: { tenantId: clinicId, phone, memberKey: '' }, select: { id: true } });
      const startsAt = new Date(Date.now() - daysAgo * 86_400_000);
      return ctx.prisma.admin.appointment.create({
        data: { tenantId: clinicId, doctorId, patientId: patient!.id, startsAt, endsAt: new Date(startsAt.getTime() + 15 * 60_000), status, source: 'STAFF' },
        select: { id: true, startsAt: true },
      });
    }

    it('messages a patient who missed their appointment', async () => {
      const p = testPhone();
      await patientSays(p, 'Hi');
      const a = await pastVisit(p, 'NO_SHOW');
      const r = await ctx.app.get(NotificationsService).deliver({ tenantId: clinicId, appointmentId: a.id, kind: 'NO_SHOW', startsAt: a.startsAt.toISOString() });
      expect(r).toBe('SENT');
      await settle();
      expect(textOf(sentTo(p).at(-1))).toMatch(/we missed you at your appointment/);
    });

    it('sends a follow-up message on the date the doctor set, once, unless a visit is already booked', async () => {
      const p = testPhone();
      await patientSays(p, 'Hi');
      const a = await pastVisit(p, 'COMPLETED', 2);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      await ctx.http().put(`/appointments/${a.id}/follow-up`).set(h).send({ date: today }).expect(200);
      const tooEarly = new Date(`${today}T07:00:00+05:30`);
      expect(await ctx.app.get(NotificationsService).sweepFollowUps(tooEarly)).toBe(0);
      const morning = new Date(`${today}T10:30:00+05:30`);
      expect(await ctx.app.get(NotificationsService).sweepFollowUps(morning)).toBeGreaterThanOrEqual(1);
      await settle();
      expect(textOf(sentTo(p).at(-1))).toMatch(/asked to see you again for a follow-up visit/);
      expect(await ctx.app.get(NotificationsService).sweepFollowUps(morning)).toBe(0);
      await ctx.http().put(`/appointments/${a.id}/follow-up`).set(h).send({ date: '2020-01-01' }).expect(400);
    });

    it('asks for feedback after a completed visit, with the clinic’s review link', async () => {
      await ctx.http().put('/tenants/current/appointment-settings').set(h).send({ bookingMode: 'AUTO_CONFIRM', bookingHorizonDays: 30, minNoticeMinutes: 60, feedbackMessage: true, feedbackLink: 'https://g.page/r/pilot-clinic/review' }).expect(200);
      const p = testPhone();
      await patientSays(p, 'Hi');
      const a = await pastVisit(p, 'COMPLETED');
      expect(await ctx.app.get(NotificationsService).deliver({ tenantId: clinicId, appointmentId: a.id, kind: 'FEEDBACK', startsAt: a.startsAt.toISOString() })).toBe('SENT');
      await settle();
      expect(textOf(sentTo(p).at(-1))).toMatch(/How was your visit\?[\s\S]*https:\/\/g\.page\/r\/pilot-clinic\/review/);
    });
  });

  describe('assistant review', () => {
    it('shows the day’s chats, hand-over reasons, and replies staff marked wrong', async () => {
      const p = testPhone();
      await patientSays(p, 'Hi');
      const c = await convoOf(p);
      const ai = c.messages.find((m: { senderType: string }) => m.senderType === 'AI');
      await ctx.http().post(`/conversations/${c.id}/messages/${ai.id}/review`).set(h).send({ verdict: 'WRONG', note: 'Should have greeted in Hindi' }).expect(200);
      const r = await ctx.http().get('/assistant/review').set(h).expect(200);
      expect(r.body.conversations).toBeGreaterThan(5);
      expect(r.body.handledWithoutStaff).toBeGreaterThan(0);
      expect(r.body.handovers.byKind).toMatchObject({ EMERGENCY: expect.any(Number), PATIENT_ASKED: expect.any(Number), VOICE: expect.any(Number), MEDIA: expect.any(Number) });
      expect(r.body.bookings.assistant).toBeGreaterThan(0);
      expect(r.body.flagged[0]).toMatchObject({ id: ai.id, reviewNote: 'Should have greeted in Hindi' });
      expect(r.body.sample.length).toBeGreaterThan(0);
      // Only assistant messages can be reviewed.
      const patientMsg = c.messages.find((m: { senderType: string }) => m.senderType === 'PATIENT');
      await ctx.http().post(`/conversations/${c.id}/messages/${patientMsg.id}/review`).set(h).send({ verdict: 'GOOD' }).expect(404);
    });
  });
});
