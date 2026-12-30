import { Global, Injectable, Module } from '@nestjs/common';
import type { Request } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface AuditEntry {
  action: string;
  tenantId?: string | null;
  actorUserId?: string | null;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  req?: Request;
}

/**
 * Append-only record of security-relevant and staff actions.
 * The database role cannot UPDATE or DELETE audit rows.
 * Never put secrets or patient message content in `metadata`.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(e: AuditEntry): Promise<void> {
    await this.prisma.admin.auditLog.create({
      data: {
        action: e.action,
        tenantId: e.tenantId ?? null,
        actorUserId: e.actorUserId ?? null,
        entityType: e.entityType,
        entityId: e.entityId,
        metadata: (e.metadata as Prisma.InputJsonValue) ?? undefined,
        ip: e.req?.ip,
        userAgent: e.req?.headers['user-agent']?.slice(0, 300),
      },
    });
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
