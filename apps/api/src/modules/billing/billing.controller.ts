import { Controller, Get, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { ClinicRoute, CurrentTenant, type TenantContext } from '../../common/auth/request-context.js';
import { PlansService } from './plans.service.js';

@ApiTags('billing')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('billing')
export class BillingController {
  constructor(private readonly plans: PlansService) {}

  /** The clinic's plan and how much of it is used. Payment is handled outside the app for now. */
  @Get()
  @ClinicRoute('OWNER', 'ADMIN')
  async get(@CurrentTenant() t: TenantContext) {
    return { plan: await this.plans.planOf(t.id), usage: await this.plans.usage(t.id) };
  }
}

@Module({ controllers: [BillingController] })
export class BillingModule {}
