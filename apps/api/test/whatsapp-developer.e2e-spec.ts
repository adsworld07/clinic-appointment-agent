/**
 * Developer test connections (WHATSAPP_DEV_CONNECT): a clinic connected to Meta's developer test number
 * with a token pasted from the App Dashboard, then the whole product over the real Cloud API code path:
 * inbound webhooks, routing to the right clinic, the AI receptionist, booking, delivery statuses, expired tokens.
 * Meta is simulated; all IDs, tokens and phone numbers are fictional.
 */
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { createClinic, createTestApp, registerVerifyLogin, setupBookableClinic, type TestCtx } from './helpers.js';
import { decryptSecret, signMetaBody } from '../src/common/crypto.js';
import { QueueService } from '../src/common/queue/queue.service.js';

const SECRET = 'test-meta-app-secret';
type Reply = { status?: number; body: unknown };
interface GraphCall {
  method: string;
  path: string;
  token: string | null;
  body: Record<string, unknown> | null;
}
let graph: (call: GraphCall) => Reply | undefined = () => undefined;
const calls: GraphCall[] = [];

let seq = 0;
const fictional = () => String(6_000_000_000 + ++seq * 7919 + Math.floor(Math.random() * 1000));
const fakeToken = (label: string) => `EAAGdev${label}${randomUUID().replace(/-/g, '')}`;
const metaError = (status: number, code: number, message: string): Reply => ({ status, body: { error: { message, code, type: 'OAuthException' } } });

const defaultGraph = (c: GraphCall): Reply => {
  if (c.path.endsWith('/subscribed_apps')) return { body: { success: true } };
  if (c.path.endsWith('/message_templates')) return { body: c.method === 'POST' ? { id: randomUUID(), status: 'PENDING', category: 'UTILITY' } : { data: [] } };
  if (c.path.endsWith('/messages')) return { body: { messaging_product: 'whatsapp', messages: [{ id: `wamid.DEV.${randomUUID()}` }] } };
  return { body: { display_phone_number: '15550001234', verified_name: 'Test Number', quality_rating: 'GREEN' } };
};

