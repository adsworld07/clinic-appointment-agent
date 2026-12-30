import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { GraphError } from './graph.client.js';

/**
 * Meta error codes meaning our access itself is no longer valid (expired, revoked or permission removed),
 * as opposed to temporary failures. Source: WhatsApp Cloud API error codes ("Authorization errors"):
 * 0 AuthException, 10 permission not granted or removed, 190 access token expired,
 * 200–299 permission not granted or removed; and 131005 "Permission is either not granted or has been removed".
 */
export function isCredentialError(e: unknown): e is GraphError {
  if (!(e instanceof GraphError) || e.code === undefined) return false;
  const c = e.code;
  return c === 0 || c === 10 || c === 190 || c === 131005 || (c >= 200 && c <= 299);
}

/** Meta's `account_update` webhook value (documented fields we use). */
export interface AccountUpdateValue {
  event?: string;
  waba_info?: { waba_id?: string; owner_business_id?: string };
  violation_info?: { violation_type?: string };
  restriction_info?: { restriction_type?: string; expiration?: string | number }[];
  disconnection_info?: { reason?: string; initiated_by?: string };
}

/** Events meaning the clinic's Meta business removed our app's access. */
const ACCESS_REMOVED = new Set(['PARTNER_REMOVED', 'PARTNER_APP_UNINSTALLED']);
/** Events meaning the WhatsApp Business Account itself is gone. */
const ACCOUNT_GONE = new Set(['ACCOUNT_DELETED', 'ACCOUNT_OFFBOARDED']);
/** Events that don't stop us, but the clinic should know about. */
const ACCOUNT_WARNING = new Set(['ACCOUNT_RESTRICTION', 'ACCOUNT_VIOLATION', 'DISABLED_UPDATE']);

/**
 * The only place that changes a WhatsApp account's connection state after it has connected.
 * Every change is scoped to one account row (and so one clinic), only happens if it actually changes
 * something (so duplicate webhooks and concurrent failures are harmless), and is audited once.
 */
@Injectable()
export class AccountHealthService {
  private readonly log = new Logger('WhatsAppAccountHealth');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Meta no longer accepts our access for this clinic. Sending stops (nothing retries a dead token),
   * the token is deleted, and the clinic and platform admin see a "reconnect" warning.
   */
  async markNeedsReconnect(tenantId: string, accountId: string, reason: string, source: string, metadata: Record<string, unknown> = {}) {
    const r = await this.prisma.admin.whatsAppAccount.updateMany({
      where: { id: accountId, tenantId, status: 'CONNECTED', provider: 'CLOUD' },
      data: { status: 'NEEDS_RECONNECT', accessTokenEnc: null, lastError: reason.slice(0, 500) },
    });
    if (!r.count) return false;
    this.log.warn(`Clinic ${tenantId}: WhatsApp needs reconnecting (${source})`);
    await this.audit.log({ action: 'whatsapp.needs_reconnect', tenantId, entityType: 'whatsapp_account', entityId: accountId, metadata: { source, ...metadata } });
    return true;
  }

  /** A send or Meta call failed with a credential error: flag the account (once). */
  async onCredentialError(tenantId: string, accountId: string, e: GraphError, source: string) {
    return this.markNeedsReconnect(
      tenantId,
      accountId,
      `Meta no longer accepts ClinicDesk's access to this WhatsApp number (error ${e.code}: ${e.message}). Reconnect WhatsApp to resume replies and reminders.`,
      source,
      { metaCode: e.code },
    );
  }

  /**
   * Meta's `account_update` webhook. Partner events identify the account in `waba_info.waba_id`
   * (the entry ID can be a different business ID), so that is preferred.
   * Returns the clinics affected (for the webhook log).
   */
  async applyAccountUpdate(entryId: string, v: AccountUpdateValue): Promise<string[]> {
    const event = v.event ?? '';
    const wabaId = v.waba_info?.waba_id ?? entryId;
    if (!event || !wabaId) return [];
    if (!ACCESS_REMOVED.has(event) && !ACCOUNT_GONE.has(event) && !ACCOUNT_WARNING.has(event)) return [];

    // Several clinics can share one WhatsApp Business Account (different numbers): each is handled on its own row.
    const accounts = await this.prisma.admin.whatsAppAccount.findMany({
      where: { wabaId, provider: 'CLOUD', status: { in: ['CONNECTED', 'NEEDS_RECONNECT', 'ERROR'] } },
      select: { id: true, tenantId: true, lastError: true },
    });
    const affected: string[] = [];
    for (const a of accounts) {
      const meta = { event, wabaId, ...(v.disconnection_info ? { disconnection: v.disconnection_info } : {}) };
      if (ACCESS_REMOVED.has(event)) {
        const r = await this.prisma.admin.whatsAppAccount.updateMany({
          where: { id: a.id, tenantId: a.tenantId, status: { in: ['CONNECTED', 'ERROR'] } },
          data: {
            status: 'NEEDS_RECONNECT',
            accessTokenEnc: null,
            lastError: `Your Meta business removed ClinicDesk's access to this WhatsApp account (${event}). Reconnect WhatsApp to resume replies and reminders.`,
          },
        });
        if (r.count) {
          await this.audit.log({ action: 'whatsapp.access_removed', tenantId: a.tenantId, entityType: 'whatsapp_account', entityId: a.id, metadata: meta });
          affected.push(a.tenantId);
        }
      } else if (ACCOUNT_GONE.has(event)) {
        const r = await this.prisma.admin.whatsAppAccount.updateMany({
          where: { id: a.id, tenantId: a.tenantId, status: { not: 'DISCONNECTED' } },
          data: {
            status: 'DISCONNECTED',
            disconnectedAt: new Date(),
            accessTokenEnc: null,
            registrationPinEnc: null,
            lastError: `Meta reports this WhatsApp Business Account was removed (${event}).`,
          },
        });
        if (r.count) {
          await this.audit.log({ action: 'whatsapp.account_removed_by_meta', tenantId: a.tenantId, entityType: 'whatsapp_account', entityId: a.id, metadata: meta });
          affected.push(a.tenantId);
        }
      } else {
        const detail = v.violation_info?.violation_type ?? v.restriction_info?.map((x) => x.restriction_type).filter(Boolean).join(', ') ?? '';
        const notice = `Meta reported a problem with this WhatsApp account (${event}${detail ? `: ${detail}` : ''}). Check WhatsApp Manager for details.`;
        // Conditional update: a duplicate delivery (even processed at the same moment) changes nothing.
        const r = await this.prisma.admin.whatsAppAccount.updateMany({
          where: { id: a.id, tenantId: a.tenantId, OR: [{ lastError: null }, { lastError: { not: notice } }] },
          data: { lastError: notice },
        });
        if (!r.count) continue;
        await this.audit.log({ action: 'whatsapp.account_warning', tenantId: a.tenantId, entityType: 'whatsapp_account', entityId: a.id, metadata: { ...meta, detail } });
        affected.push(a.tenantId);
      }
    }
    return affected;
  }
}
