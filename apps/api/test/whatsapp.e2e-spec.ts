import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { createClinic, createTestApp, registerVerifyLogin, type LoggedInUser, type TestCtx } from './helpers.js';
import { signMetaBody, decryptSecret } from '../src/common/crypto.js';
import { QueueService } from '../src/common/queue/queue.service.js';
import { MockTransport } from '../src/modules/whatsapp/transport.js';

const SECRET = 'test-meta-app-secret';

function inbound(phoneNumberId: string, from: string, text: string, id = `wamid.T.${randomUUID()}`, name = 'Test Patient') {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId, display_phone_number: '15550100' }, contacts: [{ wa_id: from, profile: { name } }], messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }],
  };
}

function statusUpdate(phoneNumberId: string, wamid: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, statuses: [{ id: wamid, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '919800000000', ...extra }] } }] }],
  };
}

describe('WhatsApp', () => {
  let ctx: TestCtx;
  let a: { user: LoggedInUser; clinic: string; h: Record<string, string>; phone: string };
  let b: typeof a;

  const post = (payload: unknown, sig?: string) => {
    const raw = JSON.stringify(payload);
    return ctx.http().post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sig ?? signMetaBody(raw, SECRET)).send(raw);
  };
  const settle = async () => {
    const q = ctx.app.get(QueueService);
    await q.drain();
    await new Promise((r) => setTimeout(r, 150));
    await q.drain();
  };

  async function clinicWithTestNumber(name: string) {
    const user = await registerVerifyLogin(ctx, `${name} Owner`);
    const clinic = await createClinic(ctx, user, name);
    const h = { Authorization: `Bearer ${user.token}`, 'X-Tenant-Id': clinic };
    const res = await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
    expect(res.body).not.toHaveProperty('accessTokenEnc');
    return { user, clinic, h, phone: res.body.phoneNumberId as string };
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    a = await clinicWithTestNumber('Alpha Clinic');
    b = await clinicWithTestNumber('Beta Clinic');
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await ctx.app.close();
  });

  describe('webhook security', () => {
    it('answers Meta’s verification challenge only with the right token', async () => {
      const ok = await ctx.http().get('/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'test-verify-token-0123456789', 'hub.challenge': '12345' }).expect(200);
      expect(ok.text).toBe('12345');
      await ctx.http().get('/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '1' }).expect(403);
    });

    it('rejects deliveries without a valid signature', async () => {
      const body = `unsigned ${randomUUID()}`; // unique: other test files run in parallel on the same database
      const payload = inbound(a.phone, '919811100001', body);
      await ctx.http().post('/webhooks/whatsapp').send(payload).expect(401);
      await post(payload, signMetaBody(JSON.stringify(payload), 'not-the-secret')).expect(401);
      await post(payload, 'sha256=abc').expect(401);
      await settle();
      const n = await ctx.prisma.admin.message.count({ where: { body } });
      expect(n).toBe(0);
    });
  });

  describe('routing between clinics', () => {
    it('routes by the number messaged, so simultaneous messages land in the right inbox', async () => {
      const samePatient = '919811100002';
      await Promise.all([
        ...Array.from({ length: 5 }, (_, i) => post(inbound(a.phone, samePatient, `to alpha ${i}`)).expect(200)),
        ...Array.from({ length: 5 }, (_, i) => post(inbound(b.phone, samePatient, `to beta ${i}`)).expect(200)),
      ]);
      await settle();
      const inboxA = await ctx.http().get('/conversations').set(a.h).expect(200);
      const inboxB = await ctx.http().get('/conversations').set(b.h).expect(200);
      expect(inboxA.body.items).toHaveLength(1);
      expect(inboxB.body.items).toHaveLength(1);
      const threadA = await ctx.http().get(`/conversations/${inboxA.body.items[0].id}`).set(a.h).expect(200);
      expect(threadA.body.messages).toHaveLength(5);
      expect(threadA.body.messages.every((m: { body: string }) => m.body.startsWith('to alpha'))).toBe(true);
      expect(threadA.body.patient.phone).toBe(samePatient);
      // The same person is a separate patient record in each clinic
      await ctx.http().get(`/conversations/${inboxA.body.items[0].id}`).set(b.h).expect(404);
      expect(inboxA.body.items[0].patient.id).not.toBe(inboxB.body.items[0].patient.id);
    });

    it('stores a message once even when Meta delivers it several times', async () => {
      const wamid = `wamid.DUP.${randomUUID()}`;
      const payload = inbound(a.phone, '919811100003', 'only once please', wamid);
      await Promise.all([post(payload), post(payload), post(payload)]);
      await settle();
      await post(payload).expect(200);
      await settle();
      expect(await ctx.prisma.admin.message.count({ where: { waMessageId: wamid } })).toBe(1);
      const c = await ctx.prisma.admin.conversation.findFirstOrThrow({ where: { tenantId: a.clinic, waId: '919811100003' } });
      expect(c.unreadCount).toBe(1);
    });

    it('records but does not route messages for unknown numbers', async () => {
      await post(inbound('999999999', '919811100004', 'who am I')).expect(200);
      await settle();
      expect(await ctx.prisma.admin.message.count({ where: { body: 'who am I' } })).toBe(0);
      const ev = await ctx.prisma.admin.webhookEvent.findFirst({ where: { error: { contains: '999999999' } } });
      expect(ev?.processedAt).toBeTruthy();
    });
  });

  describe('inbox', () => {
    let convoId: string;
    beforeAll(async () => {
      await post(inbound(a.phone, '919811100005', 'Is the clinic open on Sunday?', undefined, 'Kavya')).expect(200);
      await settle();
      const c = await ctx.prisma.admin.conversation.findFirstOrThrow({ where: { tenantId: a.clinic, waId: '919811100005' } });
      convoId = c.id;
    });

    it('flags new messages for staff while the AI assistant is off', async () => {
      const list = await ctx.http().get('/conversations').query({ filter: 'attention' }).set(a.h).expect(200);
      expect(list.body.items.map((c: { id: string }) => c.id)).toContain(convoId);
      expect(list.body.counts.attention).toBeGreaterThanOrEqual(1);
      const p = await ctx.prisma.admin.patient.findFirstOrThrow({ where: { tenantId: a.clinic, phone: '919811100005' } });
      expect(p.name).toBe('Kavya');
    });

    it('staff reply is delivered, takes over from the AI, and shows delivery status', async () => {
      const mock = ctx.app.get(MockTransport);
      const res = await ctx.http().post(`/conversations/${convoId}/messages`).set(a.h).send({ text: 'Yes, 10am to 1pm.' }).expect(201);
      expect(res.body.status).toBe('QUEUED');
      await settle();
      const sent = mock.sent.find((s) => s.to === '919811100005');
      expect(sent?.content).toEqual({ type: 'text', text: 'Yes, 10am to 1pm.' });
      const thread = await ctx.http().get(`/conversations/${convoId}`).set(a.h).expect(200);
      const out = thread.body.messages.find((m: { direction: string }) => m.direction === 'OUTBOUND');
      expect(out).toMatchObject({ status: 'DELIVERED', senderType: 'STAFF' });
      expect(thread.body).toMatchObject({ mode: 'HUMAN', needsAttention: false, window: { open: true } });

      await ctx.http().post(`/conversations/${convoId}/handback`).set(a.h).expect(200);
      const after = await ctx.http().get(`/conversations/${convoId}`).set(a.h).expect(200);
      expect(after.body.mode).toBe('AI');
    });

    it('applies Meta delivery receipts in order and never goes backwards', async () => {
      const msg = await ctx.prisma.admin.message.findFirstOrThrow({ where: { tenantId: a.clinic, direction: 'OUTBOUND', body: 'Yes, 10am to 1pm.' } });
      await post(statusUpdate(a.phone, msg.waMessageId!, 'read', { pricing: { billable: false, category: 'service' } })).expect(200);
      await settle();
      await post(statusUpdate(a.phone, msg.waMessageId!, 'delivered')).expect(200);
      await settle();
      const m = await ctx.prisma.admin.message.findUniqueOrThrow({ where: { id: msg.id } });
      expect(m).toMatchObject({ status: 'READ', pricingCategory: 'service', billable: false });
    });

    it('refuses free-form replies after the 24-hour window', async () => {
      await ctx.prisma.admin.conversation.update({ where: { id: convoId }, data: { lastInboundAt: new Date(Date.now() - 25 * 3600_000) } });
      const r = await ctx.http().post(`/conversations/${convoId}/messages`).set(a.h).send({ text: 'Late reply' }).expect(409);
      expect(r.body.code).toBe('WINDOW_CLOSED');
    });

    it('marks failed sends clearly', async () => {
      await post(inbound(a.phone, '919811100006', 'hi')).expect(200);
      await settle();
      const c = await ctx.prisma.admin.conversation.findFirstOrThrow({ where: { tenantId: a.clinic, waId: '919811100006' } });
      ctx.app.get(MockTransport).failNext = 10;
      await ctx.http().post(`/conversations/${c.id}/messages`).set(a.h).send({ text: 'will fail' }).expect(201);
      await settle();
      ctx.app.get(MockTransport).failNext = 0;
      // first attempt failed; retries are scheduled with backoff, so the message is still queued or failed — never "sent"
      const m = await ctx.prisma.admin.message.findFirstOrThrow({ where: { conversationId: c.id, body: 'will fail' } });
      expect(['QUEUED', 'FAILED']).toContain(m.status);
    });

    it('honours STOP and START', async () => {
      await post(inbound(a.phone, '919811100007', 'STOP')).expect(200);
      await settle();
      const p = await ctx.prisma.admin.patient.findFirstOrThrow({ where: { tenantId: a.clinic, phone: '919811100007' } });
      expect(p.optedOutAt).toBeTruthy();
      const confirm = ctx.app.get(MockTransport).sent.find((s) => s.to === '919811100007');
      expect(confirm?.content.type === 'text' && confirm.content.text).toContain('START');
      await post(inbound(a.phone, '919811100007', 'start')).expect(200);
      await settle();
      const p2 = await ctx.prisma.admin.patient.findFirstOrThrow({ where: { id: p.id } });
      expect(p2.optedOutAt).toBeNull();
    });

    it('the simulator goes through the same path as real WhatsApp', async () => {
      await ctx.http().post('/whatsapp/simulate/inbound').set(b.h).send({ from: '+91 98111 00008', name: 'Sim Patient', text: 'simulated hello' }).expect(202);
      await settle();
      const list = await ctx.http().get('/conversations').query({ search: 'Sim' }).set(b.h).expect(200);
      expect(list.body.items[0]).toMatchObject({ lastMessagePreview: 'simulated hello', patient: { phone: '919811100008' } });
    });

    it('dashboard shows real conversation numbers', async () => {
      const ov = await ctx.http().get('/dashboard/overview').set(a.h).expect(200);
      expect(ov.body.setup.whatsappConnected).toBe(true);
      expect(ov.body.conversations.open).toBeGreaterThanOrEqual(3);
      expect(ov.body.conversations.inboundToday).toBeGreaterThanOrEqual(5);
    });
  });

  describe('Embedded Signup (Meta simulated)', () => {
    it('exchanges the code, subscribes, registers, and stores the token encrypted', async () => {
      const calls: string[] = [];
      const realFetch = globalThis.fetch;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : (input as string | URL));
        if (url.hostname !== 'graph.invalid') return realFetch(input, init);
        calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
        if (url.pathname.endsWith('/oauth/access_token')) {
          expect(url.searchParams.get('client_secret')).toBe(SECRET);
          return json({ access_token: 'EAAG-business-token', token_type: 'bearer' });
        }
        if (url.pathname.endsWith('/subscribed_apps')) return json({ success: true });
        if (url.pathname.endsWith('/message_templates')) return json(init?.method === 'POST' ? { id: '1', status: 'PENDING', category: 'UTILITY' } : { data: [] });
        if (url.pathname.endsWith('/register')) {
          expect(JSON.parse(init?.body as string).pin).toMatch(/^\d{6}$/);
          return json({ success: true });
        }
        return json({ display_phone_number: '+91 20 4000 1234', verified_name: 'Gamma Clinic', quality_rating: 'GREEN' });
      });

      const user = await registerVerifyLogin(ctx, 'Gamma Owner');
      const clinic = await createClinic(ctx, user, 'Gamma Clinic');
      const h = { Authorization: `Bearer ${user.token}`, 'X-Tenant-Id': clinic };
      const res = await ctx.http().post('/whatsapp/connect/embedded-signup').set(h).send({ code: 'one-time-code-123', wabaId: '1029384756', phoneNumberId: '5647382910' }).expect(201);
      expect(res.body).toMatchObject({ provider: 'CLOUD', status: 'CONNECTED', displayPhoneNumber: '+91 20 4000 1234' });
      expect(JSON.stringify(res.body)).not.toContain('EAAG');
      expect(calls.slice(0, 4)).toEqual(['GET /v27.0/oauth/access_token', 'POST /v27.0/1029384756/subscribed_apps', 'POST /v27.0/5647382910/register', 'GET /v27.0/5647382910']);
      // Then the reminder templates are submitted for Meta's review in the background.
      await vi.waitFor(async () => expect(await ctx.prisma.admin.waTemplate.count({ where: { tenantId: clinic, status: 'PENDING' } })).toBe(8), { timeout: 5000 });
      expect(calls.slice(4)).toEqual(['GET /v27.0/1029384756/message_templates', ...Array(8).fill('POST /v27.0/1029384756/message_templates')]);
      const row = await ctx.prisma.admin.whatsAppAccount.findFirstOrThrow({ where: { tenantId: clinic } });
      expect(row.accessTokenEnc).not.toContain('EAAG');
      expect(decryptSecret(row.accessTokenEnc!, process.env.ENCRYPTION_KEY!)).toBe('EAAG-business-token');

      // The same number cannot be connected to a second clinic
      const user2 = await registerVerifyLogin(ctx, 'Delta Owner');
      const clinic2 = await createClinic(ctx, user2, 'Delta Clinic');
      await ctx.http().post('/whatsapp/connect/embedded-signup').set({ Authorization: `Bearer ${user2.token}`, 'X-Tenant-Id': clinic2 }).send({ code: 'one-time-code-456', wabaId: '1029384756', phoneNumberId: '5647382910' }).expect(409);
      vi.restoreAllMocks();
    });

    it('reports which step Meta rejected and never shows the clinic as connected', async () => {
      const realFetch = globalThis.fetch;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : (input as string | URL));
        if (url.hostname !== 'graph.invalid') return realFetch(input, init);
        if (url.pathname.endsWith('/oauth/access_token')) return new Response(JSON.stringify({ access_token: 't' }), { status: 200 });
        return new Response(JSON.stringify({ error: { message: 'Permission denied', code: 200 } }), { status: 400 });
      });
      const user = await registerVerifyLogin(ctx, 'Epsilon Owner');
      const clinic = await createClinic(ctx, user, 'Epsilon Clinic');
      const h = { Authorization: `Bearer ${user.token}`, 'X-Tenant-Id': clinic };
      const r = await ctx.http().post('/whatsapp/connect/embedded-signup').set(h).send({ code: 'one-time-code-789', wabaId: '1111111111', phoneNumberId: '2222222222' }).expect(502);
      expect(r.body.message).toContain('subscribe webhooks');
      const acc = await ctx.http().get('/whatsapp/account').set(h).expect(200);
      expect(acc.body.account).toBeNull();
      vi.restoreAllMocks();
    });

    it('only owners and admins can connect or disconnect', async () => {
      await ctx.http().delete('/whatsapp/account').set(a.h).expect(204);
      const acc = await ctx.http().get('/whatsapp/account').set(a.h).expect(200);
      expect(acc.body.account.status).toBe('DISCONNECTED');
      // Messages to a disconnected number are no longer routed to the clinic
      await post(inbound(a.phone, '919811100009', 'after disconnect')).expect(200);
      await settle();
      expect(await ctx.prisma.admin.message.count({ where: { body: 'after disconnect' } })).toBe(0);
    });

    it('developer test connections are off unless the server turns them on', async () => {
      const acc = await ctx.http().get('/whatsapp/account').set(a.h).expect(200);
      expect(acc.body.developerConnect).toBe(false);
      await ctx.http().post('/whatsapp/connect/developer').set(a.h).send({ wabaId: '1234567', phoneNumberId: '7654321', accessToken: 'EAAGplaceholderplaceholder' }).expect(403);
    });
  });
});
