import { ForbiddenException, Global, Injectable, Module } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';

export const planFields = {
  id: true,
  code: true,
  name: true,
  priceMonthly: true,
  currency: true,
  maxDoctors: true,
  maxTeamMembers: true,
  maxConversationsPerMonth: true,
  isActive: true,
} as const;

const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/**
 * Plan limits. A clinic without a plan has no limits (pilots, early customers). Limits stop new
 * doctors/staff being added and pause the assistant for new conversations; they never delete data
 * or cancel appointments.
 */
@Injectable()
export class PlansService {
  constructor(private readonly prisma: PrismaService) {}

  async planOf(tenantId: string) {
    const t = await this.prisma.admin.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { plan: { select: planFields } } });
    return t.plan ? { ...t.plan, priceMonthly: Number(t.plan.priceMonthly) } : null;
  }

  async usage(tenantId: string) {
    const db = this.prisma.forTenant(tenantId);
    const doctors = await db.doctor.count({ where: { tenantId, deletedAt: null } });
    const members = await db.tenantUser.count({ where: { tenantId } });
    const pendingInvites = await db.invitation.count({ where: { tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } });
    const conversations = await db.conversation.count({ where: { tenantId, messages: { some: { direction: 'INBOUND', createdAt: { gte: monthStart() } } } } });
    return { doctors, teamMembers: members + pendingInvites, conversationsThisMonth: conversations };
  }

  private limitError(what: string, max: number) {
    return new ForbiddenException({ message: `Your plan allows ${max} ${what}. Contact us to upgrade your plan.`, code: 'PLAN_LIMIT' });
  }

  async assertCanAddDoctor(tenantId: string) {
    const plan = await this.planOf(tenantId);
    if (plan?.maxDoctors == null) return;
    if ((await this.usage(tenantId)).doctors >= plan.maxDoctors) throw this.limitError(plan.maxDoctors === 1 ? 'doctor' : 'doctors', plan.maxDoctors);
  }

  async assertCanAddMember(tenantId: string) {
    const plan = await this.planOf(tenantId);
    if (plan?.maxTeamMembers == null) return;
    if ((await this.usage(tenantId)).teamMembers >= plan.maxTeamMembers) throw this.limitError('team members (including pending invitations)', plan.maxTeamMembers);
  }

  /**
   * True when this month's conversation allowance is used up and this conversation is a new one
   * this month (conversations already under way keep being answered).
   */
  async conversationOverLimit(tenantId: string, conversationId: string) {
    const plan = await this.planOf(tenantId);
    if (plan?.maxConversationsPerMonth == null) return false;
    const db = this.prisma.forTenant(tenantId);
    const earlier = await db.message.count({ where: { tenantId, conversationId, senderType: 'AI', createdAt: { gte: monthStart() } } });
    if (earlier) return false;
    return (await this.usage(tenantId)).conversationsThisMonth > plan.maxConversationsPerMonth;
  }
}

@Global()
@Module({ providers: [PlansService], exports: [PlansService] })
export class PlansModule {}
