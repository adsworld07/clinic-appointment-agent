import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';

export class GraphError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: number,
    public readonly subcode?: number,
  ) {
    super(message);
  }
  /** Worth retrying: rate limits, Meta-side outages, network trouble. */
  get retryable() {
    return this.status === 0 || this.status === 429 || this.status >= 500 || this.code === 4 || this.code === 80007 || this.code === 130429;
  }
}

/** Minimal Meta Graph API client. Tokens are passed per call and never logged. */
@Injectable()
export class GraphClient {
  constructor(@Inject(ENV) private readonly env: Env) {}

  private url(path: string, query?: Record<string, string>) {
    const u = new URL(`${this.env.META_GRAPH_BASE_URL}/${this.env.META_GRAPH_API_VERSION}/${path.replace(/^\//, '')}`);
    for (const [k, v] of Object.entries(query ?? {})) u.searchParams.set(k, v);
    return u;
  }

  async request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, opts: { token?: string; body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.url(path, opts.query), {
        method,
        headers: {
          ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(method !== 'GET' && opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new GraphError(`Could not reach Meta: ${(e as Error).message}`, 0);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_subcode?: number } } & T;
    if (!res.ok || json.error) {
      throw new GraphError(json.error?.message ?? `Meta API error ${res.status}`, res.status, json.error?.code, json.error?.error_subcode);
    }
    return json;
  }

  /** Embedded Signup: exchange the one-time code (valid 5 minutes) for the clinic's business token. */
  exchangeCode(code: string) {
    return this.request<{ access_token: string }>('GET', 'oauth/access_token', {
      query: { client_id: this.env.META_APP_ID!, client_secret: this.env.META_APP_SECRET!, code },
    });
  }
}
