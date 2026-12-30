import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import type { InviteInput } from '@clinic/shared';
import type { TenantRole } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { PlansService } from '../billing/plans.service.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { EmailService } from '../../common/email/email.service.js';
import { hashToken, randomToken } from '../../common/crypto.js';
import { ENV, type Env } from '../../config/env.js';
import type { TenantContext } from '../../common/auth/request-context.js';

const INVITE_TTL_DAYS = 7;

@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly email: EmailService,
    @Inject(ENV) private readonly env: Env,
    private readonly plans: PlansService,
  ) {}

  async members(tenantId: string) {
    const rows = await this.prisma.forTenant(tenantId).tenantUser.findMany({
      where: { tenantId },
      select: { id: true, role: true, createdAt: true, user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({ membershipId: r.id, userId: r.user.id, name: r.user.name, email: r.user.email, role: r.role, joinedAt: r.createdAt }));
  }

  async invitations(tenantId: string) {
    return this.prisma.forTenant(tenantId).invitation.findMany({
      where: { tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async invite(t: TenantContext, inviterId: string, input: InviteInput, req: Request) {
    this.assertCanAssign(t.role, input.role);
    const db = this.prisma.forTenant(t.id);

    const existing = await db.tenantUser.findFirst({ where: { tenantId: t.id, user: { email: input.email } }, select: { id: true } });
    if (existing) throw new ConflictException('This person is already a member of the clinic');
    await this.plans.assertCanAddMember(t.id);

    const token = randomToken();
    // A new invite replaces any earlier open invite for the same email.
    await this.prisma.tenantTx(t.id, async (tx) => {
      await tx.invitation.updateMany({
        where: { tenantId: t.id, email: input.email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.invitation.create({
        data: {
          tenantId: t.id,
          email: input.email,
          role: input.role,
          tokenHash: hashToken(token),
          invitedById: inviterId,
          expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
        },
      });
    });

    const [clinic, inviter] = await Promise.all([
      db.tenant.findUniqueOrThrow({ where: { id: t.id }, select: { name: true } }),
      this.prisma.admin.user.findUniqueOrThrow({ where: { id: inviterId }, select: { name: true } }),
    ]);
    await this.email.send({
      to: input.email,
      subject: `You have been invited to join ${clinic.name}`,
      text:
        `${inviter.name} has invited you to join ${clinic.name} as ${input.role.toLowerCase()}.\n\n` +
        `To accept, open:\n\n${this.env.APP_URL}/invite?token=${token}\n\n` +
        `If you do not have an account yet, you can create one with this email address from that page. ` +
        `The invitation expires in ${INVITE_TTL_DAYS} days.`,
    });
    await this.audit.log({ action: 'team.invited', tenantId: t.id, actorUserId: inviterId, entityType: 'invitation', metadata: { role: input.role }, req });
    return { ok: true };
  }

  async revoke(t: TenantContext, userId: string, id: string, req: Request) {
    const res = await this.prisma.forTenant(t.id).invitation.updateMany({
      where: { tenantId: t.id, id, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Invitation not found');
    await this.audit.log({ action: 'team.invite_revoked', tenantId: t.id, actorUserId: userId, entityType: 'invitation', entityId: id, req });
  }

  /** What an invite link is for, so the page can show it before the person signs in. */
  async preview(token: string) {
    const inv = await this.findOpenInvite(token);
    return { clinicName: inv.tenant.name, email: inv.email, role: inv.role, expiresAt: inv.expiresAt };
  }

  /** Joins the clinic. The signed-in account's email must match the invited email. */
  async accept(userId: string, token: string, req: Request) {
    const inv = await this.findOpenInvite(token);
    const user = await this.prisma.admin.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    if (user.email.toLowerCase() !== inv.email.toLowerCase()) {
      throw new ForbiddenException({
        message: `This invitation is for ${inv.email}. Sign in with that email address to accept it.`,
        code: 'INVITE_EMAIL_MISMATCH',
      });
    }
    await this.prisma.admin.$transaction(async (tx) => {
      const claimed = await tx.invitation.updateMany({ where: { id: inv.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date() } });
      if (claimed.count === 0) throw new BadRequestException('This invitation is no longer valid');
      await tx.tenantUser.upsert({
        where: { tenantId_userId: { tenantId: inv.tenantId, userId } },
        create: { tenantId: inv.tenantId, userId, role: inv.role },
        update: {},
      });
    });
    await this.audit.log({ action: 'team.invite_accepted', tenantId: inv.tenantId, actorUserId: userId, entityType: 'invitation', entityId: inv.id, req });
    return { tenantId: inv.tenantId };
  }

  async changeRole(t: TenantContext, actorId: string, membershipId: string, role: TenantRole, req: Request) {
    const m = await this.getMembership(t.id, membershipId);
    if (m.role === 'OWNER') throw new ForbiddenException('The owner’s role cannot be changed');
    this.assertCanAssign(t.role, m.role);
    this.assertCanAssign(t.role, role);
    await this.prisma.forTenant(t.id).tenantUser.update({ where: { id: membershipId }, data: { role } });
    await this.audit.log({ action: 'team.role_changed', tenantId: t.id, actorUserId: actorId, entityType: 'membership', entityId: membershipId, metadata: { from: m.role, to: role }, req });
    return this.members(t.id);
  }

  async remove(t: TenantContext, actorId: string, membershipId: string, req: Request) {
    const m = await this.getMembership(t.id, membershipId);
    if (m.role === 'OWNER') throw new ForbiddenException('The clinic owner cannot be removed');
    if (m.userId !== actorId) this.assertCanAssign(t.role, m.role);
    await this.prisma.forTenant(t.id).tenantUser.delete({ where: { id: membershipId } });
    await this.audit.log({ action: 'team.member_removed', tenantId: t.id, actorUserId: actorId, entityType: 'membership', entityId: membershipId, req });
  }

  /** Owners manage everyone; admins manage doctors and staff only. */
  private assertCanAssign(actorRole: TenantRole, target: TenantRole) {
    const ok = actorRole === 'OWNER' ? target !== 'OWNER' : actorRole === 'ADMIN' ? target === 'DOCTOR' || target === 'STAFF' : false;
    if (!ok) throw new ForbiddenException('Your role does not allow this change');
  }

  private async getMembership(tenantId: string, id: string) {
    const m = await this.prisma.forTenant(tenantId).tenantUser.findFirst({ where: { tenantId, id }, select: { role: true, userId: true } });
    if (!m) throw new NotFoundException('Member not found');
    return m;
  }

  private async findOpenInvite(token: string) {
    const inv = await this.prisma.admin.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { id: true, tenantId: true, email: true, role: true, expiresAt: true, acceptedAt: true, revokedAt: true, tenant: { select: { name: true, status: true } } },
    });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date() || inv.tenant.status === 'SUSPENDED') {
      throw new BadRequestException('This invitation link is invalid or has expired. Ask the clinic to send a new one.');
    }
    return inv;
  }
}
