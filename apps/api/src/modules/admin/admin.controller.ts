import { Body, Controller, Delete, Get, HttpCode, Module, NotFoundException, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { adminTenantStatusSchema, assignPlanSchema, planSchema, rateCardSchema, type PlanInput, type RateCardInput } from '@clinic/shared';
import { planFields } from '../billing/plans.service.js';
import { CurrentUser, PlatformAdminRoute, type AuthUser } from '../../common/auth/request-context.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { ZodApiBody } from '../../common/http/api-body.js';
import { QueueService, QUEUES, type QueueName } from '../../common/queue/queue.service.js';
import { monthPeriod, UsageService } from '../usage/usage.service.js';
import { UsageModule } from '../usage/usage.controller.js';

/** Platform owner area. Uses the RLS-bypassing connection; every change is audited. */
@ApiTags('admin')
@ApiBearerAuth()
@PlatformAdminRoute()
@Controller('admin')
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly usage: UsageService,
    private readonly queues: QueueService,
  ) {}

  // ── Plans ──

  @Get('plans')
  async plans() {
    const rows = await this.prisma.admin.plan.findMany({ select: { ...planFields, _count: { select: { tenants: true } } }, orderBy: { priceMonthly: 'asc' } });
    return rows.map(({ _count, ...p }) => ({ ...p, priceMonthly: Number(p.priceMonthly), clinics: _count.tenants }));
  }

  @Post('plans')
  @ZodApiBody(planSchema)
  async createPlan(@Body({ schema: planSchema }) body: PlanInput, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const p = await this.prisma.admin.plan.create({ data: body, select: { id: true } });
    await this.audit.log({ action: 'admin.plan_created', actorUserId: user.id, entityType: 'plan', entityId: p.id, metadata: { ...body }, req });
    return this.plans();
  }

  @Put('plans/:id')
  @ZodApiBody(planSchema)
  async updatePlan(@Param('id', { schema: z.uuid() }) id: string, @Body({ schema: planSchema }) body: PlanInput, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const r = await this.prisma.admin.plan.updateMany({ where: { id }, data: body });
    if (!r.count) throw new NotFoundException();
    await this.audit.log({ action: 'admin.plan_updated', actorUserId: user.id, entityType: 'plan', entityId: id, metadata: { ...body }, req });
    return this.plans();
  }

  @Patch('tenants/:id/plan')
  @ZodApiBody(assignPlanSchema)
  async assignPlan(@Param('id', { schema: z.uuid() }) id: string, @Body({ schema: assignPlanSchema }) body: z.infer<typeof assignPlanSchema>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const r = await this.prisma.admin.tenant.updateMany({ where: { id }, data: { planId: body.planId } });
    if (!r.count) throw new NotFoundException();
    await this.audit.log({ action: 'admin.plan_assigned', tenantId: id, actorUserId: user.id, entityType: 'tenant', entityId: id, metadata: { planId: body.planId }, req });
    return { id, planId: body.planId };
  }

  // ── Costs ──

  @Get('rate-cards')
  rateCards() {
    return this.usage.rates();
  }

  @Put('rate-cards')
  @ZodApiBody(rateCardSchema)
  async putRateCard(@Body({ schema: rateCardSchema }) body: RateCardInput, @CurrentUser() user: AuthUser, @Req() req: Request) {
    await this.prisma.admin.rateCard.upsert({ where: { key: body.key }, create: body, update: body });
    await this.audit.log({ action: 'admin.rate_card_saved', actorUserId: user.id, entityType: 'rate_card', entityId: body.key, metadata: { unitPrice: body.unitPrice, currency: body.currency }, req });
    return this.usage.rates();
  }

  @Delete('rate-cards/:key')
  @HttpCode(204)
  async deleteRateCard(@Param('key', { schema: z.string().max(200) }) key: string, @CurrentUser() user: AuthUser, @Req() req: Request) {
    await this.prisma.admin.rateCard.deleteMany({ where: { key } });
    await this.audit.log({ action: 'admin.rate_card_deleted', actorUserId: user.id, entityType: 'rate_card', entityId: key, req });
  }

  /** Usage and estimated platform cost for every clinic in a month. */
  @Get('usage')
  async usageAll(@Query('month', { schema: z.string().regex(/^\d{4}-\d{2}$/).optional() }) month?: string) {
    const p = monthPeriod(month);
    const tenants = await this.prisma.admin.tenant.findMany({ select: { id: true, name: true, status: true }, orderBy: { name: 'asc' } });
    const rows = [];
    for (const t of tenants) rows.push({ tenant: t, ...(await this.usage.forTenant(t.id, p)) });
    const missing = [...new Set(rows.flatMap((r) => r.estimatedCost.missingRates))];
    return { month: p.month, rows, total: Math.round(rows.reduce((a, r) => a + r.estimatedCost.total, 0) * 100) / 100, missingRates: missing };
  }

  // ── Background jobs ──

  @Get('queues')
  async queueHealth() {
    const stats = await this.queues.stats();
    const failed: { queue: string; id: string | undefined; name: string; failedReason: string; attemptsMade: number; finishedOn: number | undefined }[] = [];
    for (const name of Object.values(QUEUES)) {
      for (const j of await this.queues.queue(name).getFailed(0, 9)) {
        failed.push({ queue: name, id: j.id, name: j.name, failedReason: (j.failedReason ?? '').slice(0, 300), attemptsMade: j.attemptsMade, finishedOn: j.finishedOn });
      }
    }
    return { stats, failed: failed.sort((a, b) => (b.finishedOn ?? 0) - (a.finishedOn ?? 0)).slice(0, 30) };
  }

  @Post('queues/:name/retry-failed')
  @HttpCode(200)
  async retryFailed(@Param('name', { schema: z.enum(Object.values(QUEUES) as [QueueName, ...QueueName[]]) }) name: QueueName, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const jobs = await this.queues.queue(name).getFailed(0, 999);
    for (const j of jobs) await j.retry();
    await this.audit.log({ action: 'admin.jobs_retried', actorUserId: user.id, metadata: { queue: name, count: jobs.length }, req });
    return { retried: jobs.length };
  }

  @Get('tenants')
  async tenants() {
    const rows = await this.prisma.admin.tenant.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        slug: true,
        city: true,
        status: true,
        onboardingStep: true,
        createdAt: true,
        suspendedAt: true,
        plan: { select: { id: true, name: true } },
        whatsappAccount: { select: { status: true, provider: true } },
        _count: { select: { doctors: { where: { deletedAt: null } }, members: true } },
        members: { where: { role: 'OWNER' }, select: { user: { select: { name: true, email: true } } }, take: 1 },
      },
    });
    return rows.map(({ _count, members, whatsappAccount, ...t }) => ({
      ...t,
      whatsapp: whatsappAccount ? { status: whatsappAccount.status, provider: whatsappAccount.provider } : null,
      doctorCount: _count.doctors,
      memberCount: _count.members,
      owner: members[0]?.user ?? null,
    }));
  }

  @Get('stats')
  async stats() {
    const [tenants, active, suspended, users] = await Promise.all([
      this.prisma.admin.tenant.count(),
      this.prisma.admin.tenant.count({ where: { status: 'ACTIVE' } }),
      this.prisma.admin.tenant.count({ where: { status: 'SUSPENDED' } }),
      this.prisma.admin.user.count(),
    ]);
    return { tenants, active, suspended, onboarding: tenants - active - suspended, users };
  }

  @Patch('tenants/:id/status')
  @ZodApiBody(adminTenantStatusSchema)
  async setStatus(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: adminTenantStatusSchema }) body: z.infer<typeof adminTenantStatusSchema>,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    const exists = await this.prisma.admin.tenant.findUnique({ where: { id }, select: { id: true, onboardingStep: true } });
    if (!exists) throw new NotFoundException();
    // "ACTIVE" here means "lift the suspension". A clinic that never finished setup goes back to
    // ONBOARDING, not straight to live (activation is the last onboarding step).
    const nextStatus = body.status === 'SUSPENDED' ? 'SUSPENDED' : exists.onboardingStep >= 9 ? 'ACTIVE' : 'ONBOARDING';
    const t = await this.prisma.admin.tenant.update({
      where: { id },
      data: { status: nextStatus, suspendedAt: body.status === 'SUSPENDED' ? new Date() : null },
      select: { id: true, name: true, status: true, suspendedAt: true },
    });
    await this.audit.log({
      action: body.status === 'SUSPENDED' ? 'admin.tenant_suspended' : 'admin.tenant_activated',
      tenantId: id,
      actorUserId: user.id,
      entityType: 'tenant',
      entityId: id,
      metadata: { reason: body.reason },
      req,
    });
    return t;
  }
}

@Module({ imports: [UsageModule], controllers: [AdminController] })
export class AdminModule {}
