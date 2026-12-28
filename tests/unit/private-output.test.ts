// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { isApiPath, isCmsPath } from '@/lib/cms-path';

import config from '../../astro.config.mjs';

/**
 * Cloudflare serves static files and redirects without running the middleware, so the guard never
 * sees them. Nothing private may become one.
 */
const isPrivate = (path: string) => isCmsPath(path) || isApiPath(path);
/** A route like `/[...path]` could generate a private address. */
const couldBePrivate = (route: string) => isPrivate(route) || /^(?:\/es)?\/\[/.test(route);
const isPrerendered = (source: string) => /\bprerender\s*=(?!\s*false\b)/.test(source);

const filesIn = (directory: string) =>
  existsSync(directory)
    ? readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => `${entry.parentPath}/${entry.name}`)
    : [];
const pages = filesIn('src/pages').map((file) => ({
  route: file.slice('src/pages'.length).replace(/(?:\/index)?\.\w+$/, '') || '/',
  source: readFileSync(file, 'utf8'),
}));
const redirectSources = (rules: string) =>
  rules
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((source) => source.startsWith('/'));

describe('private addresses always reach the middleware', () => {
  it('prerenders none of them', () => {
    expect(pages.filter(({ route }) => isPrivate(route)).length).toBeGreaterThanOrEqual(8);
    const exposed = pages.filter(
      ({ route, source }) => couldBePrivate(route) && isPrerendered(source)
    );
    expect(exposed.map(({ route }) => route)).toEqual([]);
    expect(config.output).toBe('server');
  });

  it('has no public file for them', () => {
    const files = filesIn('public').map((file) => file.slice('public'.length));
    expect(files).toContain('/favicon.svg');
    expect(files.filter(isPrivate)).toEqual([]);
  });

  it('has no static redirect from them', () => {
    const rules = existsSync('public/_redirects') ? readFileSync('public/_redirects', 'utf8') : '';
    const sources = [...Object.keys(config.redirects ?? {}), ...redirectSources(rules)];
    expect(sources.filter((source) => couldBePrivate(source) || source === '/*')).toEqual([]);
  });

  it('would notice one', () => {
    for (const path of ['/cms/help', '/es/cms/help.html', '/CMS/x', '/api/x', '/es/api/x'])
      expect([path, isPrivate(path)]).toEqual([path, true]);
    expect(couldBePrivate('/[...path]')).toBe(true);
    expect(couldBePrivate('/es/[page]')).toBe(true);
    expect(couldBePrivate('/team/[slug]')).toBe(false);
    expect(isPrerendered('export const prerender = true;')).toBe(true);
    expect(isPrerendered('export const prerender = false;')).toBe(false);
    expect(redirectSources('# note\n/cms/old /new 301\n')).toEqual(['/cms/old']);
  });
});
