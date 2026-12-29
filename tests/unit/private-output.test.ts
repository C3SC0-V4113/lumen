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
/** Cloudflare also serves `/cms.html` at `/cms`, and `/cms/index.html` at `/cms/`. */
const servedAt = (file: string) => file.replace(/(?:\/index)?\.html$/i, '') || '/';
const isPrivateFile = (file: string) => isPrivate(file) || isPrivate(servedAt(file));

const namespaces = [['cms'], ['es', 'cms'], ['api'], ['es', 'api']];
/** Whether some value of its parameters puts a route in a private namespace, like `/es/c[rest]`. */
function couldBePrivate(route: string) {
  const segments = servedAt(route).toLowerCase().split('/').slice(1);
  return namespaces.some((namespace) => {
    for (const [index, name] of namespace.entries()) {
      const segment = segments[index] ?? '';
      const [start] = segment.split('[');
      // A rest parameter also takes everything that follows.
      if (segment.includes('[...')) return namespace.slice(index).join('/').startsWith(start);
      const pieces = segment.split(/\[[^\]]*\]/).map((piece) => piece.replace(/\W/g, '\\$&'));
      if (!new RegExp(`^${pieces.join('.*')}$`).test(name)) return false;
    }
    return true;
  });
}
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
    expect(pages.filter(({ route }) => couldBePrivate(route)).length).toBeGreaterThanOrEqual(8);
    const exposed = pages.filter(
      ({ route, source }) => couldBePrivate(route) && isPrerendered(source)
    );
    expect(exposed.map(({ route }) => route)).toEqual([]);
    expect(config.output).toBe('server');
  });

  it('has no public file for them', () => {
    const files = filesIn('public').map((file) => file.slice('public'.length));
    expect(files).toContain('/favicon.svg');
    expect(files.filter(isPrivateFile)).toEqual([]);
  });

  it('has no static redirect from them', () => {
    const rules = existsSync('public/_redirects') ? readFileSync('public/_redirects', 'utf8') : '';
    const sources = [...Object.keys(config.redirects ?? {}), ...redirectSources(rules)];
    expect(sources.filter((source) => couldBePrivate(source) || source === '/*')).toEqual([]);
  });

  it('would notice one', () => {
    const files = ['/cms', '/es/cms', '/api', '/es/api', '/CMS'].flatMap((path) => [
      path,
      `${path}.html`,
      `${path}/index.html`,
      `${path}/help.json`,
    ]);
    expect(files.filter((file) => !isPrivateFile(file))).toEqual([]);
    const harmless = ['/index.html', '/es.html', '/cms.svg', '/cmsx.html', '/team/cms.html'];
    expect(harmless.filter(isPrivateFile)).toEqual([]);

    const routes = [
      ...['/cms', '/es/cms/team/[slug]', '/cms.html', '/[page]', '/[page]/team', '/[...path]'],
      ...['/es/[page]', '/es/c[rest]', '/c[rest]', '/[start]ms', '/a[x]i/y', '/c[...rest]'],
      ...['/es/[...path]', '/e[x]/cms', '/[lang]/api', '/c[rest].html'],
    ];
    expect(routes.filter((route) => !couldBePrivate(route))).toEqual([]);
    const open = ['/', '/es', '/team/[slug]', '/es/team/[slug]', '/t[rest]', '/es/t[...rest]'];
    expect(open.filter(couldBePrivate)).toEqual([]);
    expect(isPrerendered('export const prerender = true;')).toBe(true);
    expect(isPrerendered('export const prerender = false;')).toBe(false);
    expect(redirectSources('# note\n/cms/old /new 301\n')).toEqual(['/cms/old']);
  });
});
