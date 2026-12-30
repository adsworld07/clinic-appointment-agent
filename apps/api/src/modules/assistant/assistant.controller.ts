import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  addDays,
  aiSettingsSchema,
  assistantNoticeSchema,
  knowledgeItemSchema,
  knowledgeItemUpdateSchema,
  localDate,
  sandboxSchema,
  zonedToUtc,
  type AiSettingsInput,
  type AssistantNoticeInput,
  type KnowledgeItemInput,
  type KnowledgeItemUpdateInput,
} from '@clinic/shared';
import { ClinicRoute, CurrentTenant, CurrentUser, type AuthUser, type TenantContext } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { AgentService } from './agent.service.js';
import { LlmService } from './llm/llm.service.js';
import { ToolExecutor, type PendingAction } from './tools.js';
import type { ChatItem } from './llm/types.js';

const idParam = { schema: z.uuid() };
const knowledgeFields = { id: true, category: true, title: true, content: true, isPublished: true, updatedAt: true } as const;

@ApiTags('assistant')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('assistant')
export class AssistantController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly agent: AgentService,
    private readonly llm: LlmService,
    private readonly tools: ToolExecutor,
  ) {}

  @Get('settings')
  @ClinicRoute()
  async getSettings(@CurrentTenant() t: TenantContext) {
    const s = await this.agent.settings(t.id);
    return { ...s, engine: { provider: this.llm.provider.name, model: this.llm.model, paid: this.llm.provider.paid } };
  }

  @Put('settings')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(aiSettingsSchema)
  async putSettings(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: aiSettingsSchema }) body: AiSettingsInput, @Req() req: Request) {
    const data = { ...body, greeting: body.greeting ?? null, extraInstructions: body.extraInstructions ?? null };
    const s = await this.prisma.forTenant(t.id).aiSettings.upsert({ where: { tenantId: t.id }, create: { tenantId: t.id, ...data }, update: data });
    await this.audit.log({ action: body.enabled ? 'assistant.settings_saved_enabled' : 'assistant.settings_saved_disabled', tenantId: t.id, actorUserId: u.id, entityType: 'ai_settings', entityId: s.id, req });
    return this.getSettings(t);
  }

  /** Today's notice for patients (e.g. a doctor running late). The assistant mentions it when relevant. */
  @Put('notice')
  @ClinicRoute('OWNER', 'ADMIN', 'STAFF')
  @ZodApiBody(assistantNoticeSchema)
  async putNotice(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: assistantNoticeSchema }) body: AssistantNoticeInput, @Req() req: Request) {
    const notice = body.notice?.trim() || null;
    const today = localDate(new Date(), t.timezone);
    const until = notice ? (body.hours ? new Date(Date.now() + body.hours * 3600_000) : zonedToUtc(addDays(today, 1), '00:00', t.timezone)) : null;
    await this.prisma.forTenant(t.id).aiSettings.upsert({ where: { tenantId: t.id }, create: { tenantId: t.id, notice, noticeUntil: until }, update: { notice, noticeUntil: until } });
    await this.audit.log({ action: notice ? 'assistant.notice_set' : 'assistant.notice_cleared', tenantId: t.id, actorUserId: u.id, entityType: 'ai_settings', entityId: t.id, req });
    return this.getSettings(t);
  }

  /**
   * How the assistant did on one day: chats it handled alone, bookings, why chats went to staff,
   * a sample of chats to read, and replies staff marked wrong.
   */
  @Get('review')
  @ClinicRoute()
  async review(@CurrentTenant() t: TenantContext, @Query('date', { schema: z.iso.date().optional() }) dateArg?: string) {
    const db = this.prisma.forTenant(t.id);
    const date = dateArg ?? localDate(new Date(), t.timezone);
    const from = zonedToUtc(date, '00:00', t.timezone);
    const to = zonedToUtc(addDays(date, 1), '00:00', t.timezone);
    const range = { gte: from, lt: to };

    const aiConvos = await db.message.groupBy({ by: ['conversationId'], where: { tenantId: t.id, senderType: 'AI', createdAt: range }, _count: true });
    const ids = aiConvos.map((c) => c.conversationId);
    const [staffTouched, handovers, aiBookings, staffBookings, flagged] = await Promise.all([
      db.message.groupBy({ by: ['conversationId'], where: { tenantId: t.id, conversationId: { in: ids }, senderType: 'STAFF', createdAt: range } }),
      db.handoverEvent.findMany({
        where: { tenantId: t.id, createdAt: range },
        select: { id: true, kind: true, reason: true, urgent: true, createdAt: true, conversationId: true, conversation: { select: { patient: { select: { name: true, phone: true } } } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      db.appointmentEvent.count({ where: { tenantId: t.id, type: 'booked', actorType: 'AI', createdAt: range } }),
      db.appointmentEvent.count({ where: { tenantId: t.id, type: 'booked', actorType: 'STAFF', createdAt: range } }),
      db.message.findMany({
        where: { tenantId: t.id, reviewVerdict: 'WRONG', reviewedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
        select: { id: true, body: true, reviewNote: true, reviewedAt: true, conversationId: true },
        orderBy: { reviewedAt: 'desc' },
        take: 50,
      }),
    ]);
    const handedOver = new Set([...staffTouched.map((c) => c.conversationId), ...handovers.map((h) => h.conversationId)]);
    const byKind: Record<string, number> = {};
    for (const h of handovers) byKind[h.kind] = (byKind[h.kind] ?? 0) + 1;

    // A sample to read: up to 10 chats, those not yet reviewed first.
    const sampleIds = [...ids].sort(() => Math.random() - 0.5).slice(0, 30);
    const sampleRows = await db.conversation.findMany({
      where: { tenantId: t.id, id: { in: sampleIds } },
      select: { id: true, mode: true, lastMessagePreview: true, lastMessageAt: true, patient: { select: { name: true, phone: true } }, messages: { where: { senderType: 'AI', reviewVerdict: { not: null } }, select: { id: true }, take: 1 } },
    });
    const sample = sampleRows
      .map(({ messages, ...c }) => ({ ...c, reviewed: messages.length > 0, aiMessages: aiConvos.find((a) => a.conversationId === c.id)?._count ?? 0, handedOver: handedOver.has(c.id) }))
      .sort((a, b) => Number(a.reviewed) - Number(b.reviewed))
      .slice(0, 10);

    return {
      date,
      conversations: ids.length,
      handledWithoutStaff: ids.filter((id) => !handedOver.has(id)).length,
      bookings: { assistant: aiBookings, staff: staffBookings },
      handovers: { total: handovers.length, byKind, recent: handovers.slice(0, 30) },
      sample,
      flagged,
    };
  }

  /** Try the assistant without WhatsApp. Reads real clinic data but never changes anything. */
  @Post('sandbox')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } }) // each try may call a paid AI model
  @ClinicRoute()
  @ZodApiBody(sandboxSchema)
  async sandbox(@CurrentTenant() t: TenantContext, @Body({ schema: sandboxSchema }) body: z.infer<typeof sandboxSchema>) {
    const history: ChatItem[] = body.messages.map((m) => (m.role === 'patient' ? { role: 'user', text: m.text } : { role: 'assistant', text: m.text }));
    const pending = body.pending && typeof body.pending === 'object' ? (body.pending as PendingAction) : null;
    return this.agent.run({ history, ctx: { tenantId: t.id, patientId: null, patientName: 'Test patient', timeZone: t.timezone, dryRun: true }, pending, purpose: 'sandbox' });
  }

  // ── Knowledge base ──

  @Get('knowledge')
  @ClinicRoute()
  listKnowledge(@CurrentTenant() t: TenantContext) {
    return this.prisma.forTenant(t.id).knowledgeItem.findMany({ where: { tenantId: t.id }, select: knowledgeFields, orderBy: [{ category: 'asc' }, { title: 'asc' }] });
  }

  @Get('knowledge/search')
  @ClinicRoute()
  searchKnowledge(@CurrentTenant() t: TenantContext, @Query('q', { schema: z.string().min(1).max(300) }) q: string) {
    return this.tools.searchKnowledge(t.id, q);
  }

  @Post('knowledge')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(knowledgeItemSchema)
  async createKnowledge(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: knowledgeItemSchema }) body: KnowledgeItemInput, @Req() req: Request) {
    const k = await this.prisma.forTenant(t.id).knowledgeItem.create({ data: { tenantId: t.id, ...body }, select: knowledgeFields });
    await this.audit.log({ action: 'knowledge.created', tenantId: t.id, actorUserId: u.id, entityType: 'knowledge_item', entityId: k.id, req });
    return k;
  }

  @Patch('knowledge/:id')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(knowledgeItemUpdateSchema)
  async updateKnowledge(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Body({ schema: knowledgeItemUpdateSchema }) body: KnowledgeItemUpdateInput,
    @Req() req: Request,
  ) {
    const db = this.prisma.forTenant(t.id);
    const r = await db.knowledgeItem.updateMany({ where: { tenantId: t.id, id }, data: body });
    if (!r.count) throw new NotFoundException();
    await this.audit.log({ action: 'knowledge.updated', tenantId: t.id, actorUserId: u.id, entityType: 'knowledge_item', entityId: id, req });
    return db.knowledgeItem.findFirstOrThrow({ where: { tenantId: t.id, id }, select: knowledgeFields });
  }

  @Delete('knowledge/:id')
  @HttpCode(204)
  @ClinicRoute('OWNER', 'ADMIN')
  async deleteKnowledge(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Req() req: Request) {
    const r = await this.prisma.forTenant(t.id).knowledgeItem.deleteMany({ where: { tenantId: t.id, id } });
    if (!r.count) throw new NotFoundException();
    await this.audit.log({ action: 'knowledge.deleted', tenantId: t.id, actorUserId: u.id, entityType: 'knowledge_item', entityId: id, req });
  }
}
