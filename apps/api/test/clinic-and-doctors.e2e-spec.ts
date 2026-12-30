import { createClinic, createTestApp, registerVerifyLogin, sampleDoctor, type LoggedInUser, type TestCtx } from './helpers.js';

describe('Clinic onboarding and doctor management', () => {
  let ctx: TestCtx;
  let owner: LoggedInUser;
  let clinic: string;
  const h = () => ({ Authorization: `Bearer ${owner.token}`, 'X-Tenant-Id': clinic });

  beforeAll(async () => {
    ctx = await createTestApp();
    owner = await registerVerifyLogin(ctx, 'Dr. Meera Owner');
    clinic = await createClinic(ctx, owner, 'Green Valley Clinic');
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('creates the clinic in onboarding, with the creator as owner, and audits it', async () => {
    const t = await ctx.http().get('/tenants/current').set(h()).expect(200);
    expect(t.body).toMatchObject({ name: 'Green Valley Clinic', status: 'ONBOARDING', timezone: 'Asia/Kolkata', onboardingStep: 3 });
    const members = await ctx.http().get('/tenants/current/members').set(h()).expect(200);
    expect(members.body).toEqual([expect.objectContaining({ email: owner.email, role: 'OWNER' })]);
    const audit = await ctx.prisma.admin.auditLog.findFirst({ where: { tenantId: clinic, action: 'tenant.created' } });
    expect(audit?.actorUserId).toBe(owner.userId);
  });

  it('rejects an unknown time zone', async () => {
    await ctx.http().post('/tenants').set('Authorization', `Bearer ${owner.token}`).send({ name: 'X Clinic', timezone: 'Mars/Olympus' }).expect(400);
  });

  it('updates clinic details and moves onboarding forward only', async () => {
    await ctx.http().patch('/tenants/current').set(h()).send({ phone: '+91 98765 43210', addressLine: '12 MG Road' }).expect(200);
    await ctx.http().patch('/tenants/current/onboarding').set(h()).send({ step: 5 }).expect(200);
    const back = await ctx.http().patch('/tenants/current/onboarding').set(h()).send({ step: 3 }).expect(200);
    expect(back.body.onboardingStep).toBe(5);
  });

  it('saves operating hours with breaks and rejects overlaps', async () => {
    const hours = [
      { weekday: 1, startTime: '09:00', endTime: '13:00' },
      { weekday: 1, startTime: '16:00', endTime: '20:00' },
      { weekday: 2, startTime: '09:00', endTime: '13:00' },
    ];
    const res = await ctx.http().put('/tenants/current/hours').set(h()).send({ hours }).expect(200);
    expect(res.body).toHaveLength(3);
    await ctx
      .http()
      .put('/tenants/current/hours')
      .set(h())
      .send({ hours: [{ weekday: 1, startTime: '09:00', endTime: '13:00' }, { weekday: 1, startTime: '12:00', endTime: '14:00' }] })
      .expect(400);
    await ctx.http().put('/tenants/current/hours').set(h()).send({ hours: [{ weekday: 1, startTime: '13:00', endTime: '09:00' }] }).expect(400);
  });

  it('full doctor lifecycle: create, read, update, availability, time off, delete', async () => {
    const created = await ctx
      .http()
      .post('/doctors')
      .set(h())
      .send(sampleDoctor({ name: 'Dr. Sharma', consultationFee: 499.5, specialisations: ['General Physician', 'Diabetology'] }))
      .expect(201);
    const id = created.body.id;
    expect(created.body.consultationFeeMinor).toBe(49950); // stored in paise, no float drift

    await ctx.http().patch(`/doctors/${id}`).set(h()).send({ slotDurationMin: 20, isBookable: false }).expect(200);

    const avail = await ctx
      .http()
      .put(`/doctors/${id}/availability`)
      .set(h())
      .send({ availability: [{ weekday: 3, startTime: '10:00', endTime: '13:00' }, { weekday: 3, startTime: '17:00', endTime: '19:00' }] })
      .expect(200);
    expect(avail.body.availability).toHaveLength(2);
    expect(avail.body.slotDurationMin).toBe(20);

    const start = new Date(Date.now() + 7 * 86_400_000);
    const off = await ctx
      .http()
      .post(`/doctors/${id}/time-off`)
      .set(h())
      .send({ startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 86_400_000).toISOString(), reason: 'Conference' })
      .expect(201);
    const detail = await ctx.http().get(`/doctors/${id}`).set(h()).expect(200);
    expect(detail.body.timeOff).toHaveLength(1);
    await ctx.http().delete(`/doctors/${id}/time-off/${off.body.id}`).set(h()).expect(204);

    await ctx.http().delete(`/doctors/${id}`).set(h()).expect(204);
    await ctx.http().get(`/doctors/${id}`).set(h()).expect(404);
    const list = await ctx.http().get('/doctors').set(h()).expect(200);
    expect(list.body.find((d: { id: string }) => d.id === id)).toBeUndefined();
  });

  it('validates doctor input', async () => {
    await ctx.http().post('/doctors').set(h()).send(sampleDoctor({ specialisations: [] })).expect(400);
    await ctx.http().post('/doctors').set(h()).send(sampleDoctor({ consultationFee: -1 })).expect(400);
    await ctx.http().post('/doctors').set(h()).send(sampleDoctor({ slotDurationMin: 2 })).expect(400);
    await ctx.http().get('/doctors/not-a-uuid').set(h()).expect(400);
  });

  it('staff members cannot add or change doctors (role checks)', async () => {
    const staff = await registerVerifyLogin(ctx, 'Front Desk');
    await ctx.prisma.admin.tenantUser.create({ data: { tenantId: clinic, userId: staff.userId, role: 'STAFF' } });
    const sh = { Authorization: `Bearer ${staff.token}`, 'X-Tenant-Id': clinic };
    await ctx.http().get('/doctors').set(sh).expect(200);
    await ctx.http().post('/doctors').set(sh).send(sampleDoctor()).expect(403);
    await ctx.http().patch('/tenants/current').set(sh).send({ name: 'Renamed' }).expect(403);
  });
});
