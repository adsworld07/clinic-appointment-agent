import { Body, Controller, HttpCode, Module, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ClinicRoute, CurrentTenant, CurrentUser, type AuthUser, type TenantContext } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { NotificationsService } from './notifications.service.js';

const unavailableSchema = z.object({
  date: z.iso.date(),
  /** Also stop new bookings with this doctor on that date. */
  blockBookings: z.boolean().default(true),
  reason: z.string().trim().max(200).optional(),
});

@ApiTags('doctors')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('doctors')
export class DoctorUnavailableController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /** The doctor cannot see patients on a date: tell everyone booked with them so they can pick a new time. */
  @Post(':id/unavailable')
  @HttpCode(200)
  @ClinicRoute('OWNER', 'ADMIN', 'STAFF')
  @ZodApiBody(unavailableSchema)
  async unavailable(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: unavailableSchema }) body: z.infer<typeof unavailableSchema>,
  ) {
    const r = await this.notifications.doctorUnavailable(t.id, id, body.date, { blockBookings: body.blockBookings, reason: body.reason });
    await this.audit.log({ action: 'doctor.marked_unavailable', tenantId: t.id, actorUserId: u.id, entityType: 'doctor', entityId: id, metadata: { date: body.date, ...r } });
    return r;
  }
}

@Module({ controllers: [DoctorUnavailableController], providers: [NotificationsService], exports: [NotificationsService] })
export class NotificationsModule {}
