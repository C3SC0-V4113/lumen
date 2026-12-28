import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
    alias: {
      'astro:env/server': new URL('./tests/helpers/astro-env-server.ts', import.meta.url).pathname,
      'astro:middleware': new URL('./tests/helpers/astro-middleware.ts', import.meta.url).pathname,
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx}', 'tests/integration/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
