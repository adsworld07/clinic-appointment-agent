import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

/**
 * Browser end-to-end tests. Starts a real API (against the TEST database) and the web app,
 * then drives Chromium through the product like a clinic owner would.
 * Fake data only. Emails are written to e2e/.outbox instead of being sent.
 */
process.loadEnvFile(path.resolve(__dirname, "../api/.env"));

export const WEB_PORT = 3100;
export const API_PORT = 4100;
export const OUTBOX = path.resolve(__dirname, "e2e/.outbox");

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node dist/main.js",
      cwd: path.resolve(__dirname, "../api"),
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: "test",
        PORT: String(API_PORT),
        APP_URL: `http://localhost:${WEB_PORT}`,
        API_URL: `http://localhost:${API_PORT}`,
        DATABASE_URL: process.env.TEST_DATABASE_URL!,
        DATABASE_ADMIN_URL: process.env.TEST_DATABASE_ADMIN_URL!,
        EMAIL_PROVIDER: "file",
        EMAIL_OUTBOX_DIR: OUTBOX,
        THROTTLE_LIMIT: "100000",
        AUTH_THROTTLE_LIMIT: "100000",
        // The tests expect the free built-in assistant, whatever the developer's .env uses.
        LLM_PROVIDER: "rules",
      },
    },
    {
      command: `pnpm exec next dev -p ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { NEXT_PUBLIC_API_URL: `http://localhost:${API_PORT}`, NEXT_TELEMETRY_DISABLED: "1", NEXT_DIST_DIR: ".next-e2e" },
    },
  ],
});
