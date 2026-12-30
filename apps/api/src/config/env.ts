import { z } from 'zod';

/**
 * Every setting the API needs. The app refuses to start if one is missing or malformed,
 * so a misconfigured deployment fails loudly instead of misbehaving quietly.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  APP_URL: z.url(),
  API_URL: z.url(),
  DATABASE_URL: z.string().startsWith('postgres'),
  DATABASE_ADMIN_URL: z.string().startsWith('postgres'),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ENCRYPTION_KEY: z.string().min(32),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
  EMAIL_PROVIDER: z.enum(['console', 'memory', 'file', 'resend']).default('console'),
  /** Folder for EMAIL_PROVIDER=file (local development & browser tests): one .json file per email. */
  EMAIL_OUTBOX_DIR: z.string().default('.outbox'),
  EMAIL_FROM: z.string().min(3),
  RESEND_API_KEY: z.string().optional(),
  /** Override for tests and rehearsals; leave unset in production. */
  RESEND_BASE_URL: z.url().default('https://api.resend.com'),
  THROTTLE_LIMIT: z.coerce.number().int().default(120),
  AUTH_THROTTLE_LIMIT: z.coerce.number().int().default(10),

  // ── Queue ──
  REDIS_URL: z.string().startsWith('redis'),
  /**
   * Key prefix, so several environments can share one Redis safely.
   * Defaults to "clinic-<database name>", so e.g. dev and test never take each other's jobs.
   */
  QUEUE_PREFIX: z.string().optional(),
  /** Run background workers inside this process (default). Set false on API-only instances. */
  RUN_WORKERS: z.stringbool().default(true),

  // ── WhatsApp (Meta Cloud API). All optional: without them only the test number (mock) works. ──
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_GRAPH_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v27.0'),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(16).optional(),
  /** Facebook Login for Business configuration ID for Embedded Signup (v4). */
  META_ES_CONFIG_ID: z.string().optional(),
  META_GRAPH_BASE_URL: z.url().default('https://graph.facebook.com'),
  /** Allow clinics to use a simulated WhatsApp number (demos, staging). Always off in production unless set. */
  WHATSAPP_ALLOW_MOCK: z.stringbool().optional(),
  /**
   * Development and testing only: lets a clinic owner connect Meta's developer test number by pasting
   * its IDs and an access token from the App Dashboard, without Embedded Signup or Meta's approvals.
   * Refused in production.
   */
  WHATSAPP_DEV_CONNECT: z.stringbool().default(false),

  // ── AI receptionist ──
  /** rules = built-in assistant (free, no AI model). gemini/openai need a key and a model ID, and usually cost money per use. */
  // 'mock' is the old name for the free built-in engine; kept so older .env files still work.
  LLM_PROVIDER: z.preprocess((v) => (v === 'mock' ? 'rules' : v), z.enum(['rules', 'gemini', 'openai']).default('rules')),
  /** Exact model ID from the provider's current model list, e.g. a Gemini Flash or GPT mini model. */
  LLM_MODEL: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  /** Override the provider's API base URL (proxies, tests). */
  LLM_BASE_URL: z.url().optional(),
  /** Speech-to-text model for patients' voice notes (OpenAI only; Gemini uses LLM_MODEL). */
  LLM_TRANSCRIBE_MODEL: z.string().default('gpt-4o-mini-transcribe'),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  // Blank values mean "not set" (docker compose passes `${X:-}` as an empty string).
  const present = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== ''));
  const parsed = envSchema.safeParse(present);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${problems}\nSee docs/ENVIRONMENT_VARIABLES.md`);
  }
  if (parsed.data.EMAIL_PROVIDER === 'resend' && !parsed.data.RESEND_API_KEY) {
    throw new Error('Invalid configuration: RESEND_API_KEY is required when EMAIL_PROVIDER=resend');
  }
  // console/file/memory would put password-reset links in logs or on disk: real email only in production.
  if (parsed.data.NODE_ENV === 'production' && parsed.data.EMAIL_PROVIDER !== 'resend') {
    throw new Error('Invalid configuration: EMAIL_PROVIDER must be a real provider (resend) in production');
  }
  const d = parsed.data;
  if (d.WHATSAPP_DEV_CONNECT) {
    if (d.NODE_ENV === 'production') {
      throw new Error('Invalid configuration: WHATSAPP_DEV_CONNECT (developer test connections) is not allowed in production');
    }
    // Receiving the test number's messages needs the webhook settings; Embedded Signup (META_ES_CONFIG_ID) is optional here.
    if (!d.META_APP_ID || !d.META_APP_SECRET || !d.META_WEBHOOK_VERIFY_TOKEN) {
      throw new Error('Invalid configuration: WHATSAPP_DEV_CONNECT needs META_APP_ID, META_APP_SECRET and META_WEBHOOK_VERIFY_TOKEN');
    }
  } else {
    const meta = [d.META_APP_ID, d.META_APP_SECRET, d.META_WEBHOOK_VERIFY_TOKEN, d.META_ES_CONFIG_ID];
    if (meta.some(Boolean) && !meta.every(Boolean)) {
      throw new Error('Invalid configuration: set all of META_APP_ID, META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN and META_ES_CONFIG_ID, or none');
    }
  }
  d.WHATSAPP_ALLOW_MOCK ??= d.NODE_ENV !== 'production';
  if (d.LLM_PROVIDER !== 'rules') {
    const key = d.LLM_PROVIDER === 'gemini' ? d.GEMINI_API_KEY : d.OPENAI_API_KEY;
    if (!key || !d.LLM_MODEL) throw new Error(`Invalid configuration: LLM_PROVIDER=${d.LLM_PROVIDER} needs ${d.LLM_PROVIDER === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY'} and LLM_MODEL`);
  }
  d.QUEUE_PREFIX ??= `clinic-${new URL(d.DATABASE_URL).pathname.slice(1) || 'db'}`;
  return d;
}

/** True when real WhatsApp (Meta Cloud API) is configured. */
export const metaConfigured = (env: Env) => !!(env.META_APP_ID && env.META_APP_SECRET && env.META_WEBHOOK_VERIFY_TOKEN && env.META_ES_CONFIG_ID);

/** Developer test connections may only send on non-production servers (a second check after validateEnv). */
export const developerConnectionsAllowed = (env: Pick<Env, 'NODE_ENV'>) => env.NODE_ENV !== 'production';

export const ENV = Symbol('ENV');
