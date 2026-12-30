/** The demo clinic: refuses real databases, contains only fictional data, and works through the real API. */
import { assertDemoDatabase, fill } from '../src/demo/seed.js';
import { DEMO_OWNER } from '../src/demo/demo-data.js';
import { createTestApp, type TestCtx } from './helpers.js';

describe('Demo data', () => {
  let ctx: TestCtx;
  let h: Record<string, string>;
  let tenantId: string;
  const now = new Date();

  beforeAll(async () => {
    ctx = await createTestApp();
    await fill(ctx.prisma, now); // the wipe is separate and guarded; the test database was emptied by the global setup
    const login = await ctx.http().post('/auth/login').send({ email: DEMO_OWNER.email, password: DEMO_OWNER.password }).expect(200);
    const auth = { Authorization: `Bearer ${login.body.accessToken}` };
    tenantId = (await ctx.prisma.admin.tenant.findFirstOrThrow({ where: { members: { some: { user: { email: DEMO_OWNER.email } } } } })).id;
    h = { ...auth, 'x-tenant-id': tenantId };
  });
  afterAll(() => ctx.app.close());

  it('refuses to wipe any database that is not a demo database', () => {
    const url = (name: string) => `postgresql://u:p@localhost:5432/${name}`;
    for (const name of ['clinic_dev', 'clinic_test', 'clinic_demo_old', 'postgres']) expect(() => assertDemoDatabase(url(name))).toThrow(/Refusing/);
    expect(() => assertDemoDatabase(undefined)).toThrow(/Refusing/);
    expect(assertDemoDatabase(url('clinic_demo'))).toBe('clinic_demo');
  });

  it('gives a new visitor a clinic with work in it', async () => {
    const ov = await ctx.http().get('/dashboard/overview').set(h).expect(200);
    expect(ov.body.conversations.attention).toBe(2);
    expect(ov.body.appointments.next7Days).toBeGreaterThan(5);
    const chats = await ctx.http().get('/conversations').set(h).expect(200);
    expect(JSON.stringify(chats.body)).toContain('Vikram Rao');
  });

  it('uses only phone numbers reserved for fiction and .example addresses', async () => {
    const patients = await ctx.prisma.admin.patient.findMany({ where: { tenantId } });
    expect(patients.length).toBeGreaterThan(20);
    for (const p of patients) expect(p.phone).toMatch(/^120255501\d\d$/);
    const users = await ctx.prisma.admin.user.findMany({ where: { memberships: { some: { tenantId } } } });
    for (const u of users) expect(u.email).toMatch(/\.example$/);
  });

  it('has a believable timeline: booked before it starts, and nothing sent in the future', async () => {
    const appts = await ctx.prisma.admin.appointment.findMany({ where: { tenantId } });
    for (const a of appts) {
      expect(a.createdAt.getTime()).toBeLessThan(a.startsAt.getTime());
      expect(a.createdAt.getTime()).toBeLessThanOrEqual(now.getTime());
      if (a.status === 'COMPLETED') expect(a.startsAt.getTime()).toBeLessThanOrEqual(now.getTime());
    }
    expect(await ctx.prisma.admin.message.count({ where: { tenantId, createdAt: { gt: new Date() } } })).toBe(0);
  });
});
