import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { MessagingService, windowState } from '../whatsapp/messaging.service.js';
import { StaffAlertsService } from './staff-alerts.service.js';

/** Why a chat needs staff (kept for the assistant review page). */
export interface Handover {
  kind: string;
  reason: string;
  urgent?: boolean;
}

export type InboxFilter = 'all' | 'attention' | 'human' | 'ai' | 'closed';

const listSelect = {
  id: true,
  status: true,
  mode: true,
  needsAttention: true,
  attentionReason: true,
  unreadCount: true,
  lastMessageAt: true,
  lastInboundAt: true,
  lastMessagePreview: true,
  assignedUserId: true,
  patient: { select: { id: true, name: true, phone: true, optedOutAt: true } },
} as const satisfies Prisma.ConversationSelect;

const messageSelect = {
  id: true,
  reviewVerdict: true,
  reviewNote: true,
  direction: true,
  type: true,
  body: true,
  payload: true,
  status: true,
  senderType: true,
  senderUserId: true,
  errorMessage: true,
  createdAt: true,
} as const satisfies Prisma.MessageSelect;

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: MessagingService,
    private readonly alerts: StaffAlertsService,
  ) {}

  async list(tenantId: string, filter: InboxFilter, search?: string) {
    const where: Prisma.ConversationWhereInput = { tenantId };
    if (filter === 'closed') where.status = 'CLOSED';
    else {
      where.status = 'OPEN';
      if (filter === 'attention') where.needsAttention = true;
      if (filter === 'human') where.mode = 'HUMAN';
      if (filter === 'ai') where.mode = 'AI';
    }
    const q = search?.trim();
    if (q) {
      const digits = q.replace(/\D/g, '');
      where.patient = { OR: [{ name: { contains: q, mode: 'insensitive' } }, ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : [])] };
    }
    const db = this.prisma.forTenant(tenantId);
    const [items, counts] = await Promise.all([
      db.conversation.findMany({ where, select: listSelect, orderBy: { lastMessageAt: 'desc' }, take: 200 }),
      db.conversation.groupBy({ by: ['needsAttention'], where: { tenantId, status: 'OPEN' }, _count: true, _sum: { unreadCount: true } }),
    ]);
    const attention = counts.find((c) => c.needsAttention)?._count ?? 0;
    const unread = counts.reduce((n, c) => n + (c._sum.unreadCount ?? 0), 0);
    return { items: items.map((c) => ({ ...c, window: windowState(c.lastInboundAt) })), counts: { attention, unread } };
  }

  async get(tenantId: string, id: string, before?: Date) {
    const db = this.prisma.forTenant(tenantId);
    const c = await db.conversation.findFirst({ where: { tenantId, id }, select: listSelect });
    if (!c) throw new NotFoundException('Conversation not found');
    const messages = await db.message.findMany({
      where: { tenantId, conversationId: id, ...(before ? { createdAt: { lt: before } } : {}) },
      select: messageSelect,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const [account, upcoming] = await Promise.all([
      db.whatsAppAccount.findFirst({ where: { tenantId }, select: { provider: true, status: true } }),
      db.appointment.findMany({
        where: { tenantId, patient: { OR: [{ id: c.patient.id }, { contactId: c.patient.id }] }, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gte: new Date() } },
        select: { id: true, startsAt: true, status: true, doctor: { select: { name: true } }, patient: { select: { id: true, name: true } } },
        orderBy: { startsAt: 'asc' },
        take: 5,
      }),
    ]);
    return { ...c, window: windowState(c.lastInboundAt), messages: messages.reverse(), hasMore: messages.length === 100, account, upcoming };
  }

  async markRead(tenantId: string, id: string) {
    await this.ensure(tenantId, id);
    await this.prisma.forTenant(tenantId).conversation.update({ where: { id }, data: { unreadCount: 0 } });
  }

  /** Staff reply. Replying takes the conversation over from the AI until staff hand it back. */
  async reply(tenantId: string, userId: string, id: string, text: string) {
    await this.ensure(tenantId, id);
    const msg = await this.messaging.send(tenantId, id, { type: 'text', text }, { type: 'STAFF', userId });
    await this.prisma.forTenant(tenantId).conversation.update({
      where: { id },
      data: { mode: 'HUMAN', assignedUserId: userId, needsAttention: false, attentionReason: null, unreadCount: 0, handedOverAt: new Date() },
    });
    return msg;
  }

  async takeOver(tenantId: string, userId: string, id: string) {
    await this.ensure(tenantId, id);
    return this.prisma.forTenant(tenantId).conversation.update({ where: { id }, data: { mode: 'HUMAN', assignedUserId: userId, handedOverAt: new Date() }, select: listSelect });
  }

  async handBack(tenantId: string, id: string) {
    await this.ensure(tenantId, id);
    return this.prisma.forTenant(tenantId).conversation.update({
      where: { id },
      data: { mode: 'AI', assignedUserId: null, needsAttention: false, attentionReason: null, handedOverAt: null },
      select: listSelect,
    });
  }

  async resolve(tenantId: string, id: string) {
    await this.ensure(tenantId, id);
    return this.prisma.forTenant(tenantId).conversation.update({ where: { id }, data: { needsAttention: false, attentionReason: null }, select: listSelect });
  }

  async setStatus(tenantId: string, id: string, status: 'OPEN' | 'CLOSED') {
    await this.ensure(tenantId, id);
    if (status === 'CLOSED') {
      return this.prisma.forTenant(tenantId).conversation.update({
        where: { id },
        data: { status, needsAttention: false, attentionReason: null, unreadCount: 0, mode: 'AI', assignedUserId: null, handedOverAt: null },
        select: listSelect,
      });
    }
    return this.prisma.forTenant(tenantId).conversation.update({ where: { id }, data: { status }, select: listSelect });
  }

  /**
   * Flags a conversation for staff without stopping the assistant (e.g. a voice note it could not
   * hear), records why, and alerts staff.
   */
  async flag(tenantId: string, id: string, reason: string, kind = 'ASSISTANT') {
    await this.prisma.forTenant(tenantId).conversation.update({ where: { id }, data: { needsAttention: true, attentionReason: reason.slice(0, 300) } });
    await this.record(tenantId, id, { kind, reason });
    await this.alerts.notify(tenantId, id, reason);
  }

  /** Hands the chat to staff: the assistant stays quiet until staff hand it back (or the idle limit passes). */
  async escalate(tenantId: string, id: string, h: Handover) {
    const reason = `${h.urgent ? 'URGENT: ' : ''}${h.reason}`.slice(0, 300);
    await this.prisma.forTenant(tenantId).conversation.update({
      where: { id },
      data: { mode: 'HUMAN', needsAttention: true, attentionReason: reason, handedOverAt: new Date(), assignedUserId: null },
    });
    await this.record(tenantId, id, h);
    await this.alerts.notify(tenantId, id, reason, !!h.urgent);
  }

  /** Alerts staff about a new message in a chat they are handling (throttled). */
  async nudge(tenantId: string, id: string) {
    await this.alerts.notify(tenantId, id, 'New patient message in a chat staff are handling');
  }

  private record(tenantId: string, conversationId: string, h: Handover) {
    return this.prisma.forTenant(tenantId).handoverEvent.create({ data: { tenantId, conversationId, kind: h.kind, reason: h.reason.slice(0, 300), urgent: !!h.urgent } });
  }

  /** Staff verdict on one assistant reply (for reviewing the assistant). */
  async review(tenantId: string, userId: string, conversationId: string, messageId: string, verdict: 'GOOD' | 'WRONG' | null, note?: string) {
    const db = this.prisma.forTenant(tenantId);
    const m = await db.message.findFirst({ where: { tenantId, id: messageId, conversationId, senderType: 'AI' }, select: { id: true } });
    if (!m) throw new NotFoundException('Assistant message not found');
    return db.message.update({
      where: { id: messageId },
      data: { reviewVerdict: verdict, reviewNote: verdict ? note?.trim().slice(0, 1000) || null : null, reviewedByUserId: verdict ? userId : null, reviewedAt: verdict ? new Date() : null },
      select: { id: true, reviewVerdict: true, reviewNote: true },
    });
  }

  /** Counts for the dashboard's alert badge and notifications. */
  async summary(tenantId: string) {
    const db = this.prisma.forTenant(tenantId);
    const [attention, urgent, latest] = await Promise.all([
      db.conversation.count({ where: { tenantId, status: 'OPEN', needsAttention: true } }),
      db.conversation.count({ where: { tenantId, status: 'OPEN', needsAttention: true, attentionReason: { startsWith: 'URGENT' } } }),
      db.conversation.findFirst({
        where: { tenantId, status: 'OPEN', needsAttention: true },
        orderBy: { updatedAt: 'desc' },
        select: { id: true, updatedAt: true, attentionReason: true, patient: { select: { name: true } } },
      }),
    ]);
    return { attention, urgent, latest };
  }

  private async ensure(tenantId: string, id: string) {
    const c = await this.prisma.forTenant(tenantId).conversation.findFirst({ where: { tenantId, id }, select: { id: true } });
    if (!c) throw new NotFoundException('Conversation not found');
    if (!id) throw new BadRequestException();
  }
}
