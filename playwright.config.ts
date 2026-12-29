import { randomBytes } from 'node:crypto';

import { defineConfig, devices } from '@playwright/test';

// Workers and the web server inherit this process's environment, so all of them see one value.
process.env.E2E_PASSWORD ??= randomBytes(18).toString('base64url');

const baseUrl = 'http://127.0.0.1:4174';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: baseUrl,
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command:
      'pnpm run auth:secret && pnpm run db:migrate:local && pnpm run db:seed:local && pnpm exec tsx tests/e2e/setup/accounts.ts && pnpm run build && pnpm exec astro preview --ignore-lock --host 127.0.0.1 --port 4174',
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
