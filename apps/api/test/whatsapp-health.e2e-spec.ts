/**
 * Connection health for real (Cloud API) numbers: Meta's account_update webhook, revoked or expired
 * access, temporary failures, reconnecting, and clean disconnection. Meta is simulated; all IDs are fictional.
 */
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { createClinic, createTestApp, registerVerifyLogin, type TestCtx } from './helpers.js';
import { signMetaBody, decryptSecret } from '../src/common/crypto.js';
import { QueueService } from '../src/common/queue/queue.service.js';

const SECRET = 'test-meta-app-secret';
type Reply = { status?: number; body: unknown };
/** The simulated Graph API: tests swap `graph` to make Meta answer differently. */
let graph: (method: string, path: string) => Reply | undefined = () => undefined;
const calls: string[] = [];

const defaultGraph = (method: string, path: string): Reply => {
  if (path.endsWith('/oauth/access_token')) return { body: { access_token: `EAAG-${randomUUID()}`, token_type: 'bearer' } };
  if (path.endsWith('/subscribed_apps')) return { body: { success: true } };
  if (path.endsWith('/register')) return { body: { success: true } };
  if (path.endsWith('/message_templates')) return { body: method === 'POST' ? { id: randomUUID(), status: 'PENDING', category: 'UTILITY' } : { data: [] } };
  if (path.endsWith('/messages')) return { body: { messages: [{ id: `wamid.OUT.${randomUUID()}` }] } };
  return { body: { display_phone_number: '+91 20 4000 0000', verified_name: 'Test Clinic', quality_rating: 'GREEN' } };
};
const metaError = (status: number, code: number, message: string, extra: Record<string, unknown> = {}): Reply => ({ status, body: { error: { message, code, type: 'OAuthException', ...extra } } });

let seq = 0;
const fictional = () => String(7_000_000_000 + ++seq * 7919 + Math.floor(Math.random() * 1000));

