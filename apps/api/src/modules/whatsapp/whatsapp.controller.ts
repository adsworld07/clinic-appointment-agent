import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Logger, Post, Query, Req, UnauthorizedException, NotFoundException, Module, Global, ConflictException } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiHeader, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { normalisePhone } from '@clinic/shared';
import { ClinicRoute, CurrentTenant, CurrentUser, Public, type AuthUser, type TenantContext } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';
import { validMetaSignature } from '../../common/crypto.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { ENV, type Env } from '../../config/env.js';
import { AccountsService } from './accounts.service.js';
import { IngestService, type WaWebhookPayload } from './ingest.service.js';
import { TemplatesService } from './templates.service.js';
import { MessagingService } from './messaging.service.js';
import { GraphClient } from './graph.client.js';
import { CloudTransport, MockTransport, TransportRegistry } from './transport.js';
import { AccountHealthService } from './account-health.service.js';
import { MediaService } from './media.service.js';

const embeddedSignupSchema = z.object({
  code: z.string().min(10).max(2000),
  wabaId: z.string().regex(/^\d{5,25}$/),
  phoneNumberId: z.string().regex(/^\d{5,25}$/),
  businessId: z.string().regex(/^\d{5,25}$/).optional(),
});

const developerConnectSchema = z.object({
  wabaId: z.string().trim().regex(/^\d{5,25}$/, 'Enter the WhatsApp Business Account ID (digits only)'),
  phoneNumberId: z.string().trim().regex(/^\d{5,25}$/, 'Enter the phone number ID (digits only)'),
  accessToken: z.string().trim().regex(/^[A-Za-z0-9_\-.|]{20,2000}$/, 'Paste the whole access token'),
});

const simulateSchema = z
  .object({
    from: z.string().trim().min(7).max(20),
    name: z.string().trim().min(1).max(100).default('Test Patient'),
    text: z.string().trim().min(1).max(4096).optional(),
    replyId: z.string().max(200).optional(),
    replyTitle: z.string().max(100).optional(),
    /** A simulated photo, document or voice note (base64, at most ~1 MB). */
    media: z
      .object({
        kind: z.enum(['audio', 'image', 'document']),
        mimeType: z.string().regex(/^[a-z]+\/[a-z0-9.+-]+(;.*)?$/i).max(100),
        dataBase64: z.string().max(1_500_000),
        filename: z.string().max(200).optional(),
      })
      .optional(),
  })
  .refine((v) => v.text || v.replyId || v.media, { message: 'Type a message' });

/** Meta's webhook. Public, but every POST must carry a valid signature made with our app secret. */
@ApiTags('whatsapp')
@Controller('webhooks/whatsapp')
@Public()
@SkipThrottle()
export class WebhookController {
  private readonly log = new Logger('WhatsAppWebhook');
  constructor(
    private readonly ingest: IngestService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Meta calls this once when the webhook URL is saved in the App Dashboard. */
  @Get()
  @ApiExcludeEndpoint()
  verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
    if (!this.env.META_WEBHOOK_VERIFY_TOKEN || mode !== 'subscribe' || token !== this.env.META_WEBHOOK_VERIFY_TOKEN) throw new ForbiddenException();
    return challenge;
  }

  @Post()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async receive(@Req() req: Request & { rawBody?: Buffer }) {
    if (!this.env.META_APP_SECRET) throw new NotFoundException();
    if (!req.rawBody || !validMetaSignature(req.rawBody, req.headers['x-hub-signature-256'] as string | undefined, this.env.META_APP_SECRET)) {
      this.log.warn('Rejected webhook with a missing or invalid signature');
      throw new UnauthorizedException();
    }
    const body = req.body as WaWebhookPayload;
    if (body?.object !== 'whatsapp_business_account') return 'IGNORED';
    await this.ingest.accept(body, 'meta');
    return 'EVENT_RECEIVED';
  }
}

