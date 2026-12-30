import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { decryptSecret } from '../../common/crypto.js';
import { ENV, type Env } from '../../config/env.js';
import { GraphClient, GraphError } from './graph.client.js';
import { MockTransport } from './transport.js';

/** What we keep about a patient's photo, document or voice note (Meta keeps the file for 30 days). */
export interface MediaRef {
  id: string;
  mimeType: string;
  filename?: string;
  /** Speech-to-text of a voice note, once made. */
  transcript?: string;
  /** Why a transcript could not be made, so it is not retried forever. */
  transcriptError?: string;
}

const MAX_BYTES = 16 * 1024 * 1024;

/**
 * Fetches patients' media from WhatsApp on demand. Nothing is copied to our own storage: staff
 * view files through the API, and the assistant transcribes voice notes, while Meta still has them.
 */
@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: GraphClient,
    private readonly mock: MockTransport,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async download(tenantId: string, mediaId: string): Promise<{ bytes: Buffer; mimeType: string }> {
    const account = await this.prisma.forTenant(tenantId).whatsAppAccount.findFirst({ where: { tenantId }, select: { provider: true, accessTokenEnc: true } });
    if (!account) throw new NotFoundException('WhatsApp is not connected');
    if (account.provider === 'MOCK') {
      const m = this.mock.media.get(mediaId);
      if (!m) throw new NotFoundException('File not found');
      return m;
    }
    if (!account.accessTokenEnc) throw new NotFoundException('WhatsApp is not connected');
    const token = decryptSecret(account.accessTokenEnc, this.env.ENCRYPTION_KEY);
    let info: { url: string; mime_type: string; file_size?: number };
    try {
      info = await this.graph.request('GET', mediaId, { token });
    } catch (e) {
      if (e instanceof GraphError && (e.status === 404 || e.status === 400)) throw new NotFoundException('WhatsApp no longer has this file (files are kept for 30 days)');
      throw e;
    }
    if (info.file_size && info.file_size > MAX_BYTES) throw new NotFoundException('This file is too large to open here');
    const res = await fetch(info.url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new NotFoundException('Could not download the file from WhatsApp');
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new NotFoundException('This file is too large to open here');
    return { bytes, mimeType: info.mime_type };
  }
}
