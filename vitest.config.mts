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
    include: ['tests/unit/**/*.test.{ts,tsx}', 'tests/integration/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