@ApiTags('whatsapp')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('whatsapp')
export class WhatsAppController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly ingest: IngestService,
    private readonly prisma: PrismaService,
    private readonly templates: TemplatesService,
    private readonly mock: MockTransport,
  ) {}

  @Get('templates')
  @ClinicRoute()
  listTemplates(@CurrentTenant() t: TenantContext) {
    return this.templates.list(t.id);
  }

  /** Submits missing templates to Meta for review and refreshes their status. */
  @Post('templates/sync')
  @HttpCode(200)
  @ClinicRoute('OWNER', 'ADMIN')
  syncTemplates(@CurrentTenant() t: TenantContext) {
    return this.templates.sync(t.id);
  }

  @Get('account')
  @ClinicRoute()
  account(@CurrentTenant() t: TenantContext) {
    return this.accounts.get(t.id);
  }

  @Post('connect/test-number')
  @ClinicRoute('OWNER', 'ADMIN')
  connectTest(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.accounts.connectTestNumber(t.id, u.id, req);
  }

  @Post('connect/embedded-signup')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(embeddedSignupSchema)
  connectCloud(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: embeddedSignupSchema }) body: z.infer<typeof embeddedSignupSchema>, @Req() req: Request) {
    return this.accounts.completeEmbeddedSignup(t.id, u.id, body, req);
  }

  /** Development and testing only (WHATSAPP_DEV_CONNECT): Meta's developer test number with a pasted token. */
  @Post('connect/developer')
  @ClinicRoute('OWNER', 'ADMIN')
  @ZodApiBody(developerConnectSchema)
  connectDeveloper(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body({ schema: developerConnectSchema }) body: z.infer<typeof developerConnectSchema>, @Req() req: Request) {
    return this.accounts.connectDeveloper(t.id, u.id, body, req);
  }

  @Delete('account')
  @HttpCode(204)
  @ClinicRoute('OWNER', 'ADMIN')
  async disconnect(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Req() req: Request) {
    await this.accounts.disconnect(t.id, u.id, req);
  }

  /**
   * Test numbers only: pretend to be a patient sending a message to the clinic.
   * Goes through exactly the same processing as a real WhatsApp delivery.
   */
  @Post('simulate/inbound')
  @HttpCode(202)
  @ClinicRoute()
  @ZodApiBody(simulateSchema)
  async simulate(@CurrentTenant() t: TenantContext, @Body({ schema: simulateSchema }) body: z.infer<typeof simulateSchema>) {
    const a = await this.prisma.forTenant(t.id).whatsAppAccount.findFirst({ where: { tenantId: t.id, status: 'CONNECTED' }, select: { provider: true, phoneNumberId: true } });
    if (!a) throw new ConflictException({ message: 'Connect a WhatsApp number first', code: 'WHATSAPP_NOT_CONNECTED' });
    if (a.provider !== 'MOCK') throw new ForbiddenException('The simulator only works with a test number');
    const from = normalisePhone(body.from);
    if (!from) throw new ConflictException('Enter a valid phone number for the test patient');
    let media: { kind: 'audio' | 'image' | 'document'; id: string; mimeType: string; filename?: string } | undefined;
    if (body.media) {
      const id = `media.SIM.${randomUUID()}`;
      this.mock.media.set(id, { bytes: Buffer.from(body.media.dataBase64, 'base64'), mimeType: body.media.mimeType });
      media = { kind: body.media.kind, id, mimeType: body.media.mimeType, filename: body.media.filename };
    }
    const eventId = await this.ingest.accept(IngestService.simulatedPayload(a.phoneNumberId, from, body.name, { ...body, media }), 'mock');
    return { eventId };
  }
}

@Global()
@Module({
  controllers: [WebhookController, WhatsAppController],
  providers: [GraphClient, CloudTransport, MockTransport, TransportRegistry, IngestService, MessagingService, AccountsService, TemplatesService, AccountHealthService, MediaService],
  exports: [MessagingService, MockTransport, IngestService, TemplatesService, AccountHealthService, MediaService],
})
export class WhatsAppModule {}
