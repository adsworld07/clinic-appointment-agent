import { vi } from 'vitest';
import { createClinic, createTestApp, nextWeekday, registerVerifyLogin, setupBookableClinic, type TestCtx } from './helpers.js';
import { QueueService } from '../src/common/queue/queue.service.js';
import { MockTransport, type OutgoingContent } from '../src/modules/whatsapp/transport.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { TemplatesService } from '../src/modules/whatsapp/templates.service.js';
import { encryptSecret } from '../src/common/crypto.js';
import { renderTemplate } from '../src/modules/whatsapp/templates.js';

const HOUR = 3600_000;
let seq = 0;
const testPhone = () => `91980001${String(1000 + ++seq).slice(-4)}`;

describe('Patient notifications and reminders', () => {
  let ctx: TestCtx;
  let h: Record<string, string>;
  let clinic: string;
  let doctorId: string;
  let days: string[];

  const settle = async () => {
    const q = ctx.app.get(QueueService);
    for (let i = 0; i < 3; i++) {
      await q.drain();
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const sentTo = (to: string): OutgoingContent[] => ctx.app.get(MockTransport).sent.filter((s) => s.to === to).map((s) => s.content);
  const notifications = async (apptId: string) => (await ctx.http().get(`/appointments/${apptId}`).set(h).expect(200)).body.notifications as { kind: string; status: string; detail: string | null }[];

  let slotCursor = 0;
  async function freeSlot(dayIdx = 0) {
    const r = await ctx.http().get('/appointments/slots').query({ doctorId, date: days[dayIdx] }).set(h).expect(200);
    return r.body[slotCursor++ % r.body.length].startsAt as string;
  }
  const book = async (phone: string, startsAt: string, name = 'Test Patient') =>
    (await ctx.http().post('/appointments').set(h).send({ doctorId, startsAt, patient: { phone, name } }).expect(201)).body as { id: string; startsAt: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    const owner = await registerVerifyLogin(ctx, 'Notify Owner');
    ({ clinic, h, doctorId } = await setupBookableClinic(ctx, owner, 'Lotus Clinic'));
    days = [await nextWeekday(2, 3), await nextWeekday(3, 3), await nextWeekday(4, 3)];
    await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
    await settle();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await ctx.app.close();
  });

  it('test numbers get all reminder templates approved', async () => {
    const r = await ctx.http().post('/whatsapp/templates/sync').set(h).expect(200);
    expect(r.body).toHaveLength(8);
    expect(r.body.every((t: { status: string }) => t.status === 'APPROVED')).toBe(true);
  });

  it('staff bookings send a confirmation template to patients who never wrote (24-hour window closed)', async () => {
    const p = testPhone();
    const a = await book(p, await freeSlot(), 'Ravi Kumar');
    await settle();
    const msgs = sentTo(p);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ type: 'template', name: 'appointment_confirmed', language: 'en' });
    const params = (msgs[0] as { bodyParams: string[] }).bodyParams;
    expect(params[0]).toBe('Ravi');
    expect(params[2]).toBe('Lotus Clinic');
    expect(await notifications(a.id)).toEqual([expect.objectContaining({ kind: 'CONFIRMED', status: 'SENT' })]);

    // Staff cancel → cancellation notice
    await ctx.http().post(`/appointments/${a.id}/cancel`).set(h).send({ reason: 'Doctor unavailable' }).expect(201);
    await settle();
    expect(sentTo(p).at(-1)).toMatchObject({ type: 'template', name: 'appointment_cancelled' });
  });

  it('uses a free text message while the patient’s 24-hour window is open', async () => {
    const p = testPhone();
    await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: p, name: 'Neha', text: 'thanks' }).expect(202);
    await settle();
    const before = sentTo(p).length;
    const a = await book(p, await freeSlot());
    await settle();
    const last = sentTo(p).at(-1)!;
    expect(sentTo(p).length).toBe(before + 1);
    expect(last.type).toBe('text');
    expect((last as { text: string }).text).toMatch(/^Hello .*, your appointment with Dr\. Test Physician at Lotus Clinic is confirmed for /);

    // Rescheduled by staff → notice about the new time
    const newTime = await freeSlot(1);
    await ctx.http().post(`/appointments/${a.id}/reschedule`).set(h).send({ startsAt: newTime }).expect(201);
    await settle();
    expect((sentTo(p).at(-1) as { text: string }).text).toContain('has been moved to');
  });

  it('respects opt-outs and the clinic’s settings', async () => {
    const p = testPhone();
    await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: p, text: 'STOP' }).expect(202);
    await settle();
    const before = sentTo(p).length;
    const a = await book(p, await freeSlot());
    await settle();
    expect(sentTo(p).length).toBe(before);
    expect(await notifications(a.id)).toEqual([expect.objectContaining({ kind: 'CONFIRMED', status: 'SKIPPED', detail: 'Patient opted out of WhatsApp messages' })]);

    const clinicNow = (await ctx.http().get('/tenants/current').set(h).expect(200)).body;
    await ctx
      .http()
      .put('/tenants/current/appointment-settings')
      .set(h)
      .send({ bookingMode: clinicNow.bookingMode, bookingHorizonDays: clinicNow.bookingHorizonDays, minNoticeMinutes: clinicNow.minNoticeMinutes, notifyOnChanges: false })
      .expect(200);
    const q = testPhone();
    const b = await book(q, await freeSlot());
    await settle();
    expect(sentTo(q)).toHaveLength(0);
    expect(await notifications(b.id)).toEqual([]);
    await ctx
      .http()
      .put('/tenants/current/appointment-settings')
      .set(h)
      .send({ bookingMode: clinicNow.bookingMode, bookingHorizonDays: clinicNow.bookingHorizonDays, minNoticeMinutes: clinicNow.minNoticeMinutes, notifyOnChanges: true })
      .expect(200);
  });

  it('sends the 24-hour and 2-hour reminders exactly once each', async () => {
    const svc = ctx.app.get(NotificationsService);
    const p = testPhone();
    const a = await book(p, await freeSlot(2), 'Imran Ali');
    await settle();
    const start = new Date(a.startsAt).getTime();

    expect(await svc.sweep(new Date(start - 25 * HOUR))).toBe(0); // not due yet
    const n24 = await svc.sweep(new Date(start - 23 * HOUR));
    expect(n24).toBeGreaterThanOrEqual(1);
    await settle();
    expect(sentTo(p).at(-1)).toMatchObject({ type: 'template', name: 'appointment_reminder' });
    expect((sentTo(p).at(-1) as { preview: string }).preview).toContain('this is a reminder of your appointment');

    await svc.sweep(new Date(start - 22 * HOUR)); // already sent: nothing new for this appointment
    await settle();
    const after24 = sentTo(p).length;

    await svc.sweep(new Date(start - 90 * 60_000));
    await settle();
    expect(sentTo(p).length).toBe(after24 + 1);
    await svc.sweep(new Date(start - 60 * 60_000));
    await settle();
    expect(sentTo(p).length).toBe(after24 + 1);

    const kinds = (await notifications(a.id)).map((n) => `${n.kind}:${n.status}`);
    expect(kinds).toEqual(['CONFIRMED:SENT', 'REMINDER_24H:SENT', 'REMINDER_2H:SENT']);
  });

  it('skips reminders for appointments that were moved after being queued', async () => {
    const svc = ctx.app.get(NotificationsService);
    const p = testPhone();
    const a = await book(p, await freeSlot(2));
    await settle();
    const res = await svc.deliver({ tenantId: clinic, appointmentId: a.id, kind: 'REMINDER_24H', startsAt: new Date(new Date(a.startsAt).getTime() + HOUR).toISOString() });
    expect(res).toBe('SKIPPED');
  });

  it('records Meta’s template review results from the webhook', async () => {
    await ctx.prisma.admin.whatsAppAccount.updateMany({ where: { tenantId: clinic }, data: { wabaId: 'WABA-TEST-1' } });
    await ctx.app.get(TemplatesService).applyStatusEvent('WABA-TEST-1', { event: 'REJECTED', message_template_id: 123, message_template_name: 'appointment_reminder', message_template_language: 'en', reason: 'INVALID_FORMAT' });
    const r = await ctx.http().get('/whatsapp/templates').set(h).expect(200);
    expect(r.body.find((t: { name: string }) => t.name === 'appointment_reminder')).toMatchObject({ status: 'REJECTED', reason: 'INVALID_FORMAT' });
    await ctx.app.get(TemplatesService).applyStatusEvent('WABA-TEST-1', { event: 'APPROVED', message_template_id: 123, message_template_name: 'appointment_reminder', message_template_language: 'en', reason: 'NONE' });
  });

  it('creates templates in a real WhatsApp Business Account with the documented request', async () => {
    const owner = await registerVerifyLogin(ctx, 'Cloud Owner');
    const tid = await createClinic(ctx, owner, 'Cloud Clinic');
    await ctx.prisma.admin.whatsAppAccount.create({
      data: { tenantId: tid, provider: 'CLOUD', status: 'CONNECTED', wabaId: 'WABA-9', phoneNumberId: 'PN-cloud-test-9', displayPhoneNumber: '+91 00000 00000', accessTokenEnc: encryptSecret('tok-123', process.env.ENCRYPTION_KEY!) },
    });
    const bodies: Record<string, unknown>[] = [];
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : (input as string | URL));
      if (url.hostname !== 'graph.invalid') return realFetch(input, init);
      expect((init?.headers as Record<string, string> | undefined)?.Authorization).toBe('Bearer tok-123');
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if ((init?.method ?? 'GET') === 'GET') return json({ data: [{ id: '77', name: 'appointment_confirmed', language: 'en', status: 'APPROVED' }] });
      bodies.push(JSON.parse(init?.body as string) as Record<string, unknown>);
      return json({ id: String(100 + bodies.length), status: 'PENDING', category: 'UTILITY' });
    });
    const list = await ctx.app.get(TemplatesService).sync(tid);
    vi.restoreAllMocks();

    expect(bodies).toHaveLength(7); // the approved one already existed
    expect(bodies[0]).toEqual({
      name: 'appointment_reminder',
      language: 'en',
      category: 'utility',
      parameter_format: 'positional',
      components: [{ type: 'body', text: expect.stringContaining('{{4}}'), example: { body_text: [expect.any(Array)] } }],
    });
    expect(list.find((t) => t.name === 'appointment_confirmed')?.status).toBe('APPROVED');
    expect(list.find((t) => t.name === 'appointment_reminder')?.status).toBe('PENDING');
  });

  it('fills template text with no adjacent variables', () => {
    expect(renderTemplate('appointment_reminder', ['A', 'Dr B', 'C Clinic', 'Mon'])).toBe(
      'Hello A, this is a reminder of your appointment with Dr B at C Clinic on Mon. Reply to this message if you need to reschedule or cancel.',
    );
  });
});

