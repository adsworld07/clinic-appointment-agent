import { createClinic, createTestApp, registerVerifyLogin, type LoggedInUser, type TestCtx } from './helpers.js';

describe('Platform administration', () => {
  let ctx: TestCtx;
  let admin: LoggedInUser;
  let owner: LoggedInUser;
  let clinic: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await registerVerifyLogin(ctx, 'Platform Admin');
    await ctx.prisma.admin.user.update({ where: { id: admin.userId }, data: { platformRole: 'SUPER_ADMIN' } });
    owner = await registerVerifyLogin(ctx, 'Clinic Owner');
    clinic = await createClinic(ctx, owner, 'Riverside Clinic');
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('clinic users cannot open the admin area', async () => {
    await ctx.http().get('/admin/tenants').set('Authorization', `Bearer ${owner.token}`).expect(403);
  });

  it('the platform admin sees every clinic', async () => {
    const res = await ctx.http().get('/admin/tenants').set('Authorization', `Bearer ${admin.token}`).expect(200);
    const row = res.body.find((t: { id: string }) => t.id === clinic);
    expect(row).toMatchObject({ name: 'Riverside Clinic', owner: { email: owner.email }, doctorCount: 0 });
    const stats = await ctx.http().get('/admin/stats').set('Authorization', `Bearer ${admin.token}`).expect(200);
    expect(stats.body.tenants).toBeGreaterThanOrEqual(1);
  });

  it('suspending a clinic blocks its users; reactivating restores access; both are audited', async () => {
    const auth = { Authorization: `Bearer ${admin.token}` };
    const ownerH = { Authorization: `Bearer ${owner.token}`, 'X-Tenant-Id': clinic };
    await ctx.http().patch(`/admin/tenants/${clinic}/status`).set(auth).send({ status: 'SUSPENDED', reason: 'Test' }).expect(200);
    await ctx.http().get('/doctors').set(ownerH).expect(403);
    const lifted = await ctx.http().patch(`/admin/tenants/${clinic}/status`).set(auth).send({ status: 'ACTIVE' }).expect(200);
    expect(lifted.body.status).toBe('ONBOARDING'); // setup not finished, so it does not jump to live
    await ctx.http().get('/doctors').set(ownerH).expect(200);

    const actions = (await ctx.prisma.admin.auditLog.findMany({ where: { tenantId: clinic }, select: { action: true } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['admin.tenant_suspended', 'admin.tenant_activated']));
  });

  it('audit logs cannot be edited or deleted, even by the admin connection', async () => {
    await expect(ctx.prisma.admin.auditLog.deleteMany({ where: { tenantId: clinic } })).rejects.toThrow();
    await expect(ctx.prisma.admin.auditLog.updateMany({ where: { tenantId: clinic }, data: { action: 'x' } })).rejects.toThrow();
  });
});
