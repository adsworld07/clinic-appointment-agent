/**
 * Messages that arrive while the assistant is still writing its answer to an earlier one: none is lost,
 * none is answered twice, and an emergency never waits.
 */
import { randomUUID } from 'node:crypto';
import { createTestApp, registerVerifyLogin, setupBookableClinic, type TestCtx } from './helpers.js';
import { QueueService, QUEUES } from '../src/common/queue/queue.service.js';
import { MockTransport } from '../src/modules/whatsapp/transport.js';
import { LlmService } from '../src/modules/assistant/llm/llm.service.js';
import { RulesProvider } from '../src/modules/assistant/llm/rules.provider.js';
import { TurnProcessor } from '../src/modules/assistant/turn.processor.js';
import type { ChatItem, LlmProvider, LlmRequest, LlmResult } from '../src/modules/assistant/llm/types.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (text: string): LlmResult => ({ text, toolCalls: [], usage: { input: 0, output: 0 }, model: 'scripted' });
const lastUser = (items: ChatItem[]) => {
  const m = items.findLast((i) => i.role === 'user');
  return m?.role === 'user' ? m.text : '';
};

/** A model that needs `ms` for every answer, like a real one. */
class Slow implements LlmProvider {
  readonly name = 'scripted';
  readonly paid = false;
  readonly seen: string[] = [];
  running = 0;
  constructor(private readonly ms: number, private readonly fn: (req: LlmRequest) => LlmResult) {}
  async complete(req: LlmRequest): Promise<LlmResult> {
    this.seen.push(lastUser(req.items));
    this.running++;
    await sleep(this.ms);
    this.running--;
    return this.fn(req);
  }
}

let seq = 0;
const testPhone = () => `91980020${String(1000 + ++seq).slice(-4)}`;
const EMERGENCY = /call 112/i;
const NOTICE = /automated WhatsApp assistant/;

