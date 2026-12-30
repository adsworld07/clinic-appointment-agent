import { createClinic, createTestApp, nextWeekday, registerVerifyLogin, sampleDoctor, setupBookableClinic, type TestCtx } from './helpers.js';
import { QueueService } from '../src/common/queue/queue.service.js';
import { PrivacyService } from '../src/modules/privacy/privacy.service.js';

describe('Plans and limits', () => {
  let ctx: TestCtx;
  let adminH: Record<string, string>;

  beforeAll(async () => {
    ctx = await createTestApp();
    const admin = await registerVerifyLogin(ctx, 'Plan Admin');
    await ctx.prisma.admin.user.update({ where: { id: admin.userId }, data: { platformRole: 'SUPER_ADMIN' } });
    adminH = { Authorization: `Bearer ${admin.token}` };
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('enforces doctor and team limits only for clinics on a plan', async () => {
    const owner = await registerVerifyLogin(ctx, 'Limited Owner');
    const clinic = await createClinic(ctx, owner, 'Small Clinic');
    const h = { Authorization: `Bearer ${owner.token}`, 'X-Tenant-Id': clinic };

    // No plan: no limits.
    await ctx.http().post('/doctors').set(h).send(sampleDoctor({ name: 'Dr. One' })).expect(201);
    await ctx.http().post('/doctors').set(h).send(sampleDoctor({ name: 'Dr. Two' })).expect(201);

    const code = `solo-${Date.now()}`;
    const plans = await ctx.http().post('/admin/plans').set(adminH).send({ code, name: 'Solo', priceMonthly: 999, maxDoctors: 2, maxTeamMembers: 1 }).expect(201);
    const plan = plans.body.find((p: { code: string }) => p.code === code);
    await ctx.http().post('/admin/plans').set(h).send({ code: 'x1', name: 'Hack', priceMonthly: 0 }).expect(403);
    await ctx.http().patch(`/admin/tenants/${clinic}/plan`).set(adminH).send({ planId: plan.id }).expect(200);

    const third = await ctx.http().post('/doctors').set(h).send(sampleDoctor({ name: 'Dr. Three' })).expect(403);
    expect(third.body.code).toBe('PLAN_LIMIT');
    const inv = await ctx.http().post('/team/invitations').set(h).send({ email: 'staff.limit@example.test', role: 'STAFF' }).expect(403);
    expect(inv.body.message).toMatch(/upgrade/);

    const billing = await ctx.http().get('/billing').set(h).expect(200);
    expect(billing.body).toMatchObject({ plan: { name: 'Solo', priceMonthly: 999, maxDoctors: 2 }, usage: { doctors: 2, teamMembers: 1 } });

    // Removing the plan lifts the limits.
    await ctx.http().patch(`/admin/tenants/${clinic}/plan`).set(adminH).send({ planId: null }).expect(200);
    await ctx.http().post('/doctors').set(h).send(sampleDoctor({ name: 'Dr. Three' })).expect(201);
  });

  it('pauses the assistant for new conversations once the monthly allowance is used', async () => {
    const owner = await registerVerifyLogin(ctx, 'Busy Owner');
    const { clinic, h } = await setupBookableClinic(ctx, owner, 'Busy Clinic');
    await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
    await ctx.http().post('/tenants/current/activate').set(h).expect(200);
    const code = `tiny-${Date.now()}`;
    const plans = await ctx.http().post('/admin/plans').set(adminH).send({ code, name: 'Tiny', priceMonthly: 1, maxConversationsPerMonth: 1 }).expect(201);
    await ctx.http().patch(`/admin/tenants/${clinic}/plan`).set(adminH).send({ planId: plans.body.find((p: { code: string }) => p.code === code).id }).expect(200);

    const q = ctx.app.get(QueueService);
    await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: '919800077001', text: 'Hi' }).expect(202);
    await q.drain();
    await new Promise((r) => setTimeout(r, 150));
    await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: '919800077002', text: 'Hi' }).expect(202);
    await q.drain();
    await new Promise((r) => setTimeout(r, 150));
    await q.drain();

    const list = await ctx.http().get('/conversations').set(h).expect(200);
    const first = list.body.items.find((c: { patient: { phone: string } }) => c.patient.phone === '919800077001');
    const second = list.body.items.find((c: { patient: { phone: string } }) => c.patient.phone === '919800077002');
    expect(first.needsAttention).toBe(false); // answered by the assistant
    expect(second.needsAttention).toBe(true);
    expect(second.attentionReason).toMatch(/limit/);
  });
});

