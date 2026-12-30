import { Body, Controller, Get, Global, Module, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  appointmentCancelSchema,
  appointmentCreateSchema,
  appointmentListQuerySchema,
  appointmentRescheduleSchema,
  appointmentStatusUpdateSchema,
  slotsQuerySchema,
  type AppointmentCreateInput,
} from '@clinic/shared';
import { AppointmentsService } from './appointments.service.js';
import { ClinicRoute, CurrentTenant, CurrentUser, type AuthUser, type TenantContext } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';

const idParam = { schema: z.uuid() };
const followUpSchema = z.object({ date: z.iso.date().nullable() });

@ApiTags('appointments')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appts: AppointmentsService) {}

  @Get('slots')
  @ClinicRoute()
  async slots(@CurrentTenant() t: TenantContext, @Query({ schema: slotsQuerySchema }) q: z.infer<typeof slotsQuerySchema>) {
    const slots = await this.appts.availableSlots(t.id, q.doctorId, q.date, { forStaff: true });
    return slots.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt }));
  }

  @Get()
  @ClinicRoute()
  list(@CurrentTenant() t: TenantContext, @Query({ schema: appointmentListQuerySchema }) q: z.infer<typeof appointmentListQuerySchema>) {
    return this.appts.list(t.id, {
      ...q,
      from: q.from ? new Date(q.from) : undefined,
      to: q.to ? new Date(q.to) : undefined,
    });
  }

  @Get(':id')
  @ClinicRoute()
  get(@CurrentTenant() t: TenantContext, @Param('id', idParam) id: string) {
    return this.appts.get(t.id, id);
  }

  @Post()
  @ClinicRoute()
  @ZodApiBody(appointmentCreateSchema)
  book(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: appointmentCreateSchema }) body: AppointmentCreateInput) {
    return this.appts.book(
      t.id,
      { doctorId: body.doctorId, startsAt: new Date(body.startsAt), patientId: body.patientId, patient: body.patient, reason: body.reason, source: 'STAFF' },
      { type: 'STAFF', userId: u.id },
    );
  }

  @Post(':id/reschedule')
  @ClinicRoute()
  @ZodApiBody(appointmentRescheduleSchema)
  reschedule(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Body({ schema: appointmentRescheduleSchema }) body: z.infer<typeof appointmentRescheduleSchema>,
  ) {
    return this.appts.reschedule(t.id, id, { startsAt: new Date(body.startsAt), doctorId: body.doctorId }, { type: 'STAFF', userId: u.id });
  }

  @Post(':id/cancel')
  @ClinicRoute()
  @ZodApiBody(appointmentCancelSchema)
  cancel(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Body({ schema: appointmentCancelSchema }) body: z.infer<typeof appointmentCancelSchema>,
  ) {
    return this.appts.cancel(t.id, id, body.reason, { type: 'STAFF', userId: u.id });
  }

  @Post(':id/status')
  @ClinicRoute()
  @ZodApiBody(appointmentStatusUpdateSchema)
  setStatus(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Body({ schema: appointmentStatusUpdateSchema }) body: z.infer<typeof appointmentStatusUpdateSchema>,
  ) {
    return this.appts.setStatus(t.id, id, body.status, { type: 'STAFF', userId: u.id });
  }

  /** The date the doctor wants to see the patient again (the patient is messaged that day), or null. */
  @Put(':id/follow-up')
  @ClinicRoute()
  @ZodApiBody(followUpSchema)
  followUp(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Body({ schema: followUpSchema }) body: z.infer<typeof followUpSchema>) {
    return this.appts.setFollowUp(t.id, id, body.date, { type: 'STAFF', userId: u.id });
  }
}

/** Global so the WhatsApp/AI and reminder modules can use the same booking rules. */
@Global()
@Module({ controllers: [AppointmentsController], providers: [AppointmentsService], exports: [AppointmentsService] })
export class AppointmentsModule {}
