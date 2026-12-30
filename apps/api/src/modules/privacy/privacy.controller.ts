import { Body, Controller, Get, HttpCode, Module, Param, Post, Put, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { retentionSchema } from '@clinic/shared';
import { ClinicRoute, CurrentTenant, CurrentUser, type AuthUser, type TenantContext } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';
import { PrivacyService } from './privacy.service.js';

const idParam = { schema: z.uuid() };
const eraseSchema = z.object({ confirm: z.literal('ERASE', { message: 'Type ERASE to confirm' }) });

function download(res: Response, name: string, data: unknown) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(JSON.stringify(data, null, 2));
}

@ApiTags('privacy')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller()
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  /** Everything held about a patient, as a JSON download (for access requests). */
  @Get('patients/:id/export')
  @ClinicRoute('OWNER', 'ADMIN')
  async exportPatient(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Req() req: Request, @Res() res: Response) {
    download(res, `patient-${id}.json`, await this.privacy.exportPatient(t.id, id, u.id, req));
  }

  /** Permanently removes a patient's personal details and messages. */
  @Post('patients/:id/erase')
  @HttpCode(204)
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(eraseSchema)
  async erase(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Body({ schema: eraseSchema }) _b: z.infer<typeof eraseSchema>, @Req() req: Request) {
    await this.privacy.erasePatient(t.id, id, u.id, req);
  }

  @Get('tenants/current/export')
  @ClinicRoute('OWNER')
  async exportClinic(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Req() req: Request, @Res() res: Response) {
    download(res, `clinic-export-${new Date().toISOString().slice(0, 10)}.json`, await this.privacy.exportClinic(t.id, u.id, req));
  }

  @Put('tenants/current/retention')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(retentionSchema)
  setRetention(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: retentionSchema }) body: z.infer<typeof retentionSchema>, @Req() req: Request) {
    return this.privacy.setRetention(t.id, body.messageRetentionDays, u.id, req);
  }
}

@Module({ controllers: [PrivacyController], providers: [PrivacyService], exports: [PrivacyService] })
export class PrivacyModule {}
