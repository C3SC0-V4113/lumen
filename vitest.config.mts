import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const stub = (name: string) => fileURLToPath(new URL(`./tests/stubs/${name}.ts`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
    // Modules that Astro and workerd provide at run time.
    alias: {
      'astro:actions': stub('astro-actions'),
      'astro:env/server': stub('astro-env'),
      'astro:middleware': stub('astro-middleware'),
      'cloudflare:workers': stub('cloudflare-workers'),
    },
  },
  test: {
    environment: 'jsdom',
    restoreMocks: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'default',
          include: ['tests/unit/**/*.test.{ts,tsx}', 'tests/integration/**/*.test.{ts,tsx}'],
          exclude: ['tests/unit/middleware-error.test.ts'],
        },
      },
      {
        // Only the middleware test imports Astro virtual modules, so only it gets the stubs.
        extends: true,
        resolve: {
          alias: {
            'astro:env/server': new URL('./tests/helpers/astro-env-server.ts', import.meta.url)
              .pathname,
            'astro:middleware': new URL('./tests/helpers/astro-middleware.ts', import.meta.url)
              .pathname,
          },
        },
        test: { name: 'middleware', include: ['tests/unit/middleware-error.test.ts'] },
      },
    ],
  },
});
