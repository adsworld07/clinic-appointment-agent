import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { patientCreateSchema, patientUpdateSchema, type PatientCreateInput, type PatientUpdateInput } from '@clinic/shared';
import { PatientsService } from './patients.service.js';
import { ClinicRoute, CurrentTenant, CurrentUser, type AuthUser, type TenantContext } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';

const idParam = { schema: z.uuid() };
const listQuery = z.object({
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const familySchema = z.object({ name: z.string().trim().min(2, 'Enter a name').max(150), relation: z.string().trim().max(40).optional() });

@ApiTags('patients')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('patients')
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get()
  @ClinicRoute()
  list(@CurrentTenant() t: TenantContext, @Query({ schema: listQuery }) q: z.infer<typeof listQuery>) {
    return this.patients.list(t.id, q);
  }

  @Get(':id')
  @ClinicRoute()
  get(@CurrentTenant() t: TenantContext, @Param('id', idParam) id: string) {
    return this.patients.get(t.id, id);
  }

  @Post()
  @ClinicRoute()
  @ZodApiBody(patientCreateSchema)
  create(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: patientCreateSchema }) body: PatientCreateInput, @Req() req: Request) {
    return this.patients.create(t.id, u.id, body, req);
  }

  @Patch(':id')
  @ClinicRoute()
  @ZodApiBody(patientUpdateSchema)
  update(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Body({ schema: patientUpdateSchema }) body: PatientUpdateInput,
    @Req() req: Request,
  ) {
    return this.patients.update(t.id, u.id, id, body, req);
  }

  @Post(':id/family')
  @ClinicRoute()
  @ZodApiBody(familySchema)
  addFamily(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Body({ schema: familySchema }) body: z.infer<typeof familySchema>, @Req() req: Request) {
    return this.patients.addFamilyMember(t.id, u.id, id, body, req);
  }

  @Delete(':id')
  @HttpCode(204)
  @ClinicRoute('OWNER', 'ADMIN')
  async remove(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Req() req: Request) {
    await this.patients.remove(t.id, u.id, id, req);
  }
}

@Module({ controllers: [PatientsController], providers: [PatientsService] })
export class PatientsModule {}