describe('Usage, analytics and admin costs', () => {
  let ctx: TestCtx;
  let h: Record<string, string>;
  let adminH: Record<string, string>;

  beforeAll(async () => {
    ctx = await createTestApp();
    const owner = await registerVerifyLogin(ctx, 'Usage Owner');
    ({ h } = await setupBookableClinic(ctx, owner, 'Usage Clinic'));
    await ctx.http().post('/whatsapp/connect/test-number').set(h).expect(201);
    const admin = await registerVerifyLogin(ctx, 'Platform Admin');
    await ctx.prisma.admin.user.update({ where: { id: admin.userId }, data: { platformRole: 'SUPER_ADMIN' } });
    adminH = { Authorization: `Bearer ${admin.token}` };
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('shows a clinic its usage without platform prices', async () => {
    await ctx.http().post('/whatsapp/simulate/inbound').set(h).send({ from: '919800099001', text: 'hello' }).expect(202);
    await ctx.app.get(QueueService).drain();
    const u = await ctx.http().get('/usage').set(h).expect(200);
    expect(u.body.messages.inbound).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(u.body)).not.toMatch(/cost|unitPrice/i);
    const a = await ctx.http().get('/analytics').query({ days: 7 }).set(h).expect(200);
    expect(a.body.series).toHaveLength(7);
    expect(a.body.busiestHours).toHaveLength(24);
    expect(a.body.totals.conversations).toBeGreaterThanOrEqual(1);
    await ctx.http().get('/analytics').query({ days: 12 }).set(h).expect(400);
  });

  it('lets only platform admins manage prices and see costs and queues', async () => {
    await ctx.http().get('/admin/rate-cards').set(h).expect(403);
    await ctx.http().put('/admin/rate-cards').set(adminH).send({ key: 'whatsapp:utility:IN', label: 'Utility India', unitPrice: 0.5, currency: 'INR' }).expect(200);
    await ctx.http().put('/admin/rate-cards').set(adminH).send({ key: 'bad key', label: 'x', unitPrice: 1 }).expect(400);
    await ctx.prisma.admin.message.updateMany({ where: { direction: 'OUTBOUND' }, data: { billable: true, pricingCategory: 'utility' } });
    const u = await ctx.http().get('/admin/usage').set(adminH).expect(200);
    expect(u.body.rows.length).toBeGreaterThanOrEqual(1);
    expect(u.body.rows[0].estimatedCost).toHaveProperty('currency');
    const q = await ctx.http().get('/admin/queues').set(adminH).expect(200);
    expect(q.body.stats).toHaveProperty('notifications');
    await ctx.http().delete('/admin/rate-cards/whatsapp:utility:IN').set(adminH).expect(204);
  });
});
