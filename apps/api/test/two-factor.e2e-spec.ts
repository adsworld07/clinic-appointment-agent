import { createTestApp, lastTokenFor, PASSWORD, registerVerifyLogin, type LoggedInUser, type TestCtx } from './helpers.js';
import { timeStep, totpCode } from '../src/modules/auth/totp.js';

describe('Two-step login (authenticator app)', () => {
  let ctx: TestCtx;
  let user: LoggedInUser;
  let secret: string;
  let recoveryCodes: string[];
  const auth = () => ({ Authorization: `Bearer ${user.token}` });
  const login = (body: Record<string, unknown>) => ctx.http().post('/auth/login').send({ email: user.email, password: PASSWORD, ...body });

  beforeAll(async () => {
    ctx = await createTestApp();
    user = await registerVerifyLogin(ctx, 'Two Step Owner');
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('is off by default; set-up gives a secret and QR link but changes nothing until confirmed', async () => {
    const me = await ctx.http().get('/auth/me').set(auth()).expect(200);
    expect(me.body.twoFactor).toEqual({ enabled: false, recoveryCodesLeft: 0 });

    const s = await ctx.http().post('/auth/2fa/setup').set(auth()).expect(200);
    secret = s.body.secret;
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(s.body.otpauthUrl).toContain(`secret=${secret}`);
    expect(s.body.otpauthUrl).toContain('issuer=ClinicDesk');
    await login({}).expect(200); // still a one-step login
  });

  it('refuses a wrong code, then turns on with the current code and returns 8 recovery codes once', async () => {
    await ctx.http().post('/auth/2fa/enable').set(auth()).send({ code: '123456' === totpCode(secret, timeStep()) ? '654321' : '123456' }).expect(400);
    const r = await ctx.http().post('/auth/2fa/enable').set(auth()).send({ code: totpCode(secret, timeStep()) }).expect(200);
    recoveryCodes = r.body.recoveryCodes;
    expect(recoveryCodes).toHaveLength(8);
    const me = await ctx.http().get('/auth/me').set(auth()).expect(200);
    expect(me.body.twoFactor).toEqual({ enabled: true, recoveryCodesLeft: 8 });
  });

  it('asks for the code after a correct password, but never reveals it for a wrong password', async () => {
    const r = await login({}).expect(401);
    expect(r.body.code).toBe('TWO_FACTOR_REQUIRED');
    const wrongPw = await ctx.http().post('/auth/login').send({ email: user.email, password: 'wrong-password-123' }).expect(401);
    expect(wrongPw.body.code).toBeUndefined();
  });

  it('logs in with the next code, and refuses the same code twice', async () => {
    const code = totpCode(secret, timeStep() + 1); // the enable step used "now"; next step is still within drift
    await login({ code }).expect(200);
    const again = await login({ code }).expect(401);
    expect(again.body.code).toBe('TWO_FACTOR_INVALID');
  });

  it('accepts each recovery code once, and counts down', async () => {
    await login({ code: recoveryCodes[0]!.toUpperCase() }).expect(200);
    await login({ code: recoveryCodes[0]! }).expect(401);
    const me = await ctx.http().get('/auth/me').set(auth()).expect(200);
    expect(me.body.twoFactor.recoveryCodesLeft).toBe(7);
  });

  it('a password reset does not skip the second step', async () => {
    await ctx.http().post('/auth/forgot-password').send({ email: user.email }).expect(200);
    await ctx.http().post('/auth/reset-password').send({ token: lastTokenFor(ctx, user.email), password: 'a-brand-new-password-1' }).expect(200);
    const r = await ctx.http().post('/auth/login').send({ email: user.email, password: 'a-brand-new-password-1' }).expect(401);
    expect(r.body.code).toBe('TWO_FACTOR_REQUIRED');
    // Put the original password back for the remaining tests.
    await ctx.http().post('/auth/forgot-password').send({ email: user.email }).expect(200);
    await ctx.http().post('/auth/reset-password').send({ token: lastTokenFor(ctx, user.email), password: PASSWORD }).expect(200);
    user.token = (await login({ code: recoveryCodes[2] }).expect(200)).body.accessToken; // reset signed out every session
  });

  it('turning off needs the password and a valid code', async () => {
    await ctx.http().post('/auth/2fa/disable').set(auth()).send({ password: 'wrong-password-123', code: recoveryCodes[1] }).expect(400);
    await ctx.http().post('/auth/2fa/disable').set(auth()).send({ password: PASSWORD, code: '000000' }).expect(400);
    await ctx.http().post('/auth/2fa/disable').set(auth()).send({ password: PASSWORD, code: recoveryCodes[1] }).expect(200);
    await login({}).expect(200);
  });

  it('locks the account after repeated wrong codes, like wrong passwords', async () => {
    const other = await registerVerifyLogin(ctx, 'Lockout Owner');
    const h = { Authorization: `Bearer ${other.token}` };
    const s = await ctx.http().post('/auth/2fa/setup').set(h).expect(200);
    await ctx.http().post('/auth/2fa/enable').set(h).send({ code: totpCode(s.body.secret, timeStep()) }).expect(200);
    const good = totpCode(s.body.secret, timeStep() + 1);
    const bad = good === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) await ctx.http().post('/auth/login').send({ email: other.email, password: PASSWORD, code: bad }).expect(401);
    await ctx.http().post('/auth/login').send({ email: other.email, password: PASSWORD, code: good }).expect(403);
  });

  it('the clinic database role cannot read password hashes or authenticator secrets', async () => {
    await expect(ctx.prisma.app.$queryRawUnsafe('SELECT password_hash FROM users LIMIT 1')).rejects.toThrow(/permission denied/);
    await expect(ctx.prisma.app.$queryRawUnsafe('SELECT totp_secret_enc FROM users LIMIT 1')).rejects.toThrow(/permission denied/);
    await expect(ctx.prisma.app.$queryRawUnsafe('SELECT recovery_codes FROM users LIMIT 1')).rejects.toThrow(/permission denied/);
    const rows = await ctx.prisma.app.$queryRawUnsafe<{ name: string }[]>('SELECT name FROM users LIMIT 1');
    expect(Array.isArray(rows)).toBe(true);
  });
});
