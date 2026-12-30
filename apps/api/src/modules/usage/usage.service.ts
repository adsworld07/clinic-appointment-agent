import { Injectable } from '@nestjs/common';
import { addDays, localDate } from '@clinic/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';

export interface Period {
  from: Date;
  to: Date;
}

/** "2026-12" → the calendar month in UTC; default is the current month. */
export function monthPeriod(month?: string, now = new Date()): Period & { month: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(month ?? '');
  const y = m ? Number(m[1]) : now.getUTCFullYear();
  const mo = m ? Number(m[2]) - 1 : now.getUTCMonth();
  const from = new Date(Date.UTC(y, mo, 1));
  const to = new Date(Date.UTC(y, mo + 1, 1));
  return { from, to, month: `${y}-${String(mo + 1).padStart(2, '0')}` };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Usage and estimated cost per clinic. Counts come from stored messages (Meta's own pricing
 * fields on each delivered message) and AI usage logs; prices come from the platform rate card.
 * A missing price is reported as missing, never guessed.
 */
@Injectable()
export class UsageService {
  constructor(private readonly prisma: PrismaService) {}

  async rates() {
    const rows = await this.prisma.admin.rateCard.findMany({ orderBy: { key: 'asc' } });
    return rows.map((r) => ({ key: r.key, label: r.label, unitPrice: Number(r.unitPrice), currency: r.currency, updatedAt: r.updatedAt }));
  }

  async forTenant(tenantId: string, p: Period) {
    const db = this.prisma.forTenant(tenantId);
    const range = { gte: p.from, lt: p.to };
    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { country: true } });
    const byDir = await db.message.groupBy({ by: ['direction', 'senderType'], where: { tenantId, createdAt: range }, _count: { _all: true } });
    const billable = await db.message.groupBy({
      by: ['pricingCategory'],
      where: { tenantId, createdAt: range, direction: 'OUTBOUND', billable: true, status: { not: 'FAILED' } },
      _count: { _all: true },
    });
    const templates = await db.message.count({ where: { tenantId, createdAt: range, type: 'template', status: { not: 'FAILED' } } });
    const ai = await db.aiUsageLog.groupBy({ by: ['provider', 'model'], where: { tenantId, createdAt: range }, _sum: { inputTokens: true, outputTokens: true }, _count: { _all: true } });
    const conversations = await db.conversation.count({ where: { tenantId, messages: { some: { createdAt: range } } } });

    const count = (dir: string, sender?: string) => byDir.filter((r) => r.direction === dir && (!sender || r.senderType === sender)).reduce((a, r) => a + r._count._all, 0);
    const rates = new Map((await this.rates()).map((r) => [r.key, r]));
    const missing: string[] = [];
    let currency = 'INR';
    const price = (key: string) => {
      const r = rates.get(key);
      if (!r) missing.push(key);
      else currency = r.currency;
      return r?.unitPrice ?? null;
    };

    const whatsapp = billable.map((b) => {
      const category = (b.pricingCategory ?? 'unknown').toLowerCase();
      const unit = price(`whatsapp:${category}:${tenant.country}`);
      return { category, messages: b._count._all, unitPrice: unit, cost: unit == null ? null : round2(unit * b._count._all) };
    });
    const aiRows = ai.map((a) => {
      const input = a._sum.inputTokens ?? 0;
      const output = a._sum.outputTokens ?? 0;
      const pin = price(`ai:${a.model}:input`);
      const pout = price(`ai:${a.model}:output`);
      return { provider: a.provider, model: a.model, calls: a._count._all, inputTokens: input, outputTokens: output, cost: pin == null || pout == null ? null : round2((input * pin + output * pout) / 1e6) };
    });
    const parts = [...whatsapp.map((w) => w.cost), ...aiRows.map((a) => a.cost)];
    return {
      period: { from: p.from, to: p.to },
      conversations,
      messages: { inbound: count('INBOUND'), outbound: count('OUTBOUND'), byAssistant: count('OUTBOUND', 'AI'), byStaff: count('OUTBOUND', 'STAFF'), automated: count('OUTBOUND', 'SYSTEM'), templates },
      whatsapp,
      ai: aiRows,
      estimatedCost: { total: round2(parts.reduce<number>((a, c) => a + (c ?? 0), 0)), currency, complete: parts.every((c) => c != null), missingRates: [...new Set(missing)] },
    };
  }

  /** Clinic analytics for the last `days` days, in the clinic's time zone. */
  async analytics(tenantId: string, days: number, now = new Date()) {
    const db = this.prisma.forTenant(tenantId);
    const t = await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
    const tz = t.timezone;
    const today = localDate(now, tz);
    const first = addDays(today, -(days - 1));
    const since = new Date(now.getTime() - (days + 1) * 86400_000);
    const inRange = (d: Date) => localDate(d, tz) >= first;

    const booked = (await db.appointment.findMany({ where: { tenantId, createdAt: { gte: since } }, select: { createdAt: true, source: true } })).filter((a) => inRange(a.createdAt));
    const visits = (
      await db.appointment.findMany({ where: { tenantId, startsAt: { gte: since, lte: now } }, select: { startsAt: true, status: true } })
    ).filter((a) => inRange(a.startsAt));
    const inbound = (await db.message.findMany({ where: { tenantId, direction: 'INBOUND', createdAt: { gte: since } }, select: { createdAt: true, conversationId: true } })).filter((m) => inRange(m.createdAt));
    const replies = (await db.message.findMany({ where: { tenantId, senderType: { in: ['STAFF', 'AI'] }, createdAt: { gte: since } }, select: { conversationId: true, createdAt: true, senderType: true } })).filter((m) =>
      inRange(m.createdAt),
    );
    const staffConvos = new Set(replies.filter((m) => m.senderType === 'STAFF').map((m) => m.conversationId));
    const aiConvos = new Set(replies.filter((m) => m.senderType === 'AI').map((m) => m.conversationId));
    const notif = await db.appointmentNotification.groupBy({ by: ['status'], where: { tenantId, createdAt: { gte: since } }, _count: { _all: true } });

    const series = Array.from({ length: days }, (_, i) => ({ date: addDays(first, i), byAssistant: 0, byStaff: 0, patientMessages: 0 }));
    const idx = new Map(series.map((s, i) => [s.date, i]));
    for (const a of booked) {
      const s = series[idx.get(localDate(a.createdAt, tz))!];
      if (!s) continue;
      if (a.source === 'WHATSAPP_AI') s.byAssistant++;
      else s.byStaff++;
    }
    const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, messages: 0 }));
    const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' });
    for (const m of inbound) {
      const s = series[idx.get(localDate(m.createdAt, tz))!];
      if (s) s.patientMessages++;
      hours[Number(hourFmt.format(m.createdAt)) % 24]!.messages++;
    }
    const chats = new Set(inbound.map((m) => m.conversationId));
    const handledByAssistant = [...chats].filter((c) => aiConvos.has(c) && !staffConvos.has(c)).length;
    const staffInvolved = [...chats].filter((c) => staffConvos.has(c)).length;
    const outcome = (s: string) => visits.filter((v) => v.status === s).length;
    const n = (s: string) => notif.find((r) => r.status === s)?._count._all ?? 0;

    return {
      days,
      timezone: tz,
      totals: {
        booked: booked.length,
        bookedByAssistant: booked.filter((b) => b.source === 'WHATSAPP_AI').length,
        conversations: chats.size,
        handledByAssistant,
        staffInvolved,
        unanswered: chats.size - handledByAssistant - staffInvolved,
      },
      visits: { completed: outcome('COMPLETED'), noShow: outcome('NO_SHOW'), cancelled: outcome('CANCELLED'), confirmedNotRecorded: outcome('CONFIRMED') },
      notifications: { sent: n('SENT'), skipped: n('SKIPPED'), failed: n('FAILED') },
      series,
      busiestHours: hours,
    };
  }
}
