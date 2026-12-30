import { createTestApp, lastTokenFor, PASSWORD, refreshCookieFrom, registerVerifyLogin, uniqueEmail, type TestCtx } from './helpers.js';
import { hashToken } from '../src/common/crypto.js';

describe('Authentication', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('registers, blocks login until the email is verified, then logs in', async () => {
    const email = uniqueEmail();
    await ctx.http().post('/auth/register').send({ name: 'Asha Rao', email, password: PASSWORD }).expect(201);

    const blocked = await ctx.http().post('/auth/login').send({ email, password: PASSWORD }).expect(403);
    expect(blocked.body.code).toBe('EMAIL_NOT_VERIFIED');

    await ctx.http().post('/auth/verify-email').send({ token: lastTokenFor(ctx, email) }).expect(200);
    const res = await ctx.http().post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    expect(res.body.accessToken).toBeTypeOf('string');
    expect(res.body.user).toMatchObject({ email, name: 'Asha Rao', memberships: [] });

    // Refresh cookie is httpOnly, strict and scoped to /auth.
    const raw = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('rt='))!;
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    expect(raw).toMatch(/Path=\/auth/);

    const me = await ctx.http().get('/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`).expect(200);
    expect(me.body.email).toBe(email);
  });

  it('gives the same answer for new and already-registered emails (no account probing)', async () => {
    const email = uniqueEmail();
    const first = await ctx.http().post('/auth/register').send({ name: 'Anu', email, password: PASSWORD });
    const second = await ctx.http().post('/auth/register').send({ name: 'Ab', email, password: PASSWORD });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
  });

  it('rejects weak passwords and malformed emails', async () => {
    await ctx.http().post('/auth/register').send({ name: 'Bad', email: 'not-an-email', password: PASSWORD }).expect(400);
    await ctx.http().post('/auth/register').send({ name: 'Bad', email: uniqueEmail(), password: 'short' }).expect(400);
  });

  it('a verification link works only once', async () => {
    const email = uniqueEmail();
    await ctx.http().post('/auth/register').send({ name: 'Once', email, password: PASSWORD }).expect(201);
    const token = lastTokenFor(ctx, email);
    await ctx.http().post('/auth/verify-email').send({ token }).expect(200);
    await ctx.http().post('/auth/verify-email').send({ token }).expect(400);
  });

  it('wrong password and unknown email give the same error', async () => {
    const u = await registerVerifyLogin(ctx);
    const wrong = await ctx.http().post('/auth/login').send({ email: u.email, password: 'wrong-password-123' }).expect(401);
    const unknown = await ctx.http().post('/auth/login').send({ email: uniqueEmail(), password: 'wrong-password-123' }).expect(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('locks the account after 5 failed attempts', async () => {
    const u = await registerVerifyLogin(ctx);
    for (let i = 0; i < 5; i++) {
      await ctx.http().post('/auth/login').send({ email: u.email, password: 'wrong-password-123' }).expect(401);
    }
    await ctx.http().post('/auth/login').send({ email: u.email, password: PASSWORD }).expect(403);
  });

  it('rotates refresh tokens and requires the anti-CSRF header', async () => {
    const u = await registerVerifyLogin(ctx);
    await ctx.http().post('/auth/refresh').set('Cookie', u.cookie).expect(400); // no X-Requested-With

    const r1 = await ctx.http().post('/auth/refresh').set('Cookie', u.cookie).set('X-Requested-With', 'fetch').expect(200);
    expect(r1.body.accessToken).toBeTypeOf('string');
    const cookie2 = refreshCookieFrom(r1);
    expect(cookie2).not.toBe(u.cookie);
    await ctx.http().post('/auth/refresh').set('Cookie', cookie2).set('X-Requested-With', 'fetch').expect(200);
  });

  it('detects a stolen (reused) refresh token and logs out the whole session', async () => {
    const u = await registerVerifyLogin(ctx);
    const r1 = await ctx.http().post('/auth/refresh').set('Cookie', u.cookie).set('X-Requested-With', 'fetch').expect(200);
    const fresh = refreshCookieFrom(r1);

    // Pretend the original token was used long ago, then replay it (what an attacker would do).
    const original = u.cookie.slice('rt='.length);
    await ctx.prisma.admin.refreshToken.update({
      where: { tokenHash: hashToken(original) },
      data: { usedAt: new Date(Date.now() - 60_000) },
    });
    await ctx.http().post('/auth/refresh').set('Cookie', u.cookie).set('X-Requested-With', 'fetch').expect(401);
    // The legitimate newer token was revoked too.
    await ctx.http().post('/auth/refresh').set('Cookie', fresh).set('X-Requested-With', 'fetch').expect(401);
  });

  it('logout revokes the refresh token', async () => {
    const u = await registerVerifyLogin(ctx);
    await ctx.http().post('/auth/logout').set('Cookie', u.cookie).set('X-Requested-With', 'fetch').expect(200);
    await ctx.http().post('/auth/refresh').set('Cookie', u.cookie).set('X-Requested-With', 'fetch').expect(401);
  });

  it('password reset changes the password and logs out other sessions', async () => {
    const u = await registerVerifyLogin(ctx);
    await ctx.http().post('/auth/forgot-password').send({ email: u.email }).expect(200);
    const token = lastTokenFor(ctx, u.email);
    const newPassword = 'a-brand-new-password-42';
    await ctx.http().post('/auth/reset-password').send({ token, password: newPassword }).expect(200);

    await ctx.http().post('/auth/refresh').set('Cookie', u.cookie).set('X-Requested-With', 'fetch').expect(401);
    await ctx.http().post('/auth/login').send({ email: u.email, password: PASSWORD }).expect(401);
    await ctx.http().post('/auth/login').send({ email: u.email, password: newPassword }).expect(200);
    await ctx.http().post('/auth/reset-password').send({ token, password: 'another-password-99' }).expect(400);
  });

  it('forgot-password does not reveal whether an account exists', async () => {
    const res = await ctx.http().post('/auth/forgot-password').send({ email: uniqueEmail('nobody') }).expect(200);
    expect(res.body.message).toMatch(/If an account exists/);
  });

  it('rejects requests with missing, invalid or forged access tokens', async () => {
    await ctx.http().get('/auth/me').expect(401);
    await ctx.http().get('/auth/me').set('Authorization', 'Bearer not-a-jwt').expect(401);
    const forged =
      'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ sub: 'x', typ: 'access', iss: 'clinic-api' })).toString('base64url') + '.invalidsig';
    await ctx.http().get('/auth/me').set('Authorization', `Bearer ${forged}`).expect(401);
  });
});
