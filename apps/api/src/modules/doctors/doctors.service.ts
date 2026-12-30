import { Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import type { DoctorCreateInput, DoctorUpdateInput, TimeRange } from '@clinic/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { PlansService } from '../billing/plans.service.js';
import { AuditService } from '../../common/audit/audit.service.js';

const doctorFields = {
  id: true,
  name: true,
  specialisations: true,
  qualifications: true,
  bio: true,
  consultationFeeMinor: true,
  currency: true,
  slotDurationMin: true,
  bufferMin: true,
  isBookable: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** Rupees (as typed in the form) → paise (as stored). Avoids floating-point money. */
const toMinor = (rupees: number) => Math.round(rupees * 100);

function toData(input: DoctorUpdateInput) {
  const { consultationFee, ...rest } = input;
  return { ...rest, ...(consultationFee !== undefined ? { consultationFeeMinor: toMinor(consultationFee) } : {}) };
}

@Injectable()
export class DoctorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly plans: PlansService,
  ) {}

  list(tenantId: string) {
    return this.prisma.forTenant(tenantId).doctor.findMany({
      where: { tenantId, deletedAt: null },
      select: { ...doctorFields, availability: { select: { weekday: true, startTime: true, endTime: true }, orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }] } },
      orderBy: { name: 'asc' },
    });
  }

  async get(tenantId: string, id: string) {
    const d = await this.prisma.forTenant(tenantId).doctor.findFirst({
      where: { tenantId, id, deletedAt: null },
      select: {
        ...doctorFields,
        availability: { select: { weekday: true, startTime: true, endTime: true }, orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }] },
        timeOff: { select: { id: true, startsAt: true, endsAt: true, reason: true }, where: { endsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' } },
      },
    });
    if (!d) throw new NotFoundException('Doctor not found');
    return d;
  }

  async create(tenantId: string, userId: string, input: DoctorCreateInput, req: Request) {
    await this.plans.assertCanAddDoctor(tenantId);
    const { consultationFee, ...rest } = input;
    const d = await this.prisma.forTenant(tenantId).doctor.create({
      data: { tenantId, ...rest, consultationFeeMinor: toMinor(consultationFee) },
      select: doctorFields,
    });
    await this.audit.log({ action: 'doctor.created', tenantId, actorUserId: userId, entityType: 'doctor', entityId: d.id, req });
    return d;
  }

  async update(tenantId: string, userId: string, id: string, input: DoctorUpdateInput, req: Request) {
    await this.ensureExists(tenantId, id);
    const d = await this.prisma.forTenant(tenantId).doctor.update({ where: { id }, data: toData(input), select: doctorFields });
    await this.audit.log({ action: 'doctor.updated', tenantId, actorUserId: userId, entityType: 'doctor', entityId: id, metadata: { fields: Object.keys(input) }, req });
    return d;
  }

  /** Soft delete: kept for appointment history, hidden everywhere else. */
  async remove(tenantId: string, userId: string, id: string, req: Request) {
    await this.ensureExists(tenantId, id);
    await this.prisma.forTenant(tenantId).doctor.update({ where: { id }, data: { deletedAt: new Date(), isBookable: false } });
    await this.audit.log({ action: 'doctor.deleted', tenantId, actorUserId: userId, entityType: 'doctor', entityId: id, req });
  }

  async setAvailability(tenantId: string, userId: string, id: string, ranges: TimeRange[], req: Request) {
    await this.ensureExists(tenantId, id);
    await this.prisma.tenantTx(tenantId, async (tx) => {
      await tx.doctorAvailability.deleteMany({ where: { tenantId, doctorId: id } });
      if (ranges.length) await tx.doctorAvailability.createMany({ data: ranges.map((r) => ({ tenantId, doctorId: id, ...r })) });
    });
    await this.audit.log({ action: 'doctor.availability_updated', tenantId, actorUserId: userId, entityType: 'doctor', entityId: id, req });
    return this.get(tenantId, id);
  }

  async addTimeOff(tenantId: string, userId: string, id: string, input: { startsAt: string; endsAt: string; reason?: string }, req: Request) {
    await this.ensureExists(tenantId, id);
    const row = await this.prisma.forTenant(tenantId).doctorTimeOff.create({
      data: { tenantId, doctorId: id, startsAt: new Date(input.startsAt), endsAt: new Date(input.endsAt), reason: input.reason },
      select: { id: true, startsAt: true, endsAt: true, reason: true },
    });
    await this.audit.log({ action: 'doctor.time_off_added', tenantId, actorUserId: userId, entityType: 'doctor', entityId: id, req });
    return row;
  }

  async removeTimeOff(tenantId: string, userId: string, doctorId: string, timeOffId: string, req: Request) {
    const res = await this.prisma.forTenant(tenantId).doctorTimeOff.deleteMany({ where: { tenantId, doctorId, id: timeOffId } });
    if (res.count === 0) throw new NotFoundException();
    await this.audit.log({ action: 'doctor.time_off_removed', tenantId, actorUserId: userId, entityType: 'doctor', entityId: doctorId, req });
  }

  private async ensureExists(tenantId: string, id: string) {
    const found = await this.prisma.forTenant(tenantId).doctor.findFirst({ where: { tenantId, id, deletedAt: null }, select: { id: true } });
    if (!found) throw new NotFoundException('Doctor not found');
  }
}