describe('Patient data rights and retention', () => {
  let ctx: TestCtx;
  let h: Record<string, string>;
  let clinic: string;
  let doctorId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    const owner = await registerVerifyLogin(ctx, 'Privacy Owner');
    ({ clinic, h, doctorId } = await setupBookableClinic(ctx, owner, 'Privacy Clinic'));
    await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  async function patientWithHistory(phone: string) {
    await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: phone, name: 'Erin Erase', text: 'my private note 42' }).expect(202);
    await ctx.app.get(QueueService).drain();
    const day = await nextWeekday(2, 3);
    const slots = await ctx.http().get('/appointments/slots').query({ doctorId, date: day }).set(h).expect(200);
    const p = await ctx.http().get('/patients').query({ search: phone.slice(-6) }).set(h).expect(200);
    const patientId = p.body.items[0].id as string;
    const appt = await ctx.http().post('/appointments').set(h).send({ doctorId, startsAt: slots.body[0].startsAt, patientId, reason: 'Back pain' }).expect(201);
    await new Promise((r) => setTimeout(r, 100));
    await ctx.app.get(QueueService).drain(); // the confirmation message
    return { patientId, apptId: appt.body.id as string };
  }

  it('exports everything held about a patient', async () => {
    const { patientId } = await patientWithHistory('919800066001');
    const r = await ctx.http().get(`/patients/${patientId}/export`).set(h).expect(200);
    expect(r.headers['content-disposition']).toContain('attachment');
    const body = JSON.parse(r.text);
    expect(body.patient.phone).toBe('919800066001');
    expect(body.appointments).toHaveLength(1);
    expect(body.whatsappMessages.some((m: { body: string }) => m.body === 'my private note 42')).toBe(true);
  });

  it('erases a patient’s details and messages, and cancels upcoming visits', async () => {
    const { patientId, apptId } = await patientWithHistory('919800066002');
    await ctx.http().post(`/patients/${patientId}/erase`).set(h).send({ confirm: 'yes' }).expect(400);
    await ctx.http().post(`/patients/${patientId}/erase`).set(h).send({ confirm: 'ERASE' }).expect(204);

    const p = await ctx.prisma.admin.patient.findUniqueOrThrow({ where: { id: patientId } });
    expect(p).toMatchObject({ name: null, phone: `erased-${patientId}` });
    expect(p.deletedAt).not.toBeNull();
    const msgs = await ctx.prisma.admin.message.findMany({ where: { conversation: { patientId } } });
    expect(msgs.length).toBeGreaterThan(0);
    expect(msgs.every((m) => m.body === null)).toBe(true);
    const a = await ctx.prisma.admin.appointment.findUniqueOrThrow({ where: { id: apptId } });
    expect(a).toMatchObject({ status: 'CANCELLED', reason: null });
    expect(await ctx.prisma.admin.webhookEvent.count({ where: { tenantId: clinic, payload: { string_contains: '919800066002' } } })).toBe(0);

    // The same number writing again starts a fresh patient record.
    await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: '919800066002', text: 'hello again' }).expect(202);
    await ctx.app.get(QueueService).drain();
    const again = await ctx.http().get('/patients').query({ search: '066002' }).set(h).expect(200);
    expect(again.body.items).toHaveLength(1);
    expect(again.body.items[0].id).not.toBe(patientId);
  });

  it('lets only the owner export the whole clinic', async () => {
    const r = await ctx.http().get('/tenants/current/export').set(h).expect(200);
    const body = JSON.parse(r.text);
    expect(body.clinic.id).toBe(clinic);
    expect(body.doctors.length).toBeGreaterThan(0);
    expect(r.text).not.toContain('access_token_enc');
    expect(r.text).not.toMatch(/accessTokenEnc|passwordHash/);
  });

  it('clears message text past the retention period', async () => {
    await ctx.http().put('/tenants/current/retention').set(h).send({ messageRetentionDays: 7 }).expect(400);
    await ctx.http().put('/tenants/current/retention').set(h).send({ messageRetentionDays: 30 }).expect(200);
    const cleared = await ctx.app.get(PrivacyService).purgeOldMessages(new Date(Date.now() + 31 * 86400_000));
    expect(cleared).toBeGreaterThan(0);
    expect(await ctx.prisma.admin.message.count({ where: { tenantId: clinic, body: { not: null } } })).toBe(0);
    await ctx.http().put('/tenants/current/retention').set(h).send({ messageRetentionDays: null }).expect(200);
  });
});
