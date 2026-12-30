/**
 * Records every call the assistant makes to a hosted model during an evaluation, and stops the run
 * when it costs too much or the provider misbehaves. Works at the HTTP level, so retries and errors
 * are recorded too and the product code runs unchanged. API keys travel in headers, which are never saved.
 */
import { appendFileSync, writeFileSync } from 'node:fs';

/** USD per million tokens, read from ai.google.dev/gemini-api/docs/pricing on 2026-12-28. Thinking is billed as output. */
const PRICES: Record<string, { until: string; input: number; cached: number; output: number }[]> = {
  'gemini-3.6-flash': [
    { until: '2027-01-01', input: 0.75, cached: 0.075, output: 3.75 },
    { until: '9999-12-31', input: 1.5, cached: 0.15, output: 7.5 },
  ],
};

export interface CallRecord {
  scenario: string;
  at: string;
  ms: number;
  status: number;
  model?: string;
  finishReason?: string;
  empty: boolean;
  tokens: { input: number; cached: number; answer: number; thinking: number };
  costUsd: number;
  error?: string;
  request: unknown;
  response: unknown;
}

interface GeminiUsage { promptTokenCount?: number; cachedContentTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
interface GeminiBody { candidates?: { finishReason?: string; content?: { parts?: unknown[] } }[]; usageMetadata?: GeminiUsage; modelVersion?: string; error?: { message?: string } }

export class Recorder {
  readonly calls: CallRecord[] = [];
  /** Which chat is running, so each call can be traced back to it. */
  scenario = 'startup-check';
  stopped: string | null = null;
  readonly limits = {
    usd: Number(process.env.EVAL_MAX_USD ?? 1.5),
    calls: Number(process.env.EVAL_MAX_CALLS ?? 400),
    failures: 3,
  };

  constructor(private readonly file: string) {
    const real = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      const model = /\/models\/([^:/]+):generateContent/.exec(url)?.[1];
      if (!model) return real(input, init);
      if (this.stopped) throw new Error(`evaluation stopped: ${this.stopped}`);
      const at = new Date();
      const base = { scenario: this.scenario, at: at.toISOString(), request: JSON.parse(String(init?.body)) as unknown };
      try {
        const res = await real(input, init);
        const body = (await res.clone().json().catch(() => ({}))) as GeminiBody;
        const u = body.usageMetadata ?? {};
        const tokens = { input: u.promptTokenCount ?? 0, cached: u.cachedContentTokenCount ?? 0, answer: u.candidatesTokenCount ?? 0, thinking: u.thoughtsTokenCount ?? 0 };
        const p = PRICES[model]?.find((x) => at.toISOString() < x.until);
        if (!p) this.stopped = `no price is known for ${model}`;
        const costUsd = p ? ((tokens.input - tokens.cached) * p.input + tokens.cached * p.cached + (tokens.answer + tokens.thinking) * p.output) / 1e6 : 0;
        this.add({ ...base, ms: Date.now() - at.getTime(), status: res.status, model: body.modelVersion, finishReason: body.candidates?.[0]?.finishReason, empty: res.ok && !body.candidates?.[0]?.content?.parts?.length, tokens, costUsd, error: res.ok ? undefined : body.error?.message, response: body });
        return res;
      } catch (e) {
        this.add({ ...base, ms: Date.now() - at.getTime(), status: 0, empty: false, tokens: { input: 0, cached: 0, answer: 0, thinking: 0 }, costUsd: 0, error: (e as Error).message, response: null });
        throw e;
      }
    };
    writeFileSync(file, '');
  }

  private add(c: CallRecord) {
    this.calls.push(c);
    appendFileSync(this.file, `${JSON.stringify(c)}\n`);
    const t = this.totals();
    if (c.status === 429) this.stopped = `rate limit: ${c.error}`;
    else if (t.failed >= this.limits.failures) this.stopped = `${t.failed} failed or empty calls; last: ${c.error ?? c.finishReason}`;
    else if (t.costUsd >= this.limits.usd) this.stopped = `cost reached $${t.costUsd.toFixed(3)} (limit $${this.limits.usd})`;
    else if (t.calls >= this.limits.calls) this.stopped = `${t.calls} calls made (limit ${this.limits.calls})`;
  }

  totals(of = this.calls) {
    const sum = (f: (c: CallRecord) => number) => of.reduce((n, c) => n + f(c), 0);
    const ms = of.filter((c) => c.status === 200).map((c) => c.ms).sort((a, b) => a - b);
    const at = (q: number) => ms[Math.min(ms.length - 1, Math.ceil(q * ms.length) - 1)] ?? 0;
    return {
      calls: of.length,
      failed: of.filter((c) => c.status !== 200 || c.empty).length,
      inputTokens: sum((c) => c.tokens.input),
      cachedInputTokens: sum((c) => c.tokens.cached),
      answerTokens: sum((c) => c.tokens.answer),
      thinkingTokens: sum((c) => c.tokens.thinking),
      costUsd: sum((c) => c.costUsd),
      latencyMs: { p50: at(0.5), p95: at(0.95), max: ms.at(-1) ?? 0 },
    };
  }
}
