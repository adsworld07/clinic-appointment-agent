import { defineConfig } from 'vitest/config';

/** The assistant evaluation: `pnpm --filter api eval` (uses the AI engine configured in .env). */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/eval/**/*.eval.ts'],
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/eval/eval-env.ts'],
    fileParallelism: false,
    testTimeout: 60 * 60_000,
    hookTimeout: 120_000,
  },
});
