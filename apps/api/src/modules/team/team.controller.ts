import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { inviteSchema, memberRoleSchema, tokenSchema, type InviteInput } from '@clinic/shared';
import { TeamService } from './team.service.js';
import { ClinicRoute, CurrentTenant, CurrentUser, Public, type AuthUser, type TenantContext } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';

const idParam = { schema: z.uuid() };
const alertsSchema = z.object({ handoverAlerts: z.boolean() });

@ApiTags('team')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('team')
export class TeamController {
  constructor(
    private readonly team: TeamService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('members')
  @ClinicRoute()
  members(@CurrentTenant() t: TenantContext) {
    return this.team.members(t.id);
  }

  /** This member's own alert preference for the current clinic. */
  @Get('me')
  @ClinicRoute()
  async me(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser) {
    const m = await this.prisma.forTenant(t.id).tenantUser.findFirst({ where: { tenantId: t.id, userId: u.id }, select: { role: true, handoverAlerts: true } });
    return { role: m?.role, handoverAlerts: !!m?.handoverAlerts && m.role !== 'DOCTOR', alertsAvailable: m?.role !== 'DOCTOR' };
  }

  @Put('me/alerts')
  @ClinicRoute()
  @ZodApiBody(alertsSchema)
  async setAlerts(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: alertsSchema }) body: z.infer<typeof alertsSchema>) {
    await this.prisma.forTenant(t.id).tenantUser.updateMany({ where: { tenantId: t.id, userId: u.id }, data: { handoverAlerts: body.handoverAlerts } });
    return this.me(t, u);
  }

  @Patch('members/:id')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(memberRoleSchema)
  changeRole(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Body({ schema: memberRoleSchema }) body: z.infer<typeof memberRoleSchema>,
    @Req() req: Request,
  ) {
    return this.team.changeRole(t, u.id, id, body.role, req);
  }

  /** Remove a member, or leave the clinic yourself (any role except owner). */
  @Delete('members/:id')
  @HttpCode(204)
  @ClinicRoute()
  async remove(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Req() req: Request) {
    await this.team.remove(t, u.id, id, req);
  }

  @Get('invitations')
  @ClinicRoute('OWNER', 'ADMIN')
  invitations(@CurrentTenant() t: TenantContext) {
    return this.team.invitations(t.id);
  }

  @Post('invitations')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(inviteSchema)
  invite(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: inviteSchema }) body: InviteInput, @Req() req: Request) {
    return this.team.invite(t, u.id, body, req);
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  @ClinicRoute('OWNER', 'ADMIN')
  async revoke(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Req() req: Request) {
    await this.team.revoke(t, u.id, id, req);
  }
}

/** Invite links: preview is public (shown before sign-in); accepting needs a signed-in account. */
@ApiTags('team')
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly team: TeamService) {}

  @Public()
  @Get('preview')
  preview(@Query('token', { schema: tokenSchema.shape.token }) token: string) {
    return this.team.preview(token);
  }

  @ApiBearerAuth()
  @Post('accept')
  @HttpCode(200)
  @ZodApiBody(tokenSchema)
  accept(@CurrentUser() u: AuthUser, @Body({ schema: tokenSchema }) body: z.infer<typeof tokenSchema>, @Req() req: Request) {
    return this.team.accept(u.id, body.token, req);
  }
}

@Module({ controllers: [TeamController, InvitationsController], providers: [TeamService] })
export class TeamModule {}
