import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { OUTBOX } from "../playwright.config";

/** Fresh, empty TEST database and an empty outbox before each run. Never touches the dev database. */
export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_MIGRATOR_URL;
  if (!url || !/clinic_test/.test(url)) throw new Error("Refusing to run: TEST_DATABASE_MIGRATOR_URL must point at clinic_test");
  execSync("npx prisma migrate deploy", {
    cwd: path.resolve(__dirname, "../../api"),
    stdio: "inherit",
    env: { ...process.env, PRISMA_TARGET: "test" },
  });
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const { rows } = await client.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'",
  );
  await client.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(", ")} CASCADE`);
  await client.end();
  rmSync(OUTBOX, { recursive: true, force: true });
}
