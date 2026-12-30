import { createClinic, createTestApp, lastTokenFor, registerVerifyLogin, uniqueEmail, type LoggedInUser, type TestCtx } from './helpers.js';

describe('Team invitations and roles', () => {
  let ctx: TestCtx;
  let owner: LoggedInUser;
  let clinic: string;
  const as = (u: LoggedInUser) => ({ Authorization: `Bearer ${u.token}`, 'X-Tenant-Id': clinic });

  beforeAll(async () => {
    ctx = await createTestApp();
    owner = await registerVerifyLogin(ctx, 'Owner');
    clinic = await createClinic(ctx, owner, 'Team Clinic');
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  async function inviteAndJoin(role: 'ADMIN' | 'DOCTOR' | 'STAFF', by = owner) {
    const email = uniqueEmail(role.toLowerCase());
    await ctx.http().post('/team/invitations').set(as(by)).send({ email, role }).expect(201);
    const token = lastTokenFor(ctx, email);
    const user = await registerVerifyLogin(ctx, `New ${role}`, email);
    const res = await ctx.http().post('/invitations/accept').set('Authorization', `Bearer ${user.token}`).send({ token }).expect(200);
    expect(res.body.tenantId).toBe(clinic);
    return user;
  }

  it('invites by email; the link shows what it is for and joins the right clinic', async () => {
    const email = uniqueEmail('staff');
    await ctx.http().post('/team/invitations').set(as(owner)).send({ email, role: 'STAFF' }).expect(201);
    const mail = ctx.email.sent.find((m) => m.to === email)!;
    expect(mail.subject).toContain('Team Clinic');
    const token = lastTokenFor(ctx, email);

    const preview = await ctx.http().get('/invitations/preview').query({ token }).expect(200);
    expect(preview.body).toMatchObject({ clinicName: 'Team Clinic', email, role: 'STAFF' });

    const list = await ctx.http().get('/team/invitations').set(as(owner)).expect(200);
    expect(list.body).toEqual([expect.objectContaining({ email, role: 'STAFF' })]);
    expect(JSON.stringify(list.body)).not.toContain('token');

    // Someone else signed in cannot use it
    const stranger = await registerVerifyLogin(ctx, 'Stranger');
    const wrong = await ctx.http().post('/invitations/accept').set('Authorization', `Bearer ${stranger.token}`).send({ token }).expect(403);
    expect(wrong.body.code).toBe('INVITE_EMAIL_MISMATCH');

    const staff = await registerVerifyLogin(ctx, 'Staff Member', email);
    await ctx.http().post('/invitations/accept').set('Authorization', `Bearer ${staff.token}`).send({ token }).expect(200);
    await ctx.http().get('/tenants/current').set(as(staff)).expect(200);
    // Single use
    await ctx.http().post('/invitations/accept').set('Authorization', `Bearer ${staff.token}`).send({ token }).expect(400);
    await ctx.http().get('/invitations/preview').query({ token }).expect(400);
  });

  it('enforces who may invite whom', async () => {
    const staff = await inviteAndJoin('STAFF');
    await ctx.http().post('/team/invitations').set(as(staff)).send({ email: uniqueEmail(), role: 'STAFF' }).expect(403);
    const admin = await inviteAndJoin('ADMIN');
    await ctx.http().post('/team/invitations').set(as(admin)).send({ email: uniqueEmail(), role: 'ADMIN' }).expect(403);
    await ctx.http().post('/team/invitations').set(as(admin)).send({ email: uniqueEmail(), role: 'DOCTOR' }).expect(201);
    await ctx.http().post('/team/invitations').set(as(owner)).send({ email: uniqueEmail(), role: 'OWNER' }).expect(400);
    await ctx.http().post('/team/invitations').set(as(owner)).send({ email: admin.email, role: 'STAFF' }).expect(409);
  });

  it('revoked invitations stop working', async () => {
    const email = uniqueEmail('revoked');
    await ctx.http().post('/team/invitations').set(as(owner)).send({ email, role: 'DOCTOR' }).expect(201);
    const token = lastTokenFor(ctx, email);
    const list = await ctx.http().get('/team/invitations').set(as(owner)).expect(200);
    const inv = list.body.find((i: { email: string }) => i.email === email);
    await ctx.http().delete(`/team/invitations/${inv.id}`).set(as(owner)).expect(204);
    await ctx.http().get('/invitations/preview').query({ token }).expect(400);
  });

  it('changes roles and removes members; removed members lose access at once', async () => {
    const doc = await inviteAndJoin('DOCTOR');
    const members = await ctx.http().get('/team/members').set(as(owner)).expect(200);
    const m = members.body.find((x: { email: string }) => x.email === doc.email);
    const ownerM = members.body.find((x: { role: string }) => x.role === 'OWNER');

    await ctx.http().patch(`/team/members/${m.membershipId}`).set(as(owner)).send({ role: 'STAFF' }).expect(200);
    await ctx.http().patch(`/team/members/${ownerM.membershipId}`).set(as(owner)).send({ role: 'STAFF' }).expect(403);
    await ctx.http().delete(`/team/members/${ownerM.membershipId}`).set(as(owner)).expect(403);
    await ctx.http().delete(`/team/members/${m.membershipId}`).set(as(doc)).expect(204); // leave
    await ctx.http().get('/tenants/current').set(as(doc)).expect(404);
  });
});
