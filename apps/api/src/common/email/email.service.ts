import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ENV, type Env } from '../../config/env.js';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends transactional email (verification, password reset).
 * - console: prints to the server log (local development)
 * - memory:  keeps messages in memory (automated API tests)
 * - file:    writes each message as JSON into EMAIL_OUTBOX_DIR (local dev, browser tests)
 * - resend:  real delivery via Resend (production; needs RESEND_API_KEY)
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger('Email');
  /** Only populated when EMAIL_PROVIDER=memory. */
  readonly sent: OutgoingEmail[] = [];

  constructor(@Inject(ENV) private readonly env: Env) {}

  async send(mail: OutgoingEmail): Promise<void> {
    switch (this.env.EMAIL_PROVIDER) {
      case 'memory':
        this.sent.push(mail);
        return;
      case 'file': {
        await mkdir(this.env.EMAIL_OUTBOX_DIR, { recursive: true });
        const name = `${Date.now()}-${randomUUID()}.json`;
        await writeFile(join(this.env.EMAIL_OUTBOX_DIR, name), JSON.stringify({ ...mail, sentAt: new Date().toISOString() }, null, 2));
        return;
      }
      case 'console':
        this.logger.log(`\n──── EMAIL to ${mail.to} ────\nSubject: ${mail.subject}\n\n${mail.text}\n────────────`);
        return;
      case 'resend': {
        const res = await fetch(`${this.env.RESEND_BASE_URL}/emails`, {
          method: 'POST',
          signal: AbortSignal.timeout(15_000),
          headers: { Authorization: `Bearer ${this.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: this.env.EMAIL_FROM, to: mail.to, subject: mail.subject, text: mail.text }),
        });
        if (!res.ok) {
          this.logger.error(`Email delivery failed with status ${res.status}`);
          throw new Error('Email delivery failed');
        }
        return;
      }
    }
  }
}

@Global()
@Module({ providers: [EmailService], exports: [EmailService] })
export class EmailModule {}
