import { createParamDecorator, ExecutionContext, SetMetadata, UseGuards, applyDecorators } from '@nestjs/common';
import type { Request } from 'express';
import type { TenantRole, PlatformRole, TenantStatus } from '../../generated/prisma/client.js';
import { TenantGuard } from './tenant.guard.js';
import { PlatformAdminGuard } from './platform-admin.guard.js';
import { IS_PUBLIC, TENANT_ROLES_KEY } from './auth.constants.js';

export { IS_PUBLIC, TENANT_ROLES_KEY };

export interface AuthUser {
  id: string;
  sessionFamilyId: string;
}

export interface TenantContext {
  id: string;
  role: TenantRole;
  status: TenantStatus;
  timezone: string;
}

export interface AppRequest extends Request {
  user?: AuthUser;
  tenant?: TenantContext;
  platformRole?: PlatformRole;
}

/** Route needs no login (e.g. register, login, webhooks). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * Route runs inside one clinic. The clinic comes from the `X-Tenant-Id` header, and the
 * server checks that the logged-in user is a member of it with one of the allowed roles.
 * No roles listed = any member.
 */
export const ClinicRoute = (...roles: TenantRole[]) =>
  applyDecorators(SetMetadata(TENANT_ROLES_KEY, roles), UseGuards(TenantGuard));

/** Route for the platform owner only. */
export const PlatformAdminRoute = () => UseGuards(PlatformAdminGuard);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  return req.user!;
});

export const CurrentTenant = createParamDecorator((_: unknown, ctx: ExecutionContext): TenantContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  return req.tenant!;
});
