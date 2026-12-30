import { zonedToUtc } from '@clinic/shared';
import { createClinic, createTestApp, nextWeekday, registerVerifyLogin, sampleDoctor, setupBookableClinic, type LoggedInUser, type TestCtx } from './helpers.js';
import { AppointmentsService } from '../src/modules/appointments/appointments.service.js';

const TZ = 'Asia/Kolkata';

describe('Appointments', () => {
  let ctx: TestCtx;
  let owner: LoggedInUser;
  let clinic: string;
  let doctorId: string;
  let h: Record<string, string>;
  let monday: string;
  const at = (hhmm: string, date = monday) => zonedToUtc(date, hhmm, TZ).toISOString();

  beforeAll(async () => {
    ctx = await createTestApp();
    owner = await registerVerifyLogin(ctx, 'Dr. Owner');
    ({ clinic, doctorId, h } = await setupBookableClinic(ctx, owner, 'Sunrise Clinic'));
    monday = await nextWeekday(1);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('lists free slots from the doctor’s hours in the clinic’s time zone', async () => {
    const res = await ctx.http().get('/appointments/slots').query({ doctorId, date: monday }).set(h).expect(200);
    expect(res.body).toHaveLength(16);
    expect(res.body[0].startsAt).toBe(new Date(at('09:00')).toISOString());
    expect(res.body[15].startsAt).toBe(new Date(at('12:45')).toISOString());
    const sunday = await nextWeekday(0);
    const none = await ctx.http().get('/appointments/slots').query({ doctorId, date: sunday }).set(h).expect(200);
    expect(none.body).toEqual([]);
  });

  it('books a new patient by phone, confirmed immediately for staff', async () => {
    const res = await ctx
      .http()
      .post('/appointments')
      .set(h)
      .send({ doctorId, startsAt: at('09:00'), patient: { phone: '98765 43210', name: 'Asha Test' }, reason: 'Fever' })
      .expect(201);
    expect(res.body).toMatchObject({ status: 'CONFIRMED', source: 'STAFF', patient: { name: 'Asha Test', phone: '919876543210' }, doctor: { id: doctorId } });
    const slots = await ctx.http().get('/appointments/slots').query({ doctorId, date: monday }).set(h).expect(200);
    expect(slots.body).toHaveLength(15);
    const detail = await ctx.http().get(`/appointments/${res.body.id}`).set(h).expect(200);
    expect(detail.body.events).toEqual([expect.objectContaining({ type: 'booked', toStatus: 'CONFIRMED', actorType: 'STAFF' })]);
  });

  it('refuses a second booking for the same time', async () => {
    const res = await ctx
      .http()
      .post('/appointments')
      .set(h)
      .send({ doctorId, startsAt: at('09:00'), patient: { phone: '+91 91234 56789', name: 'Ravi Test' } })
      .expect(409);
    expect(res.body.code).toBe('SLOT_TAKEN');
  });

  it('never double-books, even with 20 simultaneous requests for one slot', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        ctx
          .http()
          .post('/appointments')
          .set(h)
          .send({ doctorId, startsAt: at('10:00'), patient: { phone: `+9190000000${String(i).padStart(2, '0')}`, name: `Patient ${i}` } }),
      ),
    );
    const codes = attempts.map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(19);
    const rows = await ctx.prisma.admin.appointment.count({ where: { tenantId: clinic, startsAt: new Date(at('10:00')), status: 'CONFIRMED' } });
    expect(rows).toBe(1);
  });

  it('rejects times that are not real slots', async () => {
    const res = await ctx.http().post('/appointments').set(h).send({ doctorId, startsAt: at('09:07'), patient: { phone: '+919811111111', name: 'X' } }).expect(422);
    expect(res.body.code).toBe('SLOT_UNAVAILABLE');
    await ctx.http().post('/appointments').set(h).send({ doctorId, startsAt: at('14:00'), patient: { phone: '+919811111111', name: 'X' } }).expect(422);
    await ctx.http().post('/appointments').set(h).send({ doctorId, startsAt: at('09:30'), patient: { phone: 'not a phone', name: 'X' } }).expect(400);
  });

  it('reschedules: keeps the old record, links the new one, frees the old time', async () => {
    const first = await ctx.http().post('/appointments').set(h).send({ doctorId, startsAt: at('11:00'), patient: { phone: '+919822222222', name: 'Mover' } }).expect(201);
    const moved = await ctx.http().post(`/appointments/${first.body.id}/reschedule`).set(h).send({ startsAt: at('11:15') }).expect(201);
    expect(moved.body).toMatchObject({ status: 'CONFIRMED', rescheduledFromId: first.body.id, patient: { id: first.body.patient.id } });
    const old = await ctx.http().get(`/appointments/${first.body.id}`).set(h).expect(200);
    expect(old.body.status).toBe('RESCHEDULED');
    expect(old.body.rescheduledTo.id).toBe(moved.body.id);
    // The old time is free again
    await ctx.http().post('/appointments').set(h).send({ doctorId, startsAt: at('11:00'), patient: { phone: '+919833333333', name: 'Taker' } }).expect(201);
    // A taken target leaves the original untouched
    const blocked = await ctx.http().post(`/appointments/${moved.body.id}/reschedule`).set(h).send({ startsAt: at('09:00') }).expect(409);
    expect(blocked.body.code).toBe('SLOT_TAKEN');
    const still = await ctx.http().get(`/appointments/${moved.body.id}`).set(h).expect(200);
    expect(still.body.status).toBe('CONFIRMED');
  });

  it('cancels once, and the slot opens again', async () => {
    const a = await ctx.http().post('/appointments').set(h).send({ doctorId, startsAt: at('12:00'), patient: { phone: '+919844444444', name: 'Canceller' } }).expect(201);
    const c = await ctx.http().post(`/appointments/${a.body.id}/cancel`).set(h).send({ reason: 'Feeling better' }).expect(201);
    expect(c.body).toMatchObject({ status: 'CANCELLED', cancelledReason: 'Feeling better' });
    await ctx.http().post(`/appointments/${a.body.id}/cancel`).set(h).send({}).expect(409);
    await ctx.http().post('/appointments').set(h).send({ doctorId, startsAt: at('12:00'), patient: { phone: '+919855555555', name: 'Next' } }).expect(201);
  });

  it('respects holidays and doctor time off', async () => {
    const tuesday = await nextWeekday(2);
    await ctx.http().post('/tenants/current/holidays').set(h).send({ date: tuesday, name: 'Festival' }).expect(201);
    const s = await ctx.http().get('/appointments/slots').query({ doctorId, date: tuesday }).set(h).expect(200);
    expect(s.body).toEqual([]);
    const wednesday = await nextWeekday(3);
    await ctx.http().post(`/doctors/${doctorId}/time-off`).set(h).send({ startsAt: at('09:00', wednesday), endsAt: at('11:00', wednesday), reason: 'Conference' }).expect(201);
    const w = await ctx.http().get('/appointments/slots').query({ doctorId, date: wednesday }).set(h).expect(200);
    expect(w.body).toHaveLength(8);
  });

  it('applies the clinic’s booking mode and notice rules to WhatsApp bookings', async () => {
    const svc = ctx.app.get(AppointmentsService);
    await ctx.http().put('/tenants/current/appointment-settings').set(h).send({ bookingMode: 'STAFF_APPROVAL', bookingHorizonDays: 30, minNoticeMinutes: 60 }).expect(200);
    const thursday = await nextWeekday(4);
    const pending = await svc.book(clinic, { doctorId, startsAt: new Date(at('09:00', thursday)), patient: { phone: '919866666666', name: 'WA Patient' }, source: 'WHATSAPP_AI' }, { type: 'AI' });
    expect(pending.status).toBe('PENDING');
    const ov = await ctx.http().get('/dashboard/overview').set(h).expect(200);
    expect(ov.body.appointments.pendingApproval).toBeGreaterThanOrEqual(1);
    const ok = await ctx.http().post(`/appointments/${pending.id}/status`).set(h).send({ status: 'CONFIRMED' }).expect(201);
    expect(ok.body.status).toBe('CONFIRMED');
    await ctx.http().post(`/appointments/${pending.id}/status`).set(h).send({ status: 'COMPLETED' }).expect(400); // not started yet

    await ctx.http().put('/tenants/current/appointment-settings').set(h).send({ bookingMode: 'AUTO_CONFIRM', bookingHorizonDays: 1, minNoticeMinutes: 60 }).expect(200);
    await expect(
      svc.book(clinic, { doctorId, startsAt: new Date(at('09:15', thursday)), patient: { phone: '919866666666', name: 'WA Patient' }, source: 'WHATSAPP_AI' }, { type: 'AI' }),
    ).rejects.toMatchObject({ status: 422 });
    await ctx.http().put('/tenants/current/appointment-settings').set(h).send({ bookingMode: 'AUTO_CONFIRM', bookingHorizonDays: 30, minNoticeMinutes: 60 }).expect(200);
    const auto = await svc.book(clinic, { doctorId, startsAt: new Date(at('09:15', thursday)), patient: { phone: '919866666666', name: 'WA Patient' }, source: 'WHATSAPP_AI' }, { type: 'AI' });
    expect(auto.status).toBe('CONFIRMED');
  });

  it('shows real numbers on the dashboard', async () => {
    const ov = await ctx.http().get('/dashboard/overview').set(h).expect(200);
    expect(ov.body.appointments.next7Days).toBeGreaterThanOrEqual(1);
    expect(ov.body.appointments.series).toHaveLength(30);
    const booked = ov.body.appointments.series.reduce((n: number, d: { booked: number }) => n + d.booked, 0);
    expect(booked).toBeGreaterThan(0);
  });

  it('lists appointments by date range and doctor', async () => {
    const res = await ctx.http().get('/appointments').query({ from: at('00:00'), to: at('23:59'), doctorId }).set(h).expect(200);
    expect(res.body.length).toBeGreaterThanOrEqual(4);
    expect(res.body.every((a: { doctor: { id: string } }) => a.doctor.id === doctorId)).toBe(true);
  });

  describe('patients', () => {
    it('finds patients by name or phone and shows their history', async () => {
      const byName = await ctx.http().get('/patients').query({ search: 'asha' }).set(h).expect(200);
      expect(byName.body.items).toEqual([expect.objectContaining({ name: 'Asha Test', phone: '919876543210', appointmentCount: 1 })]);
      const byPhone = await ctx.http().get('/patients').query({ search: '43210' }).set(h).expect(200);
      expect(byPhone.body.total).toBe(1);
      const p = await ctx.http().get(`/patients/${byName.body.items[0].id}`).set(h).expect(200);
      expect(p.body.appointments).toHaveLength(1);
    });

    it('creates and updates a patient, with duplicate phone detection', async () => {
      const p = await ctx.http().post('/patients').set(h).send({ phone: '+91 99999 00001', name: 'New Person', dateOfBirth: '1990-05-01' }).expect(201);
      expect(p.body.phone).toBe('919999900001');
      const dup = await ctx.http().post('/patients').set(h).send({ phone: '9999900001', name: 'Again' }).expect(409);
      expect(dup.body.code).toBe('PATIENT_EXISTS');
      const u = await ctx.http().patch(`/patients/${p.body.id}`).set(h).send({ notes: 'Prefers mornings' }).expect(200);
      expect(u.body.notes).toBe('Prefers mornings');
    });

    it('does not delete a patient who still has upcoming visits', async () => {
      const list = await ctx.http().get('/patients').query({ search: 'asha' }).set(h).expect(200);
      await ctx.http().delete(`/patients/${list.body.items[0].id}`).set(h).expect(409);
    });
  });

  describe('isolation between clinics', () => {
    let otherH: Record<string, string>;
    let apptId: string;

    beforeAll(async () => {
      const other = await registerVerifyLogin(ctx, 'Other Owner');
      const otherClinic = await createClinic(ctx, other, 'Other Clinic');
      otherH = { Authorization: `Bearer ${other.token}`, 'X-Tenant-Id': otherClinic };
      await ctx.http().post('/doctors').set(otherH).send(sampleDoctor()).expect(201);
      const list = await ctx.http().get('/appointments').set(h).expect(200);
      apptId = list.body.find((a: { status: string }) => a.status === 'CONFIRMED').id;
    });

    it('another clinic cannot see, change or book into this clinic', async () => {
      await ctx.http().get(`/appointments/${apptId}`).set(otherH).expect(404);
      await ctx.http().post(`/appointments/${apptId}/cancel`).set(otherH).send({}).expect(404);
      const theirs = await ctx.http().get('/appointments').set(otherH).expect(200);
      expect(theirs.body).toEqual([]);
      const pts = await ctx.http().get('/patients').set(otherH).expect(200);
      expect(pts.body.total).toBe(0);
      await ctx.http().get('/appointments/slots').query({ doctorId, date: monday }).set(otherH).expect(404);
      await ctx.http().post('/appointments').set(otherH).send({ doctorId, startsAt: at('12:30'), patient: { phone: '+919877777777', name: 'Intruder' } }).expect(404);
    });

    it('the database itself hides other clinics’ rows (RLS)', async () => {
      const otherId = otherH['X-Tenant-Id']!;
      const seen = await ctx.prisma.forTenant(otherId).appointment.findMany({ where: {} });
      expect(seen).toEqual([]);
      const pats = await ctx.prisma.forTenant(otherId).patient.findMany({ where: {} });
      expect(pats).toEqual([]);
    });
  });
});
