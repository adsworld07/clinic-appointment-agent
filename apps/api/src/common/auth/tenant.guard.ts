import { BadRequestException, CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { z } from 'zod';
import type { TenantRole } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TENANT_ROLES_KEY } from './auth.constants.js';
import type { AppRequest } from './request-context.js';

const uuid = z.uuid();

/**
 * Tenant isolation, layer 1: resolves the clinic for this request from the `X-Tenant-Id`
 * header and verifies membership on the server. A clinic the user does not belong to
 * looks exactly like a clinic that does not exist (404), so IDs cannot be probed.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    if (!req.user) throw new ForbiddenException();

    const raw = req.headers['x-tenant-id'];
    const tenantId = Array.isArray(raw) ? raw[0] : raw;
    if (!tenantId || !uuid.safeParse(tenantId).success) {
      throw new BadRequestException('X-Tenant-Id header is required');
    }

    const membership = await this.prisma.admin.tenantUser.findUnique({
      where: { tenantId_userId: { tenantId, userId: req.user.id } },
      select: { role: true, tenant: { select: { id: true, status: true, timezone: true } } },
    });
    if (!membership) throw new NotFoundException('Clinic not found');
    if (membership.tenant.status === 'SUSPENDED') {
      throw new ForbiddenException('This clinic account is suspended. Please contact support.');
    }

    const allowed = this.reflector.getAllAndOverride<TenantRole[]>(TENANT_ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (allowed?.length && !allowed.includes(membership.role)) {
      throw new ForbiddenException('Your role does not allow this action');
    }

    req.tenant = {
      id: membership.tenant.id,
      role: membership.role,
      status: membership.tenant.status,
      timezone: membership.tenant.timezone,
    };
    return true;
  }
}
