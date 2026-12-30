// Points the app at the TEST database and swaps real side-effects for in-memory fakes.
import 'dotenv/config';

const required = ['TEST_DATABASE_URL', 'TEST_DATABASE_ADMIN_URL', 'TEST_DATABASE_MIGRATOR_URL'];
for (const k of required) {
  if (!process.env[k]) throw new Error(`${k} is not set. Run scripts/setup-local-db.sh first.`);
}
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.DATABASE_ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL;
process.env.EMAIL_PROVIDER = 'memory';
process.env.THROTTLE_LIMIT = '100000';
process.env.AUTH_THROTTLE_LIMIT = '100000';
process.env.APP_URL ??= 'http://localhost:3000';
process.env.API_URL ??= 'http://localhost:4000';
process.env.EMAIL_FROM ??= 'test@localhost';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-test-access-secret-0000';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-test-refresh-secret-000';
process.env.ENCRYPTION_KEY ??= 'test-encryption-key-test-encryption-key-00';
process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';
process.env.QUEUE_PREFIX = `test-${process.pid}`;
process.env.META_APP_SECRET = 'test-meta-app-secret';
process.env.META_APP_ID = '1234567890';
process.env.META_WEBHOOK_VERIFY_TOKEN = 'test-verify-token-0123456789';
process.env.META_ES_CONFIG_ID = 'test-config-id';
process.env.META_GRAPH_BASE_URL = 'http://graph.invalid';
process.env.WHATSAPP_ALLOW_MOCK = 'true';
// Tests use the free built-in assistant engine unless a test swaps in a scripted provider; never a paid AI model.
process.env.LLM_PROVIDER = 'rules';
// Developer test connections are off unless a test turns them on.
delete process.env.WHATSAPP_DEV_CONNECT;
delete process.env.META_GRAPH_API_VERSION; // tests expect the default Graph API version
