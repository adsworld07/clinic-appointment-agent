/**
 * Phase 1 acceptance test: two independent clinics register and each sees only its own data.
 * Checks all three isolation layers: membership guard, scoped queries and database RLS.
 */
import { createClinic, createTestApp, registerVerifyLogin, sampleDoctor, type LoggedInUser, type TestCtx } from './helpers.js';

describe('Tenant isolation (two clinics)', () => {
  let ctx: TestCtx;
  let alice: LoggedInUser; // owner of Clinic A
  let bob: LoggedInUser; // owner of Clinic B
  let clinicA: string;
  let clinicB: string;
  let doctorA: string;
  let doctorB: string;

  const as = (u: LoggedInUser, tenantId: string) => ({ Authorization: `Bearer ${u.token}`, 'X-Tenant-Id': tenantId });

  beforeAll(async () => {
    ctx = await createTestApp();
    alice = await registerVerifyLogin(ctx, 'Alice Owner');
    bob = await registerVerifyLogin(ctx, 'Bob Owner');
    clinicA = await createClinic(ctx, alice, 'Sunrise Clinic');
    clinicB = await createClinic(ctx, bob, 'Lakeside Clinic');
    doctorA = (await ctx.http().post('/doctors').set(as(alice, clinicA)).send(sampleDoctor({ name: 'Dr. A' })).expect(201)).body.id;
    doctorB = (await ctx.http().post('/doctors').set(as(bob, clinicB)).send(sampleDoctor({ name: 'Dr. B' })).expect(201)).body.id;
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('each owner sees only their own clinic and doctors', async () => {
    const a = await ctx.http().get('/doctors').set(as(alice, clinicA)).expect(200);
    const b = await ctx.http().get('/doctors').set(as(bob, clinicB)).expect(200);
    expect(a.body.map((d: { name: string }) => d.name)).toEqual(['Dr. A']);
    expect(b.body.map((d: { name: string }) => d.name)).toEqual(['Dr. B']);

    const meA = await ctx.http().get('/auth/me').set('Authorization', `Bearer ${alice.token}`).expect(200);
    expect(meA.body.memberships).toHaveLength(1);
    expect(meA.body.memberships[0]).toMatchObject({ id: clinicA, role: 'OWNER', name: 'Sunrise Clinic' });
  });

  it("a user cannot act inside another clinic by sending its ID (looks like it doesn't exist)", async () => {
    await ctx.http().get('/tenants/current').set(as(alice, clinicB)).expect(404);
    await ctx.http().get('/doctors').set(as(alice, clinicB)).expect(404);
    await ctx.http().post('/doctors').set(as(alice, clinicB)).send(sampleDoctor()).expect(404);
  });

  it("a user cannot reach another clinic's doctor through their own clinic", async () => {
    await ctx.http().get(`/doctors/${doctorB}`).set(as(alice, clinicA)).expect(404);
    await ctx.http().patch(`/doctors/${doctorB}`).set(as(alice, clinicA)).send({ name: 'Hacked' }).expect(404);
    await ctx.http().delete(`/doctors/${doctorB}`).set(as(alice, clinicA)).expect(404);
    await ctx
      .http()
      .put(`/doctors/${doctorB}/availability`)
      .set(as(alice, clinicA))
      .send({ availability: [{ weekday: 1, startTime: '09:00', endTime: '12:00' }] })
      .expect(404);

    const stillB = await ctx.http().get(`/doctors/${doctorB}`).set(as(bob, clinicB)).expect(200);
    expect(stillB.body.name).toBe('Dr. B');
    expect(stillB.body.availability).toEqual([]);
  });

  it('requires the clinic header on clinic routes', async () => {
    await ctx.http().get('/doctors').set('Authorization', `Bearer ${alice.token}`).expect(400);
    await ctx.http().get('/doctors').set({ Authorization: `Bearer ${alice.token}`, 'X-Tenant-Id': 'not-a-uuid' }).expect(400);
  });

  it('dashboards report only their own clinic', async () => {
    const a = await ctx.http().get('/dashboard/overview').set(as(alice, clinicA)).expect(200);
    expect(a.body.clinic.name).toBe('Sunrise Clinic');
    expect(a.body.doctors.total).toBe(1);
    expect(a.body.appointments).toMatchObject({ today: 0, next7Days: 0, pendingApproval: 0 }); // real counts, none booked
  });

  describe('database Row Level Security (layer 3, independent of app code)', () => {
    it('with no clinic set, the app connection sees no rows at all', async () => {
      const rows = await ctx.prisma.app.doctor.findMany();
      expect(rows).toEqual([]);
      expect(await ctx.prisma.app.tenant.count()).toBe(0);
    });

    it('with clinic A set, even an unfiltered query returns only clinic A rows', async () => {
      const rows = await ctx.prisma.forTenant(clinicA).doctor.findMany(); // deliberately no where clause
      expect(rows.map((r) => r.id)).toEqual([doctorA]);
    });

    it("refuses to write a row into another clinic", async () => {
      await expect(
        ctx.prisma.forTenant(clinicA).doctor.create({
          data: { tenantId: clinicB, name: 'Injected', specialisations: ['x'], consultationFeeMinor: 0 },
        }),
      ).rejects.toThrow();
      await expect(
        ctx.prisma.forTenant(clinicA).doctor.update({ where: { id: doctorB }, data: { name: 'Hacked' } }),
      ).rejects.toThrow();
    });

    it('the app connection cannot read login tokens', async () => {
      await expect(ctx.prisma.app.refreshToken.findMany()).rejects.toThrow();
    });
  });
});
