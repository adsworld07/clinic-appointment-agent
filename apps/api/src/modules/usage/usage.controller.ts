import { Controller, Get, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ClinicRoute, CurrentTenant, type TenantContext } from '../../common/auth/request-context.js';
import { monthPeriod, UsageService } from './usage.service.js';

@ApiTags('usage')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller()
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  /** This clinic's usage for a month. Messaging costs are covered by the plan, so no prices here. */
  @Get('usage')
  @ClinicRoute('OWNER', 'ADMIN')
  async get(@CurrentTenant() t: TenantContext, @Query('month', { schema: z.string().regex(/^\d{4}-\d{2}$/).optional() }) month?: string) {
    const p = monthPeriod(month);
    const u = await this.usage.forTenant(t.id, p);
    return {
      month: p.month,
      conversations: u.conversations,
      messages: u.messages,
      whatsapp: u.whatsapp.map(({ category, messages }) => ({ category, messages })),
      ai: u.ai.map(({ provider, model, calls }) => ({ provider, model, calls })),
    };
  }

  @Get('analytics')
  @ClinicRoute()
  analytics(@CurrentTenant() t: TenantContext, @Query('days', { schema: z.coerce.number().int().pipe(z.union([z.literal(7), z.literal(30), z.literal(90)])).default(30) }) days: number) {
    return this.usage.analytics(t.id, days);
  }
}

@Module({ controllers: [UsageController], providers: [UsageService], exports: [UsageService] })
export class UsageModule {}
