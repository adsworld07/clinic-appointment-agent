import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { PatientCreateInput, PatientUpdateInput } from '@clinic/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { appointmentSelect } from '../appointments/appointments.service.js';

const patientFields = {
  id: true,
  phone: true,
  name: true,
  email: true,
  dateOfBirth: true,
  notes: true,
  consentStatus: true,
  optedOutAt: true,
  contactId: true,
  relation: true,
  contact: { select: { id: true, name: true } },
  createdAt: true,
  updatedAt: true,
} as const;

const toDate = (d?: string) => (d ? new Date(`${d}T00:00:00Z`) : undefined);

@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, q: { search?: string; page: number; pageSize: number }) {
    const search = q.search?.trim();
    const digits = search?.replace(/\D/g, '');
    const where: Prisma.PatientWhereInput = {
      tenantId,
      deletedAt: null,
      ...(search
        ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, ...(digits && digits.length >= 3 ? [{ phone: { contains: digits } }] : [])] }
        : {}),
    };
    const db = this.prisma.forTenant(tenantId);
    const [total, rows] = await Promise.all([
      db.patient.count({ where }),
      db.patient.findMany({
        where,
        select: {
          ...patientFields,
          appointments: { select: { startsAt: true }, where: { status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' }, take: 1 },
          _count: { select: { appointments: true } },
        },
        orderBy: { updatedAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map(({ appointments, _count, ...p }) => ({ ...p, nextAppointmentAt: appointments[0]?.startsAt ?? null, appointmentCount: _count.appointments })),
    };
  }

  async get(tenantId: string, id: string) {
    const p = await this.prisma.forTenant(tenantId).patient.findFirst({
      where: { tenantId, id, deletedAt: null },
      select: {
        ...patientFields,
        family: { where: { deletedAt: null }, select: { id: true, name: true, relation: true }, orderBy: { createdAt: 'asc' } },
        appointments: { select: appointmentSelect, orderBy: { startsAt: 'desc' }, take: 100 },
      },
    });
    if (!p) throw new NotFoundException('Patient not found');
    return p;
  }

  async create(tenantId: string, userId: string, input: PatientCreateInput, req: Request) {
    const db = this.prisma.forTenant(tenantId);
    const existing = await db.patient.findFirst({ where: { tenantId, phone: input.phone, memberKey: '' }, select: { id: true, deletedAt: true } });
    if (existing && !existing.deletedAt) throw new ConflictException({ message: 'A patient with this phone number already exists', code: 'PATIENT_EXISTS', patientId: existing.id });
    const data = { ...input, dateOfBirth: toDate(input.dateOfBirth) };
    const p = existing
      ? await db.patient.update({ where: { id: existing.id }, data: { ...data, deletedAt: null }, select: patientFields })
      : await db.patient.create({ data: { tenantId, ...data }, select: patientFields });
    await this.audit.log({ action: 'patient.created', tenantId, actorUserId: userId, entityType: 'patient', entityId: p.id, req });
    return p;
  }

  async update(tenantId: string, userId: string, id: string, input: PatientUpdateInput, req: Request) {
    await this.ensureExists(tenantId, id);
    const p = await this.prisma.forTenant(tenantId).patient.update({
      where: { id },
      data: { ...input, ...(input.dateOfBirth !== undefined ? { dateOfBirth: toDate(input.dateOfBirth) } : {}) },
      select: patientFields,
    });
    await this.audit.log({ action: 'patient.updated', tenantId, actorUserId: userId, entityType: 'patient', entityId: id, metadata: { fields: Object.keys(input) }, req });
    return p;
  }

  /**
   * Removes the patient from lists. Refused while they still have upcoming appointments,
   * so nobody is silently dropped from the diary.
   */
  async remove(tenantId: string, userId: string, id: string, req: Request) {
    await this.ensureExists(tenantId, id);
    const db = this.prisma.forTenant(tenantId);
    const upcoming = await db.appointment.count({ where: { tenantId, patientId: id, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gte: new Date() } } });
    if (upcoming) throw new ConflictException('Cancel this patient’s upcoming appointments first');
    await db.patient.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ action: 'patient.deleted', tenantId, actorUserId: userId, entityType: 'patient', entityId: id, req });
  }

  /**
   * Adds a family member (child, parent, spouse…) who is booked through this patient's WhatsApp.
   * The member shares the contact's phone; messages about their appointments go to the contact.
   */
  async addFamilyMember(tenantId: string, userId: string, contactId: string, input: { name: string; relation?: string }, req: Request) {
    const db = this.prisma.forTenant(tenantId);
    const contact = await db.patient.findFirst({ where: { tenantId, id: contactId, deletedAt: null }, select: { id: true, phone: true, contactId: true } });
    if (!contact) throw new NotFoundException('Patient not found');
    if (contact.contactId) throw new ConflictException('Add family members to the person whose WhatsApp number this is');
    const id = randomUUID();
    const p = await db.patient.create({
      data: { id, tenantId, phone: contact.phone, memberKey: id, contactId: contact.id, name: input.name, relation: input.relation || null },
      select: patientFields,
    });
    await this.audit.log({ action: 'patient.family_added', tenantId, actorUserId: userId, entityType: 'patient', entityId: id, req });
    return p;
  }

  private async ensureExists(tenantId: string, id: string) {
    const p = await this.prisma.forTenant(tenantId).patient.findFirst({ where: { tenantId, id, deletedAt: null }, select: { id: true } });
    if (!p) throw new NotFoundException('Patient not found');
  }
}
