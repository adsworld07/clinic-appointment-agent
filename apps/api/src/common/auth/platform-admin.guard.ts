import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AppRequest } from './request-context.js';

/** Allows only users with platform role SUPER_ADMIN (checked against the database on every request). */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    if (!req.user) throw new ForbiddenException();
    const user = await this.prisma.admin.user.findUnique({
      where: { id: req.user.id },
      select: { platformRole: true },
    });
    if (user?.platformRole !== 'SUPER_ADMIN') throw new ForbiddenException();
    req.platformRole = user.platformRole;
    return true;
  }
}
