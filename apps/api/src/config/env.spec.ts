import { developerConnectionsAllowed, validateEnv } from './env.js';

const base = {
  APP_URL: 'https://app.example.test',
  API_URL: 'https://api.example.test',
  DATABASE_URL: 'postgresql://app:x@db:5432/clinic',
  DATABASE_ADMIN_URL: 'postgresql://admin:x@db:5432/clinic',
  REDIS_URL: 'redis://redis:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  ENCRYPTION_KEY: 'c'.repeat(32),
  EMAIL_FROM: 'no-reply@example.test',
};

describe('validateEnv (production safety)', () => {
  it('refuses email modes that would put reset links in logs or on disk', () => {
    for (const EMAIL_PROVIDER of ['console', 'file', 'memory']) {
      expect(() => validateEnv({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER })).toThrow(/real provider/);
    }
  });

  it('accepts a complete production configuration, with the simulated number off and the free assistant on', () => {
    const env = validateEnv({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_x' });
    expect(env.WHATSAPP_ALLOW_MOCK).toBe(false);
    expect(env.LLM_PROVIDER).toBe('rules');
    expect(env.RESEND_BASE_URL).toBe('https://api.resend.com');
  });

  it('treats blank settings as not set (docker compose passes them as empty strings)', () => {
    const env = validateEnv({ ...base, META_APP_ID: '', META_APP_SECRET: '', META_WEBHOOK_VERIFY_TOKEN: '', META_ES_CONFIG_ID: '', LLM_MODEL: '', GEMINI_API_KEY: '' });
    expect(env.META_APP_ID).toBeUndefined();
    expect(env.LLM_PROVIDER).toBe('rules');
  });

  it('requires all Meta settings together, and a key plus model for a paid AI', () => {
    expect(() => validateEnv({ ...base, META_APP_ID: '1' })).toThrow(/META_APP_SECRET/);
    expect(() => validateEnv({ ...base, LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' })).toThrow(/LLM_MODEL/);
  });
});

describe('validateEnv (WhatsApp developer test connections)', () => {
  const meta = { META_APP_ID: '1000000000', META_APP_SECRET: 'app-secret-placeholder', META_WEBHOOK_VERIFY_TOKEN: 'verify-token-placeholder-0000' };
  const prod = { ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_x' };

  it('is off unless asked for', () => {
    expect(validateEnv({ ...base, NODE_ENV: 'development' }).WHATSAPP_DEV_CONNECT).toBe(false);
    expect(validateEnv(prod).WHATSAPP_DEV_CONNECT).toBe(false);
  });
  it('is refused in production, so test credentials can never be connected there', () => {
    expect(() => validateEnv({ ...prod, ...meta, META_ES_CONFIG_ID: 'cfg', WHATSAPP_DEV_CONNECT: 'true' })).toThrow(/not allowed in production/);
  });
  it('works in development without an Embedded Signup configuration, but needs the webhook settings', () => {
    const env = validateEnv({ ...base, NODE_ENV: 'development', ...meta, WHATSAPP_DEV_CONNECT: 'true' });
    expect(env.WHATSAPP_DEV_CONNECT).toBe(true);
    expect(() => validateEnv({ ...base, NODE_ENV: 'development', WHATSAPP_DEV_CONNECT: 'true' })).toThrow(/needs META_APP_ID, META_APP_SECRET and META_WEBHOOK_VERIFY_TOKEN/);
  });
  it('blocks sending through a developer connection on a production server', () => {
    expect(developerConnectionsAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(developerConnectionsAllowed({ NODE_ENV: 'development' })).toBe(true);
  });
});
