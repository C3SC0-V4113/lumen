import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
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
