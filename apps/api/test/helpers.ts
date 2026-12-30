import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomBytes } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/setup-app.js';
import { EmailService } from '../src/common/email/email.service.js';
import { PrismaService } from '../src/common/prisma/prisma.service.js';

export interface TestCtx {
  app: INestApplication;
  http: () => ReturnType<typeof request>;
  email: EmailService;
  prisma: PrismaService;
}

export async function createTestApp(): Promise<TestCtx> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true, rawBody: true });
  setupApp(app);
  await app.init();
  return {
    app,
    http: () => request(app.getHttpServer()),
    email: app.get(EmailService),
    prisma: app.get(PrismaService),
  };
}

export const uniqueEmail = (prefix = 'user') => `${prefix}.${randomBytes(4).toString('hex')}@example.test`;
export const PASSWORD = 'correct-horse-battery-staple';

/** Pulls the token out of the most recent email sent to `to`. */
export function lastTokenFor(ctx: TestCtx, to: string): string {
  const mail = [...ctx.email.sent].reverse().find((m) => m.to === to);
  const match = mail?.text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match) throw new Error(`No token email found for ${to}`);
  return match[1]!;
}

export function refreshCookieFrom(res: { headers: Record<string, unknown> }): string {
  const cookies = (res.headers['set-cookie'] as string[] | undefined) ?? [];
  const rt = cookies.find((c) => c.startsWith('rt='));
  if (!rt) throw new Error('No refresh cookie set');
  return rt.split(';')[0]!;
}

export interface LoggedInUser {
  email: string;
  userId: string;
  token: string;
  cookie: string;
}

export async function registerVerifyLogin(ctx: TestCtx, name = 'Test User', email = uniqueEmail()): Promise<LoggedInUser> {
  await ctx.http().post('/auth/register').send({ name, email, password: PASSWORD }).expect(201);
  await ctx.http().post('/auth/verify-email').send({ token: lastTokenFor(ctx, email) }).expect(200);
  const res = await ctx.http().post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { email, userId: res.body.user.id, token: res.body.accessToken, cookie: refreshCookieFrom(res) };
}

export async function createClinic(ctx: TestCtx, user: LoggedInUser, name: string): Promise<string> {
  const res = await ctx
    .http()
    .post('/tenants')
    .set('Authorization', `Bearer ${user.token}`)
    .send({ name, timezone: 'Asia/Kolkata', city: 'Pune' })
    .expect(201);
  return res.body.id as string;
}

export const sampleDoctor = (overrides: Record<string, unknown> = {}) => ({
  name: 'Dr. Test Physician',
  specialisations: ['General Physician'],
  consultationFee: 500,
  slotDurationMin: 15,
  ...overrides,
});

/** A local date (YYYY-MM-DD) at least `minDaysAhead` days away that falls on `weekday` (0 = Sunday). */
export async function nextWeekday(weekday: number, minDaysAhead = 2, tz = 'Asia/Kolkata'): Promise<string> {
  const { addDays, localDate, weekdayOf } = await import('@clinic/shared');
  let d = addDays(localDate(new Date(), tz), minDaysAhead);
  while (weekdayOf(d) !== weekday) d = addDays(d, 1);
  return d;
}

/**
 * A clinic open Mon–Sat 08:00–20:00 with one doctor seeing patients Mon–Sat 09:00–13:00
 * in 15-minute slots: 16 slots per working day.
 */
export async function setupBookableClinic(ctx: TestCtx, owner: LoggedInUser, name: string) {
  const clinic = await createClinic(ctx, owner, name);
  const h = { Authorization: `Bearer ${owner.token}`, 'X-Tenant-Id': clinic };
  const days = [1, 2, 3, 4, 5, 6];
  await ctx.http().put('/tenants/current/hours').set(h).send({ hours: days.map((weekday) => ({ weekday, startTime: '08:00', endTime: '20:00' })) }).expect(200);
  const doc = await ctx.http().post('/doctors').set(h).send(sampleDoctor({ slotDurationMin: 15 })).expect(201);
  await ctx
    .http()
    .put(`/doctors/${doc.body.id}/availability`)
    .set(h)
    .send({ availability: days.map((weekday) => ({ weekday, startTime: '09:00', endTime: '13:00' })) })
    .expect(200);
  return { clinic, doctorId: doc.body.id as string, h };
}
