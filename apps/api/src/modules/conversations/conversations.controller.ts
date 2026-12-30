import { Body, Controller, Get, Global, HttpCode, Module, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { MediaService, type MediaRef } from '../whatsapp/media.service.js';
import { StaffAlertsService } from './staff-alerts.service.js';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ConversationsService } from './conversations.service.js';
import { ClinicRoute, CurrentTenant, CurrentUser, type AuthUser, type TenantContext } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';

const idParam = { schema: z.uuid() };
const listQuery = z.object({
  filter: z.enum(['all', 'attention', 'human', 'ai', 'closed']).default('all'),
  search: z.string().max(100).optional(),
});
const getQuery = z.object({ before: z.iso.datetime({ offset: true }).optional() });
const replySchema = z.object({ text: z.string().trim().min(1, 'Type a message').max(4000) });
const statusSchema = z.object({ status: z.enum(['OPEN', 'CLOSED']) });
const reviewSchema = z.object({ verdict: z.enum(['GOOD', 'WRONG']).nullable(), note: z.string().max(1000).optional() });

@ApiTags('conversations')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('conversations')
export class ConversationsController {
  constructor(
    private readonly convos: ConversationsService,
    private readonly prisma: PrismaService,
    private readonly mediaFiles: MediaService,
  ) {}

  @Get()
  @ClinicRoute()
  list(@CurrentTenant() t: TenantContext, @Query({ schema: listQuery }) q: z.infer<typeof listQuery>) {
    return this.convos.list(t.id, q.filter, q.search);
  }

  @Get('summary')
  @ClinicRoute()
  summary(@CurrentTenant() t: TenantContext) {
    return this.convos.summary(t.id);
  }

  @Get(':id')
  @ClinicRoute()
  get(@CurrentTenant() t: TenantContext, @Param('id', idParam) id: string, @Query({ schema: getQuery }) q: z.infer<typeof getQuery>) {
    return this.convos.get(t.id, id, q.before ? new Date(q.before) : undefined);
  }

  @Post(':id/read')
  @HttpCode(204)
  @ClinicRoute()
  async read(@CurrentTenant() t: TenantContext, @Param('id', idParam) id: string) {
    await this.convos.markRead(t.id, id);
  }

  @Post(':id/messages')
  @ClinicRoute()
  @ZodApiBody(replySchema)
  reply(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string, @Body({ schema: replySchema }) body: z.infer<typeof replySchema>) {
    return this.convos.reply(t.id, u.id, id, body.text);
  }

  @Post(':id/takeover')
  @HttpCode(200)
  @ClinicRoute()
  takeOver(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id', idParam) id: string) {
    return this.convos.takeOver(t.id, u.id, id);
  }

  @Post(':id/handback')
  @HttpCode(200)
  @ClinicRoute()
  handBack(@CurrentTenant() t: TenantContext, @Param('id', idParam) id: string) {
    return this.convos.handBack(t.id, id);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @ClinicRoute()
  resolve(@CurrentTenant() t: TenantContext, @Param('id', idParam) id: string) {
    return this.convos.resolve(t.id, id);
  }

  @Post(':id/messages/:messageId/review')
  @HttpCode(200)
  @ClinicRoute()
  @ZodApiBody(reviewSchema)
  review(
    @CurrentTenant() t: TenantContext,
    @CurrentUser() u: AuthUser,
    @Param('id', idParam) id: string,
    @Param('messageId', idParam) messageId: string,
    @Body({ schema: reviewSchema }) body: z.infer<typeof reviewSchema>,
  ) {
    return this.convos.review(t.id, u.id, id, messageId, body.verdict, body.note);
  }

  /** A patient's photo, document or voice note, fetched from WhatsApp. */
  @Get(':id/messages/:messageId/media')
  @ClinicRoute()
  async media(@CurrentTenant() t: TenantContext, @Param('id', idParam) id: string, @Param('messageId', idParam) messageId: string, @Res() res: Response) {
    const m = await this.prisma.forTenant(t.id).message.findFirst({ where: { tenantId: t.id, id: messageId, conversationId: id, direction: 'INBOUND' }, select: { payload: true } });
    const ref = (m?.payload as { media?: MediaRef } | null)?.media;
    if (!ref) throw new NotFoundException('This message has no file');
    const file = await this.mediaFiles.download(t.id, ref.id);
    res.setHeader('Content-Type', file.mimeType.split(';')[0] ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${(ref.filename ?? 'file').replace(/[^\w.\- ]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.bytes);
  }

  @Post(':id/status')
  @HttpCode(200)
  @ClinicRoute()
  @ZodApiBody(statusSchema)
  setStatus(@CurrentTenant() t: TenantContext, @Param('id', idParam) id: string, @Body({ schema: statusSchema }) body: z.infer<typeof statusSchema>) {
    return this.convos.setStatus(t.id, id, body.status);
  }
}

@Global()
@Module({ controllers: [ConversationsController], providers: [ConversationsService, StaffAlertsService], exports: [ConversationsService, StaffAlertsService] })
export class ConversationsModule {}
