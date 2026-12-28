import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('error pages', () => {
  it('render from dictionaries only, so a database outage cannot break the 500 page', () => {
    for (const file of [
      'src/pages/500.astro',
      'src/pages/404.astro',
      'src/components/common/error-page.astro',
    ]) {
      const source = read(file);
      expect(source).not.toMatch(/cloudflare:workers|\/db['"/]|queries|snapshots/u);
    }
  });

  it('keep the language of the failed request even if a rewrite drops the URL', () => {
    expect(read('src/middleware.ts')).toContain(
      'context.locals.errorLocale ??= getLocaleFromUrl(url)'
    );
    expect(read('src/pages/500.astro')).toContain('Astro.locals.errorLocale');
  });

  it('set their status in the page, not in a child component', () => {
    expect(read('src/pages/500.astro')).toContain('Astro.response.status = 500');
    expect(read('src/pages/404.astro')).toContain('Astro.response.status = 404');
  });
});