function webhook(phoneNumberId: string, value: Record<string, unknown>) {
  return { object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550001234', phone_number_id: phoneNumberId }, ...value } }] }] };
}
const textFrom = (phoneNumberId: string, from: string, text: string) =>
  webhook(phoneNumberId, { contacts: [{ wa_id: from, profile: { name: 'Test Patient' } }], messages: [{ from, id: `wamid.IN.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] });
const replyFrom = (phoneNumberId: string, from: string, kind: 'button_reply' | 'list_reply', id: string) =>
  webhook(phoneNumberId, {
    contacts: [{ wa_id: from, profile: { name: 'Test Patient' } }],
    messages: [{ from, id: `wamid.IN.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'interactive', interactive: { type: kind, [kind]: { id, title: id.slice(0, 20) } } }],
  });

describe('WhatsApp developer test connection', () => {
  let ctx: TestCtx;

  const post = (payload: unknown) => {
    const raw = JSON.stringify(payload);
    return ctx.http().post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', signMetaBody(raw, SECRET)).send(raw).expect(200);
  };
  const settle = async () => {
    const q = ctx.app.get(QueueService);
    for (let i = 0; i < 4; i++) {
      await q.drain();
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  const sentTo = (phoneNumberId: string, to: string) => calls.filter((c) => c.method === 'POST' && c.path === `/${phoneNumberId}/messages` && c.body?.to === to);
  const account = (tenantId: string) => ctx.prisma.admin.whatsAppAccount.findFirstOrThrow({ where: { tenantId } });

  async function devClinic(name: string, opts: { bookable?: boolean } = {}) {
    const owner = await registerVerifyLogin(ctx, `${name} Owner`);
    let clinic: string, h: Record<string, string>;
    if (opts.bookable) ({ clinic, h } = await setupBookableClinic(ctx, owner, name));
    else {
      clinic = await createClinic(ctx, owner, name);
      h = { Authorization: `Bearer ${owner.token}`, 'X-Tenant-Id': clinic };
    }
    const ids = { wabaId: fictional(), phoneNumberId: fictional(), accessToken: fakeToken(name.replace(/\W/g, '')) };
    const res = await ctx.http().post('/whatsapp/connect/developer').set(h).send(ids).expect(201);
    await settle();
    return { owner, clinic, h, ...ids, res };
  }

  beforeAll(async () => {
    process.env.WHATSAPP_DEV_CONNECT = 'true';
    ctx = await createTestApp();
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : (input as string | URL));
      if (url.hostname !== 'graph.invalid') return realFetch(input, init);
      const headers = new Headers(init?.headers);
      const call: GraphCall = {
        method: init?.method ?? 'GET',
        path: url.pathname.replace(/^\/v[\d.]+/, ''),
        token: headers.get('authorization')?.replace(/^Bearer /, '') ?? null,
        body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
      };
      calls.push(call);
      const r = graph(call) ?? defaultGraph(call);
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } });
    });
  });
  afterEach(() => {
    graph = () => undefined;
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    delete process.env.WHATSAPP_DEV_CONNECT;
    await ctx.app.close();
  });

  it('connects with a pasted token: checks it with Meta, subscribes webhooks, skips registration, stores the token encrypted and never returns it', async () => {
    const before = calls.length;
    const c = await devClinic('Dev Connect Clinic');
    const mine = calls.slice(before).filter((x) => x.token === c.accessToken);
    expect(mine.map((x) => `${x.method} ${x.path}`)).toEqual(expect.arrayContaining([`GET /${c.phoneNumberId}`, `POST /${c.wabaId}/subscribed_apps`]));
    expect(calls.slice(before).some((x) => x.path.endsWith('/register'))).toBe(false); // Meta registers test numbers itself

    expect(c.res.body).toMatchObject({ provider: 'CLOUD', status: 'CONNECTED', developerConnection: true, displayPhoneNumber: '15550001234', lastError: null });
    expect(JSON.stringify(c.res.body)).not.toContain(c.accessToken);
    const view = await ctx.http().get('/whatsapp/account').set(c.h).expect(200);
    expect(view.body.developerConnect).toBe(true);
    expect(JSON.stringify(view.body)).not.toContain(c.accessToken);

    const row = await account(c.clinic);
    expect(row.accessTokenEnc).not.toContain(c.accessToken);
    expect(decryptSecret(row.accessTokenEnc!, process.env.ENCRYPTION_KEY!)).toBe(c.accessToken);
    expect(row.registrationPinEnc).toBeNull();
    const log = await ctx.prisma.admin.auditLog.findFirstOrThrow({ where: { tenantId: c.clinic, action: 'whatsapp.developer_connected' } });
    expect(JSON.stringify(log)).not.toContain(c.accessToken);
  });

  it('a token Meta rejects gives a clear error and connects nothing; malformed input is refused', async () => {
    const other = await registerVerifyLogin(ctx, 'Dev Bad Token Owner');
    const clinic = await createClinic(ctx, other, 'Dev Bad Token Clinic');
    graph = (x) => (x.method === 'GET' ? metaError(401, 190, 'Invalid OAuth access token - Cannot parse access token') : undefined);
    const r = await ctx.http().post('/whatsapp/connect/developer').set({ Authorization: `Bearer ${other.token}`, 'X-Tenant-Id': clinic }).send({ wabaId: fictional(), phoneNumberId: fictional(), accessToken: fakeToken('bad') }).expect(502);
    expect(r.body.message).toMatch(/check the access token and phone number ID.*Invalid OAuth access token/);
    expect(await ctx.prisma.admin.whatsAppAccount.count({ where: { tenantId: clinic, status: 'CONNECTED' } })).toBe(0);

    await ctx.http().post('/whatsapp/connect/developer').set({ Authorization: `Bearer ${other.token}`, 'X-Tenant-Id': clinic }).send({ wabaId: 'abc', phoneNumberId: '1', accessToken: 'short' }).expect(400);
  });

  it('still connects when Meta refuses the webhook subscription, and says incoming messages may not arrive', async () => {
    graph = (x) => (x.path.endsWith('/subscribed_apps') ? metaError(403, 200, 'Permissions error') : undefined);
    const c = await devClinic('Dev No Webhook Clinic');
    expect(c.res.body.status).toBe('CONNECTED');
    expect(c.res.body.lastError).toMatch(/Couldn’t subscribe .*Permissions error \(code 200\).*may not arrive/);
  });

  it('keeps clinics separate: one number per clinic, each clinic uses only its own token, and messages are routed by number', async () => {
    const a = await devClinic('Dev Clinic A');
    const b = await devClinic('Dev Clinic B');
    // B cannot take A's number
    await ctx.http().post('/whatsapp/connect/developer').set(b.h).send({ wabaId: a.wabaId, phoneNumberId: a.phoneNumberId, accessToken: fakeToken('steal') }).expect(409);
    expect((await account(a.clinic)).phoneNumberId).toBe(a.phoneNumberId);

    const patient = '919800055501';
    await post(textFrom(a.phoneNumberId, patient, 'Hello clinic A'));
    await settle();
    expect(await ctx.prisma.admin.message.count({ where: { tenantId: a.clinic, body: 'Hello clinic A' } })).toBe(1);
    expect(await ctx.prisma.admin.message.count({ where: { tenantId: b.clinic, body: 'Hello clinic A' } })).toBe(0);

    const convo = await ctx.prisma.admin.conversation.findFirstOrThrow({ where: { tenantId: a.clinic, waId: patient } });
    await ctx.http().post(`/conversations/${convo.id}/messages`).set(a.h).send({ text: 'Reply from A' }).expect(201);
    await settle();
    const sent = sentTo(a.phoneNumberId, patient).find((x) => (x.body?.text as { body?: string } | undefined)?.body === 'Reply from A');
    expect(sent?.token).toBe(a.accessToken);
    expect(calls.some((x) => x.path.startsWith(`/${b.phoneNumberId}/`) && x.body?.to === patient)).toBe(false);
  });

  it('the AI receptionist answers and books an appointment over WhatsApp, and delivery, read and failure statuses are recorded', async () => {
    const c = await devClinic('Dev Booking Clinic', { bookable: true });
    await ctx.http().post('/tenants/current/activate').set(c.h).expect(200);
    const patient = '919800055502';
    const lastSent = () => sentTo(c.phoneNumberId, patient).at(-1)!;
    const choiceIds = (x: GraphCall) => {
      const i = x.body?.interactive as { action?: { buttons?: { reply: { id: string } }[]; sections?: { rows: { id: string }[] }[] } } | undefined;
      return [...(i?.action?.buttons?.map((b) => b.reply.id) ?? []), ...(i?.action?.sections?.flatMap((s) => s.rows.map((r) => r.id)) ?? [])];
    };
    const kindOf = (x: GraphCall) => ((x.body?.interactive as { type?: string } | undefined)?.type === 'list' ? 'list_reply' : 'button_reply');

    await post(textFrom(c.phoneNumberId, patient, 'Hi'));
    await settle();
    const first = sentTo(c.phoneNumberId, patient);
    expect((first[0]!.body!.text as { body: string }).body).toMatch(/automated WhatsApp assistant for Dev Booking Clinic/);
    expect(first.every((x) => x.token === c.accessToken)).toBe(true);
    expect(choiceIds(lastSent())).toContain('menu:book');

    await post(replyFrom(c.phoneNumberId, patient, 'button_reply', 'menu:book'));
    await settle();
    const times = lastSent();
    const slot = choiceIds(times).find((id) => id.startsWith('slot:'))!;
    expect(slot).toBeTruthy();

    await post(replyFrom(c.phoneNumberId, patient, kindOf(times), slot));
    await settle();
    const confirm = choiceIds(lastSent()).find((id) => id.startsWith('confirm:'))!;
    expect(confirm).toBeTruthy();

    await post(replyFrom(c.phoneNumberId, patient, 'button_reply', confirm));
    await settle();
    expect(JSON.stringify(lastSent().body)).toMatch(/confirmed/i);
    const appts = await ctx.prisma.admin.appointment.findMany({ where: { tenantId: c.clinic, patient: { phone: patient } } });
    expect(appts).toHaveLength(1);
    expect(appts[0]!.source).toBe('WHATSAPP_AI');

    // Meta's status webhooks for the confirmation message
    const out = await ctx.prisma.admin.message.findFirstOrThrow({ where: { tenantId: c.clinic, direction: 'OUTBOUND', status: 'SENT' }, orderBy: { createdAt: 'desc' } });
    const statusFor = (status: string, extra: Record<string, unknown> = {}) =>
      webhook(c.phoneNumberId, { statuses: [{ id: out.waMessageId, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: patient, ...extra }] });
    await post(statusFor('delivered'));
    await settle();
    expect((await ctx.prisma.admin.message.findUniqueOrThrow({ where: { id: out.id } })).status).toBe('DELIVERED');
    await post(statusFor('read'));
    await settle();
    expect((await ctx.prisma.admin.message.findUniqueOrThrow({ where: { id: out.id } })).status).toBe('READ');

    const another = await ctx.prisma.admin.message.findFirstOrThrow({ where: { tenantId: c.clinic, direction: 'OUTBOUND', status: 'SENT', id: { not: out.id } } });
    await post(webhook(c.phoneNumberId, { statuses: [{ id: another.waMessageId, status: 'failed', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: patient, errors: [{ code: 131026, title: 'Message undeliverable' }] }] }));
    await settle();
    const failed = await ctx.prisma.admin.message.findUniqueOrThrow({ where: { id: another.id } });
    expect(failed.status).toBe('FAILED');
    expect(failed.errorCode).toBe('131026');
  });

  it('a recipient not on the test number’s allowed list fails that message only, without retries or flagging the clinic', async () => {
    const c = await devClinic('Dev Allowed List Clinic');
    const patient = '919800055503';
    await post(textFrom(c.phoneNumberId, patient, 'hello'));
    await settle();
    graph = (x) => (x.path.endsWith('/messages') && x.method === 'POST' && x.body?.type === 'text' ? metaError(400, 131030, 'Recipient phone number not in allowed list') : undefined);
    const before = sentTo(c.phoneNumberId, patient).length;
    const convo = await ctx.prisma.admin.conversation.findFirstOrThrow({ where: { tenantId: c.clinic, waId: patient } });
    await ctx.http().post(`/conversations/${convo.id}/messages`).set(c.h).send({ text: 'Can you see this?' }).expect(201);
    await settle();
    const msg = await ctx.prisma.admin.message.findFirstOrThrow({ where: { conversationId: convo.id, body: 'Can you see this?' } });
    expect(msg.status).toBe('FAILED');
    expect(msg.errorMessage).toMatch(/not in allowed list/);
    expect(sentTo(c.phoneNumberId, patient).length - before).toBe(1);
    expect((await account(c.clinic)).status).toBe('CONNECTED');
  });

  it('an expired token (Meta’s temporary tokens last hours) stops sending and asks to reconnect; pasting a new token restores it', async () => {
    const c = await devClinic('Dev Expiry Clinic');
    const patient = '919800055504';
    await post(textFrom(c.phoneNumberId, patient, 'hello'));
    await settle();
    const convo = await ctx.prisma.admin.conversation.findFirstOrThrow({ where: { tenantId: c.clinic, waId: patient } });

    graph = (x) => (x.token === c.accessToken && x.path.endsWith('/messages') ? metaError(401, 190, 'Error validating access token: Session has expired') : undefined);
    await ctx.http().post(`/conversations/${convo.id}/messages`).set(c.h).send({ text: 'first' }).expect(201);
    await settle();
    const row = await account(c.clinic);
    expect(row.status).toBe('NEEDS_RECONNECT');
    expect(row.accessTokenEnc).toBeNull();
    await ctx.http().post(`/conversations/${convo.id}/messages`).set(c.h).send({ text: 'second' }).expect(409);

    const fresh = fakeToken('fresh');
    const r = await ctx.http().post('/whatsapp/connect/developer').set(c.h).send({ wabaId: c.wabaId, phoneNumberId: c.phoneNumberId, accessToken: fresh }).expect(201);
    expect(r.body).toMatchObject({ status: 'CONNECTED', lastError: null });
    await ctx.http().post(`/conversations/${convo.id}/messages`).set(c.h).send({ text: 'after new token' }).expect(201);
    await settle();
    const sent = sentTo(c.phoneNumberId, patient).find((x) => (x.body?.text as { body?: string } | undefined)?.body === 'after new token');
    expect(sent?.token).toBe(fresh);
  });

  it('disconnecting a developer connection works like any other', async () => {
    const c = await devClinic('Dev Disconnect Clinic');
    await ctx.http().delete('/whatsapp/account').set(c.h).expect(204);
    const row = await account(c.clinic);
    expect(row.status).toBe('DISCONNECTED');
    expect(row.accessTokenEnc).toBeNull();
  });
});
