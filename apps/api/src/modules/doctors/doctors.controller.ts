import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import {
  doctorAvailabilitySchema,
  doctorCreateSchema,
  doctorTimeOffSchema,
  doctorUpdateSchema,
  type DoctorCreateInput,
  type DoctorUpdateInput,
} from '@clinic/shared';
import { DoctorsService } from './doctors.service.js';
import { ClinicRoute, CurrentTenant, CurrentUser, type AuthUser, type TenantContext } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';

const idParam = { schema: z.uuid() };

@ApiTags('doctors')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('doctors')
export class DoctorsController {
  constructor(private readonly doctors: DoctorsService) {}

  @Get()
  @ClinicRoute()
  list(@CurrentTenant() t: TenantContext) {
    return this.doctors.list(t.id);
  }

  @Get(':id')
  @ClinicRoute()
  get(@CurrentTenant() t: TenantContext, @Param('id', idParam) id: string) {
    return this.doctors.get(t.id, id);
  }

  @Post()
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(doctorCreateSchema)
  create(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Body({ schema: doctorCreateSchema }) body: DoctorCreateInput,
    @Req() req: Request,
  ) {
    return this.doctors.create(t.id, u.id, body, req);
  }

  @Patch(':id')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(doctorUpdateSchema)
  update(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Body({ schema: doctorUpdateSchema }) body: DoctorUpdateInput,
    @Req() req: Request,
  ) {
    return this.doctors.update(t.id, u.id, id, body, req);
  }

  @Delete(':id')
  @HttpCode(204)
  @ClinicRoute('OWNER', 'ADMIN')
  async remove(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Req() req: Request) {
    await this.doctors.remove(t.id, u.id, id, req);
  }

  @Put(':id/availability')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(doctorAvailabilitySchema)
  setAvailability(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Body({ schema: doctorAvailabilitySchema }) body: z.infer<typeof doctorAvailabilitySchema>,
    @Req() req: Request,
  ) {
    return this.doctors.setAvailability(t.id, u.id, id, body.availability, req);
  }

  @Post(':id/time-off')
  @ClinicRoute('OWNER', 'ADMIN', 'STAFF')
  @ZodApiBody(doctorTimeOffSchema)
  addTimeOff(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Body({ schema: doctorTimeOffSchema }) body: z.infer<typeof doctorTimeOffSchema>,
    @Req() req: Request,
  ) {
    return this.doctors.addTimeOff(t.id, u.id, id, body, req);
  }

  @Delete(':id/time-off/:timeOffId')
  @HttpCode(204)
  @ClinicRoute('OWNER', 'ADMIN', 'STAFF')
  async removeTimeOff(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Param('timeOffId', idParam) timeOffId: string,
    @Req() req: Request,
  ) {
    await this.doctors.removeTimeOff(t.id, u.id, id, timeOffId, req);
  }
}
