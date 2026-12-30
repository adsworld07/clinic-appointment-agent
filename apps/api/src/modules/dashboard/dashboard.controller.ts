import { Controller, Get, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { ClinicRoute, CurrentTenant, type TenantContext } from '../../common/auth/request-context.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { addDays, localDate, zonedToUtc } from '@clinic/shared';

/**
 * Overview numbers for the clinic dashboard. Every number comes from real database rows.
 * Appointment, conversation and usage metrics are added in the phases that create that data;
 * until then they are reported as `null` (not built yet) rather than invented.
 */
@ApiTags('dashboard')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('overview')
  @ClinicRoute()
  async overview(@CurrentTenant() t: TenantContext) {
    const db = this.prisma.forTenant(t.id);
    const [tenant, doctorsTotal, doctorsBookable, hoursRows, doctorsWithSchedule] = await Promise.all([
      db.tenant.findUniqueOrThrow({ where: { id: t.id }, select: { name: true, status: true, onboardingStep: true, timezone: true } }),
      db.doctor.count({ where: { tenantId: t.id, deletedAt: null } }),
      db.doctor.count({ where: { tenantId: t.id, deletedAt: null, isBookable: true } }),
      db.clinicHours.count({ where: { tenantId: t.id } }),
      db.doctor.count({ where: { tenantId: t.id, deletedAt: null, availability: { some: {} } } }),
    ]);
    return {
      clinic: tenant,
      doctors: { total: doctorsTotal, bookable: doctorsBookable, withSchedule: doctorsWithSchedule },
      setup: {
        hoursConfigured: hoursRows > 0,
        whatsappConnected: !!(await db.whatsAppAccount.findFirst({ where: { tenantId: t.id, status: 'CONNECTED' }, select: { id: true } })),
        knowledgeItems: await db.knowledgeItem.count({ where: { tenantId: t.id, isPublished: true } }),
        assistantEnabled: !!(await db.aiSettings.findFirst({ where: { tenantId: t.id, enabled: true }, select: { id: true } })),
      },
      appointments: await this.appointmentStats(t.id, tenant.timezone),
      conversations: await this.conversationStats(t.id, tenant.timezone),
      usage: await this.monthUsage(t.id),
    };
  }

  /** Conversations and reminders this calendar month (UTC). */
  private async monthUsage(tenantId: string) {
    const db = this.prisma.forTenant(tenantId);
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const conversations = await db.conversation.count({ where: { tenantId, messages: { some: { createdAt: { gte: from } } } } });
    const remindersSent = await db.appointmentNotification.count({ where: { tenantId, status: 'SENT', createdAt: { gte: from } } });
    const assistantMessages = await db.message.count({ where: { tenantId, senderType: 'AI', createdAt: { gte: from } } });
    return { conversations, remindersSent, assistantMessages };
  }

  /**
   * Appointment numbers in the clinic's own time zone: today, the coming week, items waiting
   * for staff, and a 30-day daily series (past 23 days + next 7) for the chart.
   */
  private async conversationStats(tenantId: string, tz: string) {
    const db = this.prisma.forTenant(tenantId);
    const since = zonedToUtc(localDate(new Date(), tz), '00:00', tz);
    const [open, attention, inboundToday] = await Promise.all([
      db.conversation.count({ where: { tenantId, status: 'OPEN' } }),
      db.conversation.count({ where: { tenantId, status: 'OPEN', needsAttention: true } }),
      db.message.count({ where: { tenantId, direction: 'INBOUND', createdAt: { gte: since } } }),
    ]);
    return { open, attention, inboundToday };
  }

  private async appointmentStats(tenantId: string, tz: string) {
    const db = this.prisma.forTenant(tenantId);
    const today = localDate(new Date(), tz);
    const at = (d: string) => zonedToUtc(d, '00:00', tz);
    const seriesStart = addDays(today, -23);
    const seriesEnd = addDays(today, 7);
    const [todayCount, leftToday, next7, pending, rows] = await Promise.all([
      db.appointment.count({ where: { tenantId, status: { notIn: ['CANCELLED', 'RESCHEDULED'] }, startsAt: { gte: at(today), lt: at(addDays(today, 1)) } } }),
      db.appointment.count({ where: { tenantId, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gte: new Date(), lt: at(addDays(today, 1)) } } }),
      db.appointment.count({ where: { tenantId, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gte: new Date(), lt: at(addDays(today, 8)) } } }),
      db.appointment.count({ where: { tenantId, status: 'PENDING', startsAt: { gte: new Date() } } }),
      db.appointment.findMany({
        where: { tenantId, startsAt: { gte: at(seriesStart), lt: at(seriesEnd) }, status: { not: 'RESCHEDULED' } },
        select: { startsAt: true, status: true, source: true },
      }),
    ]);
    const days = new Map<string, { date: string; booked: number; completed: number; cancelled: number; noShow: number; viaWhatsApp: number }>();
    for (let d = seriesStart; d < seriesEnd; d = addDays(d, 1)) days.set(d, { date: d, booked: 0, completed: 0, cancelled: 0, noShow: 0, viaWhatsApp: 0 });
    const past = { completed: 0, noShow: 0 };
    for (const r of rows) {
      const day = days.get(localDate(r.startsAt, tz));
      if (!day) continue;
      if (r.status === 'CANCELLED') day.cancelled++;
      else day.booked++;
      if (r.status === 'COMPLETED') {
        day.completed++;
        past.completed++;
      }
      if (r.status === 'NO_SHOW') {
        day.noShow++;
        past.noShow++;
      }
      if (r.source === 'WHATSAPP_AI' && r.status !== 'CANCELLED') day.viaWhatsApp++;
    }
    const outcomes = past.completed + past.noShow;
    return {
      today: todayCount,
      leftToday,
      next7Days: next7,
      pendingApproval: pending,
      noShowRate: outcomes ? Math.round((past.noShow / outcomes) * 1000) / 10 : null,
      series: [...days.values()],
    };
  }
}

@Module({ controllers: [DashboardController] })
export class DashboardModule {}
