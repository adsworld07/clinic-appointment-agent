import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import {
  appointmentSettingsSchema,
  clinicHoursSchema,
  holidaySchema,
  type AppointmentSettingsInput,
  createTenantSchema,
  onboardingStepSchema,
  updateTenantSchema,
  type CreateTenantInput,
  type UpdateTenantInput,
} from '@clinic/shared';
import { TenantsService } from './tenants.service.js';
import {
  ClinicRoute,
  CurrentTenant,
  CurrentUser,
  type AuthUser,
  type TenantContext,
} from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';

@ApiTags('clinic')
@ApiBearerAuth()
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  /** Onboarding step 2: create a clinic. Any logged-in user can create one and becomes its owner. */
  @Post()
  @ZodApiBody(createTenantSchema)
  create(@CurrentUser() user: AuthUser, @Body({ schema: createTenantSchema }) body: CreateTenantInput, @Req() req: Request) {
    return this.tenants.create(user.id, body, req);
  }

  @Get('current')
  @ClinicRoute()
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  current(@CurrentTenant() t: TenantContext) {
    return this.tenants.get(t.id);
  }

  @Patch('current')
  @ClinicRoute('OWNER', 'ADMIN')
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  @ZodApiBody(updateTenantSchema)
  update(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() user: AuthUser,
    @Body({ schema: updateTenantSchema }) body: UpdateTenantInput,
    @Req() req: Request,
  ) {
    return this.tenants.update(t.id, user.id, body, req);
  }

  @Patch('current/onboarding')
  @ClinicRoute('OWNER', 'ADMIN')
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  @ZodApiBody(onboardingStepSchema)
  onboarding(@CurrentTenant() t: TenantContext, @Body({ schema: onboardingStepSchema }) body: z.infer<typeof onboardingStepSchema>) {
    return this.tenants.setOnboardingStep(t.id, body.step);
  }

  @Get('current/launch-checklist')
  @ClinicRoute()
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  async checklist(@CurrentTenant() t: TenantContext) {
    return { missing: await this.tenants.launchChecklist(t.id) };
  }

  @Post('current/activate')
  @HttpCode(200)
  @ClinicRoute('OWNER', 'ADMIN')
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  activate(@CurrentTenant() t: TenantContext, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.tenants.activate(t.id, user.id, req);
  }

  @Get('current/hours')
  @ClinicRoute()
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  hours(@CurrentTenant() t: TenantContext) {
    return this.tenants.getHours(t.id);
  }

  @Put('current/hours')
  @ClinicRoute('OWNER', 'ADMIN')
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  @ZodApiBody(clinicHoursSchema)
  setHours(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() user: AuthUser,
    @Body({ schema: clinicHoursSchema }) body: z.infer<typeof clinicHoursSchema>,
    @Req() req: Request,
  ) {
    return this.tenants.setHours(t.id, user.id, body.hours, req);
  }

  @Get('current/members')
  @ClinicRoute('OWNER', 'ADMIN')
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  members(@CurrentTenant() t: TenantContext) {
    return this.tenants.members(t.id);
  }

  @Put('current/appointment-settings')
  @ClinicRoute('OWNER', 'ADMIN')
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  @ZodApiBody(appointmentSettingsSchema)
  appointmentSettings(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() user: AuthUser,
    @Body({ schema: appointmentSettingsSchema }) body: AppointmentSettingsInput,
    @Req() req: Request,
  ) {
    return this.tenants.setAppointmentSettings(t.id, user.id, body, req);
  }

  @Get('current/holidays')
  @ClinicRoute()
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  holidays(@CurrentTenant() t: TenantContext) {
    return this.tenants.holidays(t.id);
  }

  @Post('current/holidays')
  @ClinicRoute('OWNER', 'ADMIN')
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  @ZodApiBody(holidaySchema)
  addHoliday(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() user: AuthUser,
    @Body({ schema: holidaySchema }) body: z.infer<typeof holidaySchema>,
    @Req() req: Request,
  ) {
    return this.tenants.addHoliday(t.id, user.id, body, req);
  }

  @Delete('current/holidays/:id')
  @HttpCode(204)
  @ClinicRoute('OWNER', 'ADMIN')
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  async removeHoliday(@CurrentTenant() t: TenantContext, @CurrentUser() user: AuthUser, @Param('id', { schema: z.uuid() }) id: string, @Req() req: Request) {
    await this.tenants.removeHoliday(t.id, user.id, id, req);
  }
}
