import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { AppointmentSettingsInput, CreateTenantInput, TimeRange, UpdateTenantInput } from '@clinic/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AuditService } from '../../common/audit/audit.service.js';

function slugify(name: string) {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${base || 'clinic'}-${randomBytes(3).toString('hex')}`;
}

const tenantPublicFields = {
  id: true,
  name: true,
  slug: true,
  timezone: true,
  country: true,
  phone: true,
  email: true,
  addressLine: true,
  city: true,
  state: true,
  postalCode: true,
  description: true,
  status: true,
  onboardingStep: true,
  bookingMode: true,
  bookingHorizonDays: true,
  minNoticeMinutes: true,
  reminder24h: true,
  reminder2h: true,
  notifyOnChanges: true,
  noShowMessage: true,
  followUpMessage: true,
  feedbackMessage: true,
  feedbackLink: true,
  messageRetentionDays: true,
  plan: { select: { name: true } },
  createdAt: true,
} as const;

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Creates a clinic and makes the creator its OWNER. Runs inside the new clinic's own
   * RLS context (we choose its ID first), so even creation goes through the isolation rules.
   */
  async create(userId: string, input: CreateTenantInput, req: Request) {
    const id = randomUUID();
    const tenant = await this.prisma.tenantTx(id, async (tx) => {
      const t = await tx.tenant.create({
        data: { id, slug: slugify(input.name), onboardingStep: 3, ...input },
        select: tenantPublicFields,
      });
      await tx.tenantUser.create({ data: { tenantId: id, userId, role: 'OWNER' } });
      return t;
    });
    await this.audit.log({ action: 'tenant.created', tenantId: id, actorUserId: userId, entityType: 'tenant', entityId: id, req });
    return tenant;
  }

  async get(tenantId: string) {
    const t = await this.prisma.forTenant(tenantId).tenant.findUnique({ where: { id: tenantId }, select: tenantPublicFields });
    if (!t) throw new NotFoundException();
    return t;
  }

  async update(tenantId: string, userId: string, input: UpdateTenantInput, req: Request) {
    const t = await this.prisma.forTenant(tenantId).tenant.update({ where: { id: tenantId }, data: input, select: tenantPublicFields });
    await this.audit.log({ action: 'tenant.updated', tenantId, actorUserId: userId, entityType: 'tenant', entityId: tenantId, metadata: { fields: Object.keys(input) }, req });
    return t;
  }

  /** Moves the onboarding wizard forward (never backwards past completed steps). */
  async setOnboardingStep(tenantId: string, step: number) {
    return this.prisma.tenantTx(tenantId, async (tx) => {
      const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { onboardingStep: true } });
      return tx.tenant.update({
        where: { id: tenantId },
        data: { onboardingStep: Math.max(t.onboardingStep, step) },
        select: tenantPublicFields,
      });
    });
  }

  /** What is still missing before the assistant can go live. Empty = ready. */
  async launchChecklist(tenantId: string) {
    const db = this.prisma.forTenant(tenantId);
    const [hours, doctors, wa] = await db.$transaction([
      db.clinicHours.count({ where: { tenantId } }),
      db.doctor.count({ where: { tenantId, deletedAt: null, isBookable: true, availability: { some: {} } } }),
      db.whatsAppAccount.count({ where: { tenantId, status: 'CONNECTED' } }),
    ]);
    const missing: string[] = [];
    if (!hours) missing.push('Add your clinic opening hours');
    if (!doctors) missing.push('Add at least one bookable doctor with working hours');
    if (!wa) missing.push('Connect a WhatsApp number');
    return missing;
  }

  /** Final onboarding step: switch the AI receptionist on and mark the clinic live. */
  async activate(tenantId: string, userId: string, req: Request) {
    const missing = await this.launchChecklist(tenantId);
    if (missing.length) throw new UnprocessableEntityException({ message: `Before going live: ${missing.join('; ')}.`, code: 'NOT_READY', missing });
    const t = await this.prisma.tenantTx(tenantId, async (tx) => {
      await tx.aiSettings.upsert({ where: { tenantId }, create: { tenantId, enabled: true }, update: { enabled: true } });
      const cur = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { status: true } });
      return tx.tenant.update({
        where: { id: tenantId },
        data: { onboardingStep: 9, ...(cur.status === 'SUSPENDED' ? {} : { status: 'ACTIVE' as const }) },
        select: tenantPublicFields,
      });
    });
    await this.audit.log({ action: 'tenant.activated', tenantId, actorUserId: userId, entityType: 'tenant', entityId: tenantId, req });
    return t;
  }

  async getHours(tenantId: string) {
    return this.prisma.forTenant(tenantId).clinicHours.findMany({
      where: { tenantId },
      select: { weekday: true, startTime: true, endTime: true },
      orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
    });
  }

  /** Replaces the whole weekly schedule atomically. */
  async setHours(tenantId: string, userId: string, hours: TimeRange[], req: Request) {
    await this.prisma.tenantTx(tenantId, async (tx) => {
      await tx.clinicHours.deleteMany({ where: { tenantId } });
      if (hours.length) await tx.clinicHours.createMany({ data: hours.map((h) => ({ tenantId, ...h })) });
    });
    await this.audit.log({ action: 'tenant.hours_updated', tenantId, actorUserId: userId, entityType: 'tenant', entityId: tenantId, req });
    return this.getHours(tenantId);
  }

  async members(tenantId: string) {
    const rows = await this.prisma.forTenant(tenantId).tenantUser.findMany({
      where: { tenantId },
      select: { id: true, role: true, createdAt: true, user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({ membershipId: r.id, userId: r.user.id, name: r.user.name, email: r.user.email, role: r.role, joinedAt: r.createdAt }));
  }

  async setAppointmentSettings(tenantId: string, userId: string, input: AppointmentSettingsInput, req: Request) {
    const t = await this.prisma.forTenant(tenantId).tenant.update({ where: { id: tenantId }, data: input, select: tenantPublicFields });
    await this.audit.log({ action: 'tenant.appointment_settings_updated', tenantId, actorUserId: userId, entityType: 'tenant', entityId: tenantId, metadata: { ...input }, req });
    return t;
  }

  holidays(tenantId: string) {
    return this.prisma.forTenant(tenantId).clinicHoliday.findMany({
      where: { tenantId, date: { gte: new Date(Date.now() - 86_400_000) } },
      select: { id: true, date: true, name: true },
      orderBy: { date: 'asc' },
    });
  }

  async addHoliday(tenantId: string, userId: string, input: { date: string; name: string }, req: Request) {
    const h = await this.prisma.forTenant(tenantId).clinicHoliday.create({
      data: { tenantId, date: new Date(`${input.date}T00:00:00Z`), name: input.name },
      select: { id: true, date: true, name: true },
    });
    await this.audit.log({ action: 'tenant.holiday_added', tenantId, actorUserId: userId, entityType: 'holiday', entityId: h.id, req });
    return h;
  }

  async removeHoliday(tenantId: string, userId: string, id: string, req: Request) {
    const r = await this.prisma.forTenant(tenantId).clinicHoliday.deleteMany({ where: { tenantId, id } });
    if (!r.count) throw new NotFoundException();
    await this.audit.log({ action: 'tenant.holiday_removed', tenantId, actorUserId: userId, entityType: 'holiday', entityId: id, req });
  }
}
