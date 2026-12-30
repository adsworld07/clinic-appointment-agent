import { BadGatewayException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type { Request } from 'express';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { decryptSecret, encryptSecret } from '../../common/crypto.js';
import { ENV, developerConnectionsAllowed, metaConfigured, type Env } from '../../config/env.js';
import { GraphClient, GraphError } from './graph.client.js';
import { TemplatesService } from './templates.service.js';

/** Account fields safe to show in the dashboard. Secrets are never selected. */
const publicFields = {
  id: true,
  provider: true,
  status: true,
  wabaId: true,
  phoneNumberId: true,
  displayPhoneNumber: true,
  verifiedName: true,
  qualityRating: true,
  connectedAt: true,
  disconnectedAt: true,
  lastError: true,
  developerConnection: true,
} as const;

export interface EmbeddedSignupInput {
  code: string;
  wabaId: string;
  phoneNumberId: string;
  businessId?: string;
}

export interface DeveloperConnectInput {
  wabaId: string;
  phoneNumberId: string;
  accessToken: string;
}

@Injectable()
export class AccountsService {
  private readonly log = new Logger('WhatsAppAccounts');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly graph: GraphClient,
    @Inject(ENV) private readonly env: Env,
    private readonly templates: TemplatesService,
  ) {}

  /** What the dashboard needs to offer the right connection options. */
  config() {
    const cloud = metaConfigured(this.env);
    return {
      embeddedSignup: cloud ? { appId: this.env.META_APP_ID!, configId: this.env.META_ES_CONFIG_ID!, graphVersion: this.env.META_GRAPH_API_VERSION } : null,
      testNumberAllowed: !!this.env.WHATSAPP_ALLOW_MOCK,
      developerConnect: this.env.WHATSAPP_DEV_CONNECT,
      webhookUrl: `${this.env.API_URL}/webhooks/whatsapp`,
    };
  }

  async get(tenantId: string) {
    const a = await this.prisma.forTenant(tenantId).whatsAppAccount.findFirst({ where: { tenantId }, select: publicFields });
    return { account: a, ...this.config() };
  }

  /** A simulated number: the whole product works, but no real WhatsApp messages are sent. */
  async connectTestNumber(tenantId: string, userId: string, req: Request) {
    if (!this.env.WHATSAPP_ALLOW_MOCK) throw new ForbiddenException('Test numbers are not available on this server');
    const clinic = await this.prisma.forTenant(tenantId).tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } });
    const suffix = String(randomInt(1000, 9999));
    const data = {
      provider: 'MOCK' as const,
      status: 'CONNECTED' as const,
      phoneNumberId: `test-${tenantId.slice(0, 8)}-${suffix}`,
      displayPhoneNumber: `+1 555 010 ${suffix}`,
      verifiedName: clinic.name,
      qualityRating: 'GREEN',
      wabaId: null,
      accessTokenEnc: null,
      connectedAt: new Date(),
      disconnectedAt: null,
      lastError: null,
    };
    const a = await this.prisma.forTenant(tenantId).whatsAppAccount.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data, select: publicFields });
    await this.advanceOnboarding(tenantId);
    await this.audit.log({ action: 'whatsapp.test_number_connected', tenantId, actorUserId: userId, entityType: 'whatsapp_account', entityId: a.id, req });
    return a;
  }

  /**
   * Completes Meta Embedded Signup (v4) for this clinic:
   * 1. exchange the one-time code for the clinic's business token (server-to-server, within 5 min)
   * 2. subscribe our app to the clinic's WhatsApp Business Account webhooks
   * 3. register the phone number for Cloud API use (random 6-digit two-step PIN, stored encrypted)
   * 4. read back the number's details. The clinic is shown as Connected only after all steps succeed.
   */
  async completeEmbeddedSignup(tenantId: string, userId: string, input: EmbeddedSignupInput, req: Request) {
    if (!metaConfigured(this.env)) throw new ServiceUnavailableException('WhatsApp connection is not configured on this server yet');
    await this.assertNumberFree(tenantId, input.phoneNumberId);
    const step = this.stepRunner(tenantId, userId, req);

    const { access_token: token } = await step('exchange code', () => this.graph.exchangeCode(input.code));
    await step('subscribe webhooks', () => this.graph.request('POST', `${input.wabaId}/subscribed_apps`, { token }));
    const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await step('register number', () => this.graph.request('POST', `${input.phoneNumberId}/register`, { token, body: { messaging_product: 'whatsapp', pin } }));
    const info = await step('read number details', () =>
      this.readNumber(input.phoneNumberId, token),
    );

    const data = {
      provider: 'CLOUD' as const,
      status: 'CONNECTED' as const,
      wabaId: input.wabaId,
      businessId: input.businessId ?? null,
      phoneNumberId: input.phoneNumberId,
      displayPhoneNumber: info.display_phone_number,
      verifiedName: info.verified_name ?? null,
      qualityRating: info.quality_rating ?? null,
      accessTokenEnc: encryptSecret(token, this.env.ENCRYPTION_KEY),
      registrationPinEnc: encryptSecret(pin, this.env.ENCRYPTION_KEY),
      developerConnection: false,
      connectedAt: new Date(),
      disconnectedAt: null,
      lastError: null,
    };
    const a = await this.prisma.forTenant(tenantId).whatsAppAccount.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data, select: publicFields });
    await this.advanceOnboarding(tenantId);
    await this.audit.log({ action: 'whatsapp.connected', tenantId, actorUserId: userId, entityType: 'whatsapp_account', entityId: a.id, metadata: { phoneNumberId: input.phoneNumberId }, req });
    return a;
  }

  /**
   * Development and testing only (WHATSAPP_DEV_CONNECT): connects Meta's developer test number, or another
   * number in the developer's own WhatsApp Business Account, with an access token copied from the App Dashboard
   * (API Setup's temporary token, or a system user token). No Embedded Signup and no Meta approvals involved.
   * 1. read the number's details with the token (proves the token and number ID work together)
   * 2. subscribe our app to the account's webhooks (`POST /{WABA_ID}/subscribed_apps`); if Meta refuses,
   *    the clinic can still send, and is told incoming messages may not arrive
   * 3. no registration: Meta registers the developer test number automatically ("Business phone numbers" docs)
   * The token is stored encrypted for this clinic only, exactly like an Embedded Signup token.
   */
  async connectDeveloper(tenantId: string, userId: string, input: DeveloperConnectInput, req: Request) {
    if (!this.env.WHATSAPP_DEV_CONNECT || !developerConnectionsAllowed(this.env)) {
      throw new ForbiddenException('Developer test connections are turned off on this server');
    }
    await this.assertNumberFree(tenantId, input.phoneNumberId);
    const step = this.stepRunner(tenantId, userId, req);
    const token = input.accessToken;

    const info = await step('check the access token and phone number ID', () =>
      this.readNumber(input.phoneNumberId, token),
    );
    let lastError: string | null = null;
    try {
      await this.graph.request('POST', `${input.wabaId}/subscribed_apps`, { token });
    } catch (e) {
      const msg = e instanceof GraphError ? `${e.message}${e.code !== undefined ? ` (code ${e.code})` : ''}` : (e as Error).message;
      lastError = `Couldn’t subscribe to this WhatsApp account’s webhooks: ${msg}. Sending works, but patients’ messages may not arrive. Check the account ID and the token’s permissions.`.slice(0, 500);
    }

    const data = {
      provider: 'CLOUD' as const,
      status: 'CONNECTED' as const,
      wabaId: input.wabaId,
      businessId: null,
      phoneNumberId: input.phoneNumberId,
      displayPhoneNumber: info.display_phone_number,
      verifiedName: info.verified_name ?? null,
      qualityRating: info.quality_rating ?? null,
      accessTokenEnc: encryptSecret(token, this.env.ENCRYPTION_KEY),
      registrationPinEnc: null,
      developerConnection: true,
      connectedAt: new Date(),
      disconnectedAt: null,
      lastError,
    };
    const a = await this.prisma.forTenant(tenantId).whatsAppAccount.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data, select: publicFields });
    await this.advanceOnboarding(tenantId);
    await this.audit.log({
      action: 'whatsapp.developer_connected',
      tenantId,
      actorUserId: userId,
      entityType: 'whatsapp_account',
      entityId: a.id,
      metadata: { phoneNumberId: input.phoneNumberId, wabaId: input.wabaId, webhooksSubscribed: lastError === null },
      req,
    });
    return a;
  }

  /** One number belongs to one clinic at a time. */
  private async assertNumberFree(tenantId: string, phoneNumberId: string) {
    const other = await this.prisma.admin.whatsAppAccount.findFirst({
      where: { phoneNumberId, status: { in: ['CONNECTED', 'NEEDS_RECONNECT'] }, tenantId: { not: tenantId } },
      select: { id: true },
    });
    if (other) throw new ConflictException('This WhatsApp number is already connected to another clinic');
  }

  /** Runs one connection step; on failure records it for this clinic and explains which step Meta refused. */
  /**
   * Meta answers 200 for many IDs that aren't phone numbers (it just omits the fields it doesn't know),
   * so a missing display_phone_number means the wrong ID was given, not that the number has none.
   */
  private async readNumber(phoneNumberId: string, token: string) {
    const info = await this.graph.request<{ display_phone_number?: string; verified_name?: string; quality_rating?: string }>('GET', phoneNumberId, {
      token,
      query: { fields: 'display_phone_number,verified_name,quality_rating' },
    });
    if (!info.display_phone_number) {
      throw new GraphError(
        `ID ${phoneNumberId} is not a WhatsApp phone number ID. Copy the "Phone number ID" (not the WhatsApp Business Account ID) from WhatsApp → API Setup in your Meta app`,
        400,
      );
    }
    return { ...info, display_phone_number: info.display_phone_number };
  }

  private stepRunner(tenantId: string, userId: string, req: Request) {
    return async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (e) {
        const msg = e instanceof GraphError ? e.message : 'Unexpected error';
        await this.prisma.forTenant(tenantId).whatsAppAccount.updateMany({ where: { tenantId }, data: { status: 'ERROR', lastError: `${name}: ${msg}`.slice(0, 500) } });
        await this.audit.log({ action: 'whatsapp.connect_failed', tenantId, actorUserId: userId, metadata: { step: name, error: msg.slice(0, 200) }, req });
        throw new BadGatewayException(`Meta rejected the connection at step “${name}”: ${msg}`);
      }
    };
  }

  /**
   * Stops using the number for this clinic only.
   * 1. For a real (Cloud) number, asks Meta to stop sending this account's webhooks to our app
   *    (`DELETE /{WABA_ID}/subscribed_apps`, documented under "Unsubscribe from a Messaging account").
   *    Skipped when another clinic still uses the same WhatsApp Business Account, because the
   *    subscription is per account and removing it would cut that clinic off too.
   *    Best effort: if Meta refuses or is unreachable, the clinic is still disconnected here.
   * 2. Deletes the stored token and PIN, and marks the account disconnected. From then on, webhooks for
   *    this number are not routed to the clinic and nothing is sent.
   * The phone number is not deregistered from the Cloud API, so the clinic can reconnect or move to another provider.
   */
  async disconnect(tenantId: string, userId: string, req: Request) {
    const db = this.prisma.forTenant(tenantId);
    const a = await db.whatsAppAccount.findFirst({
      where: { tenantId, status: { not: 'DISCONNECTED' } },
      select: { id: true, provider: true, wabaId: true, accessTokenEnc: true },
    });
    if (!a) throw new NotFoundException('No WhatsApp number is connected');

    let metaUnsubscribe: string = 'not_applicable';
    if (a.provider === 'CLOUD' && a.wabaId) {
      const shared = await this.prisma.admin.whatsAppAccount.count({
        where: { wabaId: a.wabaId, id: { not: a.id }, status: { in: ['CONNECTED', 'NEEDS_RECONNECT', 'ERROR'] } },
      });
      if (shared) metaUnsubscribe = 'skipped_shared_account';
      else if (!a.accessTokenEnc) metaUnsubscribe = 'skipped_no_valid_token';
      else {
        try {
          await this.graph.request('DELETE', `${a.wabaId}/subscribed_apps`, { token: decryptSecret(a.accessTokenEnc, this.env.ENCRYPTION_KEY) });
          metaUnsubscribe = 'done';
        } catch (e) {
          metaUnsubscribe = `failed: ${(e instanceof GraphError ? `error ${e.code ?? e.status}: ${e.message}` : (e as Error).message).slice(0, 200)}`;
          this.log.warn(`Clinic ${tenantId}: Meta unsubscribe failed (${metaUnsubscribe}); disconnecting locally anyway`);
        }
      }
    }

    await db.whatsAppAccount.updateMany({
      where: { id: a.id, tenantId },
      data: { status: 'DISCONNECTED', disconnectedAt: new Date(), accessTokenEnc: null, registrationPinEnc: null, lastError: null },
    });
    await this.audit.log({ action: 'whatsapp.disconnected', tenantId, actorUserId: userId, entityType: 'whatsapp_account', entityId: a.id, metadata: { metaUnsubscribe }, req });
    return { metaUnsubscribe };
  }

  private async advanceOnboarding(tenantId: string) {
    // Submit the reminder templates for Meta review right away (approval can take a while).
    void this.templates.sync(tenantId).catch((e: Error) => new Logger('WhatsAppAccounts').warn(`Template sync failed: ${e.message}`));
    await this.prisma.tenantTx(tenantId, async (tx) => {
      const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { onboardingStep: true } });
      if (t.onboardingStep === 5) await tx.tenant.update({ where: { id: tenantId }, data: { onboardingStep: 6 } });
    });
  }
}
