import 'dotenv/config';
import { execSync } from 'node:child_process';
import pg from 'pg';

/** Brings the test database schema up to date and wipes all data once before the run. */
export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_MIGRATOR_URL;
  if (!url) throw new Error('TEST_DATABASE_MIGRATOR_URL is not set. Run scripts/setup-local-db.sh first.');
  if (!/clinic_test|_test\b/.test(url)) throw new Error('Refusing to wipe a database that is not a test database');
  execSync('npx prisma migrate deploy', { stdio: 'inherit', env: { ...process.env, PRISMA_TARGET: 'test' } });
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const { rows } = await client.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
  );
  if (rows.length) await client.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} CASCADE`);
  await client.end();
}