function inbound(phoneNumberId: string, from: string, text: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, contacts: [{ wa_id: from, profile: { name: 'Test Patient' } }], messages: [{ from, id: `wamid.IN.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }],
  };
}
/** Shape per Meta's account_update reference: partner events carry the account in waba_info.waba_id; entry.id can be another business ID. */
function accountUpdate(wabaId: string, event: string, extra: Record<string, unknown> = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: `BIZ${wabaId}`, time: Math.floor(Date.now() / 1000), changes: [{ field: 'account_update', value: { event, waba_info: { waba_id: wabaId, owner_business_id: '1111111111' }, ...extra } }] }],
  };
}

describe('WhatsApp connection health (Cloud API)', () => {
  let ctx: TestCtx;

  const post = (payload: unknown) => {
    const raw = JSON.stringify(payload);
    return ctx.http().post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', signMetaBody(raw, SECRET)).send(raw).expect(200);
  };
  const settle = async () => {
    const q = ctx.app.get(QueueService);
    for (let i = 0; i < 3; i++) {
      await q.drain();
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  const account = (tenantId: string) => ctx.prisma.admin.whatsAppAccount.findFirstOrThrow({ where: { tenantId } });
  const audits = (tenantId: string, action: string) => ctx.prisma.admin.auditLog.count({ where: { tenantId, action } });

  /** A clinic connected through (simulated) Embedded Signup. */
  async function cloudClinic(name: string, wabaId = fictional(), phoneNumberId = fictional()) {
    const user = await registerVerifyLogin(ctx, `${name} Owner`);
    const clinic = await createClinic(ctx, user, name);
    const h = { Authorization: `Bearer ${user.token}`, 'X-Tenant-Id': clinic };
    await ctx.http().post('/whatsapp/connect/embedded-signup').set(h).send({ code: `code-${randomUUID()}`, wabaId, phoneNumberId }).expect(201);
    await settle();
    return { clinic, h, wabaId, phoneNumberId };
  }
  /** A patient writes in, then staff reply (the reply is what reaches Meta's /messages). */
  async function staffReply(c: Awaited<ReturnType<typeof cloudClinic>>, text: string) {
    const from = `9198${String(10_000_000 + ++seq).slice(-8)}`;
    await post(inbound(c.phoneNumberId, from, `hello ${text}`));
    await settle();
    const convo = await ctx.prisma.admin.conversation.findFirstOrThrow({ where: { tenantId: c.clinic, waId: from } });
    const r = await ctx.http().post(`/conversations/${convo.id}/messages`).set(c.h).send({ text });
    await settle();
    return { res: r, convoId: convo.id, from };
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : (input as string | URL));
      if (url.hostname !== 'graph.invalid') return realFetch(input, init);
      const method = init?.method ?? 'GET';
      const path = url.pathname.replace(/^\/v[\d.]+\//, '/');
      calls.push(`${method} ${path}`);
      const r = graph(method, path) ?? defaultGraph(method, path);
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } });
    });
  });
  afterEach(() => {
    graph = () => undefined;
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await ctx.app.close();
  });

  describe('account_update webhook', () => {
    it('access removal: only the affected clinic is flagged to reconnect, its token is deleted, and it is audited once even if Meta delivers twice', async () => {
      const a = await cloudClinic('Removal Clinic');
      const other = await cloudClinic('Unaffected Clinic');
      const payload = accountUpdate(a.wabaId, 'PARTNER_REMOVED');
      await post(payload);
      await post(payload); // Meta retries / duplicates
      await settle();

      const acc = await account(a.clinic);
      expect(acc.status).toBe('NEEDS_RECONNECT');
      expect(acc.accessTokenEnc).toBeNull();
      expect(acc.lastError).toMatch(/removed ClinicDesk's access/);
      expect(await audits(a.clinic, 'whatsapp.access_removed')).toBe(1);
      expect((await account(other.clinic)).status).toBe('CONNECTED');
      const ev = await ctx.prisma.admin.webhookEvent.findFirstOrThrow({ where: { tenantId: a.clinic }, orderBy: { receivedAt: 'desc' } });
      expect(ev.processedAt).not.toBeNull();

      // The clinic and admin both see it.
      const view = await ctx.http().get('/whatsapp/account').set(a.h).expect(200);
      expect(view.body.account.status).toBe('NEEDS_RECONNECT');
    });

    it('app uninstalled is treated like access removal', async () => {
      const a = await cloudClinic('Uninstall Clinic');
      await post(accountUpdate(a.wabaId, 'PARTNER_APP_UNINSTALLED'));
      await settle();
      expect((await account(a.clinic)).status).toBe('NEEDS_RECONNECT');
    });

    it('account changes: a restriction is recorded as a warning (still connected), once; a deleted account is disconnected', async () => {
      const a = await cloudClinic('Restricted Clinic');
      const p = accountUpdate(a.wabaId, 'ACCOUNT_RESTRICTION', { restriction_info: [{ restriction_type: 'RESTRICTED_BIZ_INITIATED_MESSAGING' }] });
      await post(p);
      await post(p);
      await settle();
      const acc = await account(a.clinic);
      expect(acc.status).toBe('CONNECTED');
      expect(acc.lastError).toContain('RESTRICTED_BIZ_INITIATED_MESSAGING');
      expect(await audits(a.clinic, 'whatsapp.account_warning')).toBe(1);

      await post(accountUpdate(a.wabaId, 'ACCOUNT_DELETED'));
      await settle();
      const gone = await account(a.clinic);
      expect(gone.status).toBe('DISCONNECTED');
      expect(gone.accessTokenEnc).toBeNull();
      expect(await audits(a.clinic, 'whatsapp.account_removed_by_meta')).toBe(1);
    });

    it('ignores events that need no action and unknown accounts', async () => {
      const a = await cloudClinic('Calm Clinic');
      await post(accountUpdate(a.wabaId, 'VOLUME_BASED_PRICING_TIER_UPDATE'));
      await post(accountUpdate('9999999999', 'PARTNER_REMOVED'));
      await settle();
      const acc = await account(a.clinic);
      expect(acc.status).toBe('CONNECTED');
      expect(acc.lastError).toBeNull();
    });
  });

  describe('revoked or expired access', () => {
    it('invalid credentials: the send fails once without retrying, the clinic is flagged, and further sends are refused', async () => {
      const a = await cloudClinic('Revoked Clinic');
      graph = (m, p) => (p.endsWith('/messages') ? metaError(401, 190, 'Error validating access token: The session has been invalidated') : undefined);
      const before = calls.filter((c) => c.endsWith('/messages')).length;
      const { res, convoId } = await staffReply(a, 'are you open today?');
      expect(res.status).toBe(201);
      await vi.waitFor(async () => expect((await account(a.clinic)).status).toBe('NEEDS_RECONNECT'), { timeout: 5000 });
      expect(calls.filter((c) => c.endsWith('/messages')).length - before).toBe(1); // no retries of a dead token
      const msg = await ctx.prisma.admin.message.findFirstOrThrow({ where: { conversationId: convoId, direction: 'OUTBOUND' }, orderBy: { createdAt: 'desc' } });
      expect(msg.status).toBe('FAILED');
      expect(msg.errorCode).toBe('190');
      expect((await account(a.clinic)).accessTokenEnc).toBeNull();
      expect(await audits(a.clinic, 'whatsapp.needs_reconnect')).toBe(1);

      const again = await ctx.http().post(`/conversations/${convoId}/messages`).set(a.h).send({ text: 'second try' }).expect(409);
      expect(again.body.code).toBe('WHATSAPP_NOT_CONNECTED');
    });

    it('expired credentials (code 190, expired session) and removed permission (code 10) are both treated as needing reconnection', async () => {
      const expired = await cloudClinic('Expired Clinic');
      graph = (m, p) => (p.endsWith('/messages') ? metaError(401, 190, 'Error validating access token: Session has expired', { error_subcode: 463 }) : undefined);
      await staffReply(expired, 'hello');
      await vi.waitFor(async () => expect((await account(expired.clinic)).status).toBe('NEEDS_RECONNECT'), { timeout: 5000 });

      const noPermission = await cloudClinic('Permission Clinic');
      graph = (m, p) => (p.endsWith('/message_templates') ? metaError(403, 10, 'Permission is either not granted or has been removed') : undefined);
      await ctx.http().post('/whatsapp/templates/sync').set(noPermission.h).expect(200);
      expect((await account(noPermission.clinic)).status).toBe('NEEDS_RECONNECT');
    });

    it('temporary failures never flag the clinic: the message is retried and sent', async () => {
      const a = await cloudClinic('Flaky Clinic');
      let failed = 0;
      graph = (m, p) => (p.endsWith('/messages') && failed++ === 0 ? metaError(500, 2, 'Service temporarily unavailable', { is_transient: true }) : undefined);
      const { convoId } = await staffReply(a, 'see you at 5');
      await vi.waitFor(
        async () => {
          const msg = await ctx.prisma.admin.message.findFirstOrThrow({ where: { conversationId: convoId, direction: 'OUTBOUND' }, orderBy: { createdAt: 'desc' } });
          expect(msg.status).toBe('SENT');
        },
        { timeout: 10_000, interval: 250 },
      );
      expect(failed).toBeGreaterThanOrEqual(2);
      expect((await account(a.clinic)).status).toBe('CONNECTED');
      expect(await audits(a.clinic, 'whatsapp.needs_reconnect')).toBe(0);
    });

    it('rate limits are temporary too', async () => {
      const a = await cloudClinic('Busy Clinic');
      graph = (m, p) => (p.endsWith('/message_templates') ? metaError(429, 80007, 'Rate limit hit') : undefined);
      await ctx.http().post('/whatsapp/templates/sync').set(a.h).expect(200);
      expect((await account(a.clinic)).status).toBe('CONNECTED');
    });

    it('while reconnection is needed, patients’ messages still arrive for staff, and the assistant does not try to reply', async () => {
      const a = await cloudClinic('Waiting Clinic');
      await post(accountUpdate(a.wabaId, 'PARTNER_REMOVED'));
      await settle();
      const before = calls.filter((c) => c.endsWith('/messages')).length;
      const from = '919800012345';
      await post(inbound(a.phoneNumberId, from, 'is anyone there?'));
      await settle();
      const convo = await ctx.prisma.admin.conversation.findFirstOrThrow({ where: { tenantId: a.clinic, waId: from } });
      expect(convo.needsAttention).toBe(true);
      expect(convo.attentionReason).toMatch(/needs reconnecting/);
      expect(calls.filter((c) => c.endsWith('/messages')).length).toBe(before);
      expect(await ctx.prisma.admin.message.count({ where: { conversationId: convo.id, direction: 'OUTBOUND' } })).toBe(0);
    });

    it('successful reconnection: Embedded Signup again restores the clinic, with a new token', async () => {
      const a = await cloudClinic('Reconnect Clinic');
      await post(accountUpdate(a.wabaId, 'PARTNER_REMOVED'));
      await settle();
      expect((await account(a.clinic)).status).toBe('NEEDS_RECONNECT');

      // Another clinic cannot grab the number while it is waiting to be reconnected.
      const intruder = await registerVerifyLogin(ctx, 'Intruder Owner');
      const intruderClinic = await createClinic(ctx, intruder, 'Intruder Clinic');
      await ctx.http().post('/whatsapp/connect/embedded-signup').set({ Authorization: `Bearer ${intruder.token}`, 'X-Tenant-Id': intruderClinic }).send({ code: 'code-intruder-1', wabaId: a.wabaId, phoneNumberId: a.phoneNumberId }).expect(409);

      await ctx.http().post('/whatsapp/connect/embedded-signup').set(a.h).send({ code: `code-${randomUUID()}`, wabaId: a.wabaId, phoneNumberId: a.phoneNumberId }).expect(201);
      const acc = await account(a.clinic);
      expect(acc.status).toBe('CONNECTED');
      expect(acc.lastError).toBeNull();
      expect(decryptSecret(acc.accessTokenEnc!, process.env.ENCRYPTION_KEY!)).toMatch(/^EAAG-/);
      const { res } = await staffReply(a, 'we are back');
      expect(res.status).toBe(201);
      await vi.waitFor(async () => {
        const last = await ctx.prisma.admin.message.findFirstOrThrow({ where: { tenantId: a.clinic, direction: 'OUTBOUND' }, orderBy: { createdAt: 'desc' } });
        expect(last.status).toBe('SENT');
      });
    });
  });

  describe('clean disconnect', () => {
    it('unsubscribes our app from the account at Meta, deletes the token and stops routing messages', async () => {
      const a = await cloudClinic('Leaving Clinic');
      const before = calls.length;
      await ctx.http().delete('/whatsapp/account').set(a.h).expect(204);
      expect(calls.slice(before)).toEqual([`DELETE /${a.wabaId}/subscribed_apps`]);
      const acc = await account(a.clinic);
      expect(acc.status).toBe('DISCONNECTED');
      expect(acc.accessTokenEnc).toBeNull();
      expect(acc.registrationPinEnc).toBeNull();
      const log = await ctx.prisma.admin.auditLog.findFirstOrThrow({ where: { tenantId: a.clinic, action: 'whatsapp.disconnected' } });
      expect(log.metadata).toMatchObject({ metaUnsubscribe: 'done' });

      await post(inbound(a.phoneNumberId, '919800099999', 'after leaving'));
      await settle();
      expect(await ctx.prisma.admin.message.count({ where: { body: 'after leaving' } })).toBe(0);
      await ctx.http().delete('/whatsapp/account').set(a.h).expect(404); // nothing left to disconnect
    });

    it('never unsubscribes an account another clinic still uses, and never touches that clinic', async () => {
      const waba = fictional();
      const a = await cloudClinic('Branch One', waba);
      const b = await cloudClinic('Branch Two', waba);
      const before = calls.length;
      await ctx.http().delete('/whatsapp/account').set(a.h).expect(204);
      expect(calls.slice(before).filter((c) => c.startsWith('DELETE'))).toEqual([]);
      const log = await ctx.prisma.admin.auditLog.findFirstOrThrow({ where: { tenantId: a.clinic, action: 'whatsapp.disconnected' } });
      expect(log.metadata).toMatchObject({ metaUnsubscribe: 'skipped_shared_account' });
      expect((await account(b.clinic)).status).toBe('CONNECTED');
      expect((await account(b.clinic)).accessTokenEnc).not.toBeNull();
    });

    it('still disconnects locally when Meta refuses or is unreachable, and records why', async () => {
      const a = await cloudClinic('Stubborn Clinic');
      graph = (m) => (m === 'DELETE' ? { status: 500, body: { error: { message: 'An unexpected error has occurred', code: 2, is_transient: true } } } : undefined);
      await ctx.http().delete('/whatsapp/account').set(a.h).expect(204);
      expect((await account(a.clinic)).status).toBe('DISCONNECTED');
      const log = await ctx.prisma.admin.auditLog.findFirstOrThrow({ where: { tenantId: a.clinic, action: 'whatsapp.disconnected' } });
      expect(String((log.metadata as { metaUnsubscribe: string }).metaUnsubscribe)).toMatch(/^failed: error 2/);
    });

    it('a clinic waiting to reconnect can still disconnect (no token, so nothing is sent to Meta)', async () => {
      const a = await cloudClinic('Giving Up Clinic');
      await post(accountUpdate(a.wabaId, 'PARTNER_REMOVED'));
      await settle();
      const before = calls.length;
      await ctx.http().delete('/whatsapp/account').set(a.h).expect(204);
      expect(calls.slice(before)).toEqual([]);
      expect((await account(a.clinic)).status).toBe('DISCONNECTED');
    });
  });

  it('platform admin sees which clinics need to reconnect', async () => {
    const a = await cloudClinic('Admin View Clinic');
    await post(accountUpdate(a.wabaId, 'PARTNER_REMOVED'));
    await settle();
    const admin = await registerVerifyLogin(ctx, 'Platform Admin');
    await ctx.prisma.admin.user.update({ where: { id: admin.userId }, data: { platformRole: 'SUPER_ADMIN' } });
    const list = await ctx.http().get('/admin/tenants').set({ Authorization: `Bearer ${admin.token}` }).expect(200);
    const row = (list.body as { id: string; whatsapp: { status: string } | null }[]).find((t) => t.id === a.clinic);
    expect(row?.whatsapp).toEqual({ status: 'NEEDS_RECONNECT', provider: 'CLOUD' });
  });
});
