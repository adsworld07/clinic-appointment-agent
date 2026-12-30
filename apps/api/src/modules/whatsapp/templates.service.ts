import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { decryptSecret } from '../../common/crypto.js';
import { ENV, type Env } from '../../config/env.js';
import { GraphClient, GraphError } from './graph.client.js';
import { AccountHealthService, isCredentialError } from './account-health.service.js';
import { TEMPLATE_DEFS, TEMPLATE_KEYS, TEMPLATE_LANGUAGE, templateCategory, type TemplateKey } from './templates.js';

export interface TemplateStatusEvent {
  event?: string;
  message_template_id?: number | string;
  message_template_name?: string;
  message_template_language?: string;
  reason?: string | null;
}

const fields = { name: true, language: true, category: true, status: true, reason: true, updatedAt: true } as const;

/** Keeps each clinic's WhatsApp templates created in Meta and their review status up to date. */
@Injectable()
export class TemplatesService {
  private readonly log = new Logger('WhatsAppTemplates');

  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: GraphClient,
    @Inject(ENV) private readonly env: Env,
    private readonly health: AccountHealthService,
  ) {}

  async list(tenantId: string) {
    const rows = await this.prisma.forTenant(tenantId).waTemplate.findMany({ where: { tenantId }, select: fields });
    return TEMPLATE_KEYS.map((name) => {
      const r = rows.find((x) => x.name === name);
      return { name, language: TEMPLATE_LANGUAGE, category: templateCategory(name), body: TEMPLATE_DEFS[name].body, status: r?.status ?? 'NOT_SUBMITTED', reason: r?.reason ?? null, updatedAt: r?.updatedAt ?? null };
    });
  }

  async isApproved(tenantId: string, name: TemplateKey) {
    const r = await this.prisma.forTenant(tenantId).waTemplate.findFirst({ where: { tenantId, name, language: TEMPLATE_LANGUAGE }, select: { status: true } });
    return r?.status === 'APPROVED';
  }

  /**
   * Submits any missing (or rejected) templates and refreshes the status of the rest.
   * Test numbers: templates count as approved straight away.
   */
  async sync(tenantId: string) {
    const db = this.prisma.forTenant(tenantId);
    const account = await db.whatsAppAccount.findFirst({ where: { tenantId, status: 'CONNECTED' }, select: { id: true, provider: true, wabaId: true, accessTokenEnc: true } });
    if (!account) return this.list(tenantId);

    if (account.provider === 'MOCK') {
      for (const name of TEMPLATE_KEYS) await this.save(tenantId, name, { status: 'APPROVED', reason: null });
      return this.list(tenantId);
    }
    if (!account.wabaId || !account.accessTokenEnc) return this.list(tenantId);
    const token = decryptSecret(account.accessTokenEnc, this.env.ENCRYPTION_KEY);

    // What Meta already has (e.g. created earlier, or by the clinic itself).
    const existing = new Map<string, { id: string; status: string }>();
    try {
      const res = await this.graph.request<{ data: { id: string; name: string; language: string; status: string }[] }>('GET', `${account.wabaId}/message_templates`, {
        token,
        query: { fields: 'id,name,language,status', limit: '200' },
      });
      for (const t of res.data ?? []) if (t.language.replace('-', '_') === TEMPLATE_LANGUAGE) existing.set(t.name, { id: t.id, status: t.status });
    } catch (e) {
      if (isCredentialError(e)) {
        await this.health.onCredentialError(tenantId, account.id, e, 'templates');
        return this.list(tenantId); // nothing else will work until the clinic reconnects
      }
      this.log.warn(`Could not list templates: ${(e as Error).message}`);
    }

    for (const name of TEMPLATE_KEYS) {
      const have = existing.get(name);
      if (have && have.status !== 'REJECTED') {
        await this.save(tenantId, name, { status: have.status, metaTemplateId: have.id });
        continue;
      }
      const def = TEMPLATE_DEFS[name];
      try {
        const r = await this.graph.request<{ id: string; status: string }>('POST', `${account.wabaId}/message_templates`, {
          token,
          body: {
            name,
            language: TEMPLATE_LANGUAGE,
            category: templateCategory(name).toLowerCase(),
            parameter_format: 'positional',
            components: [{ type: 'body', text: def.body, example: { body_text: [def.example] } }],
          },
        });
        await this.save(tenantId, name, { status: r.status ?? 'PENDING', metaTemplateId: r.id, reason: null });
      } catch (e) {
        if (isCredentialError(e)) {
          await this.health.onCredentialError(tenantId, account.id, e, 'templates');
          return this.list(tenantId);
        }
        const msg = e instanceof GraphError ? e.message : (e as Error).message;
        await this.save(tenantId, name, { status: have ? 'REJECTED' : 'ERROR', reason: msg.slice(0, 500) });
      }
    }
    return this.list(tenantId);
  }

  /** Meta's message_template_status_update webhook. */
  async applyStatusEvent(wabaId: string, v: TemplateStatusEvent) {
    if (!v.event || !v.message_template_name) return;
    const accounts = await this.prisma.admin.whatsAppAccount.findMany({ where: { wabaId, status: 'CONNECTED' }, select: { tenantId: true } });
    for (const a of accounts) {
      const name = v.message_template_name as TemplateKey;
      if (!TEMPLATE_KEYS.includes(name)) continue;
      await this.save(a.tenantId, name, {
        status: v.event,
        metaTemplateId: v.message_template_id != null ? String(v.message_template_id) : undefined,
        reason: v.reason && v.reason !== 'NONE' ? v.reason : null,
      });
    }
  }

  private async save(tenantId: string, name: TemplateKey, data: { status: string; metaTemplateId?: string; reason?: string | null }) {
    await this.prisma.forTenant(tenantId).waTemplate.upsert({
      where: { tenantId_name_language: { tenantId, name, language: TEMPLATE_LANGUAGE } },
      create: { tenantId, name, language: TEMPLATE_LANGUAGE, category: templateCategory(name), ...data },
      update: data,
    });
  }
}
