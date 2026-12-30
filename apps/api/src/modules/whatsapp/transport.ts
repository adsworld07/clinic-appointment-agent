import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { GraphClient } from './graph.client.js';
import { decryptSecret } from '../../common/crypto.js';
import { ENV, type Env } from '../../config/env.js';

export interface ReplyButton {
  id: string;
  title: string; // max 20 chars (Meta limit)
}

export interface ListRow {
  id: string;
  title: string; // max 24 chars
  description?: string; // max 72 chars
}

/** What we can send. Mirrors the WhatsApp Cloud API message types we use. */
export type OutgoingContent =
  | { type: 'text'; text: string }
  | { type: 'buttons'; text: string; buttons: ReplyButton[] }
  | { type: 'list'; text: string; buttonLabel: string; rows: ListRow[] }
  | { type: 'template'; name: string; language: string; bodyParams: string[]; /** Filled-in text, for the inbox */ preview?: string };

export interface AccountRef {
  provider: 'MOCK' | 'CLOUD';
  phoneNumberId: string;
  accessTokenEnc: string | null;
}

export interface WhatsAppTransport {
  send(account: AccountRef, to: string, content: OutgoingContent): Promise<{ waMessageId: string }>;
  markRead(account: AccountRef, waMessageId: string): Promise<void>;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Builds the Cloud API JSON for one message. Exported for tests. */
export function toCloudPayload(to: string, c: OutgoingContent): Record<string, unknown> {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to };
  switch (c.type) {
    case 'text':
      return { ...base, type: 'text', text: { body: clip(c.text, 4096), preview_url: false } };
    case 'buttons':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: clip(c.text, 1024) },
          action: { buttons: c.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: clip(b.title, 20) } })) },
        },
      };
    case 'list':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: clip(c.text, 4096) },
          action: {
            button: clip(c.buttonLabel, 20),
            sections: [{ title: 'Options', rows: c.rows.slice(0, 10).map((r) => ({ id: r.id, title: clip(r.title, 24), ...(r.description ? { description: clip(r.description, 72) } : {}) })) }],
          },
        },
      };
    case 'template':
      return {
        ...base,
        type: 'template',
        template: {
          name: c.name,
          language: { code: c.language },
          components: c.bodyParams.length ? [{ type: 'body', parameters: c.bodyParams.map((text) => ({ type: 'text', text })) }] : [],
        },
      };
  }
}

/** Real delivery through Meta's WhatsApp Cloud API. */
@Injectable()
export class CloudTransport implements WhatsAppTransport {
  constructor(
    private readonly graph: GraphClient,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private token(a: AccountRef) {
    if (!a.accessTokenEnc) throw new Error('WhatsApp account has no access token');
    return decryptSecret(a.accessTokenEnc, this.env.ENCRYPTION_KEY);
  }

  async send(a: AccountRef, to: string, content: OutgoingContent) {
    const res = await this.graph.request<{ messages: { id: string }[] }>('POST', `${a.phoneNumberId}/messages`, { token: this.token(a), body: toCloudPayload(to, content) });
    return { waMessageId: res.messages[0]!.id };
  }

  async markRead(a: AccountRef, waMessageId: string) {
    await this.graph.request('POST', `${a.phoneNumberId}/messages`, {
      token: this.token(a),
      body: { messaging_product: 'whatsapp', status: 'read', message_id: waMessageId },
    });
  }
}

export interface MockSent {
  phoneNumberId: string;
  to: string;
  content: OutgoingContent;
  waMessageId: string;
}

/**
 * Simulated WhatsApp for demos, local development and tests. Nothing leaves the server.
 * Sent messages are kept in memory, and delivery receipts are fed back through the normal
 * webhook processing path, so the rest of the system behaves exactly as with real WhatsApp.
 */
@Injectable()
export class MockTransport implements WhatsAppTransport {
  readonly sent: MockSent[] = [];
  /** Set by the ingest service: called with simulated status updates. */
  onStatus?: (phoneNumberId: string, waMessageId: string, status: 'sent' | 'delivered' | 'read', recipient: string) => Promise<void>;
  /** Tests can make the next sends fail. */
  failNext = 0;
  /** Simulated patient media (voice notes, photos), by media ID. */
  readonly media = new Map<string, { bytes: Buffer; mimeType: string }>();

  async send(a: AccountRef, to: string, content: OutgoingContent) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('Simulated WhatsApp failure');
    }
    const waMessageId = `wamid.MOCK.${randomUUID()}`;
    this.sent.push({ phoneNumberId: a.phoneNumberId, to, content, waMessageId });
    setTimeout(() => {
      void (async () => {
        await this.onStatus?.(a.phoneNumberId, waMessageId, 'sent', to);
        await this.onStatus?.(a.phoneNumberId, waMessageId, 'delivered', to);
      })().catch(() => undefined);
    }, 20);
    return { waMessageId };
  }

  async markRead() {}
}

/** Picks the transport for an account. */
@Injectable()
export class TransportRegistry {
  constructor(
    readonly cloud: CloudTransport,
    readonly mock: MockTransport,
  ) {}
  for(a: AccountRef): WhatsAppTransport {
    return a.provider === 'CLOUD' ? this.cloud : this.mock;
  }
}