describe('messages that arrive while a reply is being written', () => {
  let ctx: TestCtx;
  let h: Record<string, string>;
  let clinicId: string;
  let doctorId: string;

  const llm = () => ctx.app.get(LlmService);
  const texts = (to: string) => ctx.app.get(MockTransport).sent.filter((s) => s.to === to).map((s) => ('text' in s.content ? s.content.text : ''));
  /** Replies without the notice every new patient gets first. */
  const replies = (to: string) => texts(to).filter((t) => !NOTICE.test(t));
  const send = (from: string, msg: string | { replyId: string; replyTitle: string }) =>
    ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from, name: 'Waiting Patient', ...(typeof msg === 'string' ? { text: msg } : msg) }).expect(202);
  async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 10_000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await ok()) return;
    throw new Error(`Timed out waiting for: ${what}`);
  }
  /** Until nothing is running, waiting or postponed. */
  async function idle() {
    const q = ctx.app.get(QueueService);
    for (let calm = 0; calm < 3; ) {
      await q.drain();
      calm = (await q.queue(QUEUES.conversation).getJobCounts('delayed')).delayed ? 0 : calm + 1;
      await sleep(80);
    }
  }
  const convoOf = async (phone: string) => {
    const c = (await ctx.http().get('/conversations').query({ search: phone.slice(-8) }).set(h).expect(200)).body.items[0];
    return (await ctx.http().get(`/conversations/${c.id}`).set(h).expect(200)).body as { id: string; mode: string; needsAttention: boolean; messages: { id: string; direction: string; body: string }[] };
  };
  const events = (conversationId: string) => ctx.prisma.admin.handoverEvent.findMany({ where: { conversationId }, select: { kind: true, urgent: true } });
  const bookings = async (phone: string) => ctx.prisma.admin.appointment.count({ where: { tenantId: clinicId, patient: { phone } } });

  beforeAll(async () => {
    ctx = await createTestApp();
    const owner = await registerVerifyLogin(ctx, 'Waiting Owner');
    ({ h, clinic: clinicId, doctorId } = await setupBookableClinic(ctx, owner, 'Waiting Clinic'));
    await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
    await ctx.http().post('/tenants/current/activate').set(h).expect(200);
  });
  afterEach(async () => {
    await idle();
    llm().override(new RulesProvider());
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('answers severe chest pain at once when it comes one second after a message still being answered', async () => {
    const model = new Slow(3_000, () => say('We are open 9 to 6.'));
    llm().override(model);
    const mails = ctx.email.sent.length;
    const p = testPhone();
    await send(p, 'What are your timings?');
    await until('the first reply to be in progress', () => model.running === 1);
    await sleep(1_000);
    await send(p, 'I have severe chest pain');

    await until('the emergency reply', () => texts(p).some((t) => EMERGENCY.test(t)), 1_800);
    expect(model.running).toBe(1); // the first answer was still being written

    await idle();
    expect(replies(p)).toEqual([expect.stringMatching(EMERGENCY)]); // once, and no timetable after it
    expect(model.seen).toEqual(['What are your timings?']); // the model never saw the emergency
    const c = await convoOf(p);
    expect(c).toMatchObject({ mode: 'HUMAN', needsAttention: true });
    expect(await events(c.id)).toEqual([{ kind: 'EMERGENCY', urgent: true }]);
    expect(ctx.email.sent.slice(mails).filter((m) => /URGENT: A patient needs a person/.test(m.subject))).toHaveLength(1);
  });

  it('handles an emergency sent together with other waiting messages', async () => {
    const model = new Slow(1_500, () => say('We are open 9 to 6.'));
    llm().override(model);
    const p = testPhone();
    await send(p, 'What are your timings?');
    await until('the first reply to be in progress', () => model.running === 1);
    await send(p, 'And is there parking?');
    await send(p, 'Papa ko seene mein dard ho raha hai');
    await idle();
    expect(replies(p)).toHaveLength(1);
    expect(replies(p)[0]).toMatch(/112/);
    expect(model.seen).toHaveLength(1);
    expect(await events((await convoOf(p)).id)).toEqual([{ kind: 'EMERGENCY', urgent: true }]);
  });

  it('answers two ordinary messages in order, once each', async () => {
    const model = new Slow(1_500, (r) => say(/parking/.test(lastUser(r.items)) ? 'Parking is free.' : 'We are open 9 to 6.'));
    llm().override(model);
    const p = testPhone();
    await send(p, 'What are your timings?');
    await until('the first reply to be in progress', () => model.running === 1);
    await sleep(500);
    await send(p, 'And is there parking?');
    await idle();
    expect(replies(p)).toEqual(['We are open 9 to 6.', 'Parking is free.']);
    expect(await convoOf(p)).toMatchObject({ mode: 'AI', needsAttention: false });
  });

  it('answers a message that had to wait longer than all retries would last', async () => {
    let n = 0;
    const model = new Slow(8_000, () => say(`Answer ${++n}`));
    llm().override(model);
    const p = testPhone();
    await send(p, 'What are your timings?');
    await until('the first reply to be in progress', () => model.running === 1);
    await send(p, 'And is there parking?');
    await until('both answers', () => replies(p).length === 2, 20_000);
    expect(replies(p)).toEqual(['Answer 1', 'Answer 2']);
    expect(model.seen).toEqual(['What are your timings?', 'And is there parking?']);
  });

  it('answers a message once when its job is delivered again, also for an emergency', async () => {
    const p = testPhone();
    await send(p, 'I have severe chest pain');
    await idle();
    const c = await convoOf(p);
    const messageId = c.messages.find((m) => m.direction === 'INBOUND')!.id;
    const again = () => ctx.app.get(TurnProcessor).handle({ tenantId: clinicId, conversationId: c.id, messageId, optOut: null });
    await Promise.all([again(), again()]);
    await idle();
    expect(texts(p)).toHaveLength(1);

    // Two workers with the same, still unanswered message.
    await ctx.prisma.admin.message.update({ where: { id: messageId }, data: { handledAt: null } });
    await ctx.prisma.admin.conversation.update({ where: { id: c.id }, data: { mode: 'AI' } });
    await Promise.all([again(), again()]);
    await idle();
    expect(texts(p)).toHaveLength(2);
  });

  it('drops a reply when staff take the chat over while it is being written', async () => {
    const model = new Slow(1_500, () => say('We are open 9 to 6.'));
    llm().override(model);
    const p = testPhone();
    await send(p, 'What are your timings?');
    await until('the reply to be in progress', () => model.running === 1);
    await ctx.prisma.admin.conversation.updateMany({ where: { tenantId: clinicId, patient: { phone: p } }, data: { mode: 'HUMAN', handedOverAt: new Date() } });
    await idle();
    expect(texts(p)).toEqual([]);
  });

  /** A model that offers the first free time for any message. */
  const booking = (ms: number) =>
    new Slow(ms, (r) => {
      const at = r.items.findLastIndex((i) => i.role === 'user');
      const found = r.items.slice(at).find((i) => i.role === 'tool' && i.name === 'find_available_slots');
      const starts = found?.role === 'tool' ? (found.result as { slots: { starts_at: string }[] }).slots[0]!.starts_at : '';
      const [name, args] = starts ? ['book_appointment', { doctor_id: doctorId, starts_at: starts, for_whom: 'self', patient_name: 'Waiting Patient' }] : ['find_available_slots', { doctor_id: doctorId }];
      return { toolCalls: [{ id: randomUUID(), name: name as string, args: args as Record<string, unknown> }], usage: { input: 0, output: 0 }, model: 'scripted' };
    });

  it('does not book on a “yes” written before the patient could see the question', async () => {
    const model = booking(800);
    llm().override(model);
    const p = testPhone();
    await send(p, 'Book me the first free time, my name is Waiting Patient');
    await until('the question to be in progress', () => model.running === 1);
    await send(p, 'yes');
    await idle();
    expect(replies(p)[0]).toMatch(/Dr\. Test Physician/);
    expect(await bookings(p)).toBe(0);
  });

  it('still books when “Confirm” is followed at once by “thanks”, and does not book twice', async () => {
    llm().override(booking(50));
    const p = testPhone();
    await send(p, 'Book me the first free time, my name is Waiting Patient');
    await idle();
    const question = ctx.app.get(MockTransport).sent.filter((s) => s.to === p).at(-1)!.content;
    const confirm = question.type === 'buttons' ? question.buttons.find((b) => b.id.startsWith('confirm:'))!.id : '';
    llm().override(new Slow(50, () => say('You are welcome.')));
    await Promise.all([send(p, { replyId: confirm, replyTitle: 'Confirm' }), sleep(30).then(() => send(p, 'thanks'))]);
    await idle();
    expect(await bookings(p)).toBe(1);
    expect(replies(p).at(-1)).toBe('You are welcome.');
    expect(replies(p).filter((t) => /confirmed/.test(t)).length).toBeGreaterThan(0);
  });
});
