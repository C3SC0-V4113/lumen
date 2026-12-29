import { randomBytes } from 'node:crypto';

import { defineConfig, devices } from '@playwright/test';

// Workers and the web server inherit this process's environment, so all of them see one value.
process.env.E2E_PASSWORD ??= randomBytes(18).toString('base64url');

/**
 * A small HTTP suite with its own local D1 state and port, run in series on Chromium only. It
 * changes the database between requests (invalid embargo, stale policy, a failing table), which
 * the shared suite must never do. Nothing here ships in the app build: the failures are made in
 * this state directory, not in routes.
 */
const baseUrl = 'http://127.0.0.1:4175';
const state = '.wrangler/isolated';

export default defineConfig({
  testDir: './tests/isolated',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['html', { outputFolder: 'playwright-report-isolated' }]],
  outputDir: 'test-results/isolated',
  use: { baseURL: baseUrl, trace: 'on-first-retry' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: [
      // Before the build, which copies `.dev.vars`. An existing secret is kept.
      'pnpm run auth:secret',
      `rm -rf ${state}`,
      `pnpm exec wrangler d1 migrations apply lumen-local --local --persist-to ${state}`,
      'pnpm run db:seed:sql',
      `pnpm exec wrangler d1 execute lumen-local --local --persist-to ${state} --file scripts/seed.sql`,
      `LUMEN_E2E_STATE=${state} pnpm exec tsx tests/e2e/setup/accounts.ts`,
      // A standalone run always builds; the combined `test:e2e` sets LUMEN_REUSE_BUILD after it built.
      process.env.LUMEN_REUSE_BUILD ? 'true' : 'pnpm run build',
      `LUMEN_E2E_STATE=${state} pnpm exec astro preview --ignore-lock --host 127.0.0.1 --port 4175`,
    ].join(' && '),
    url: baseUrl,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
