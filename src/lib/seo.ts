import { getLocalizedPath } from '../i18n';

import type { Locale } from '../i18n';

export interface SitemapEntry {
  /** English (unprefixed) path. */
  path: string;
  /** Locales in which this page is publicly served. */
  locales: readonly Locale[];
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;');
}

const absolute = (siteUrl: string, path: string, locale: Locale) =>
  new URL(getLocalizedPath(path, locale), siteUrl).toString();

export function buildSitemap(entries: readonly SitemapEntry[], siteUrl: string): string {
  const urls = entries.flatMap((entry) =>
    entry.locales.map((locale) => {
      const alternates = entry.locales
        .map(
          (other) =>
            `<xhtml:link rel="alternate" hreflang="${other}" href="${escapeXml(absolute(siteUrl, entry.path, other))}"/>`
        )
        .concat(
          entry.locales.includes('en')
            ? [
                `<xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(absolute(siteUrl, entry.path, 'en'))}"/>`,
              ]
            : []
        )
        .join('');
      return `<url><loc>${escapeXml(absolute(siteUrl, entry.path, locale))}</loc>${alternates}</url>`;
    })
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.join('')}</urlset>\n`;
}

/**
 * Only production is indexable, but nothing is disallowed anywhere: a crawler must be able to fetch
 * a staging page to read its `noindex` header and meta tag. Outside production no sitemap is listed.
 */
export function buildRobotsTxt(siteEnv: string, siteUrl: string): string {
  if (siteEnv !== 'production') return 'User-agent: *\nAllow: /\n';
  return `User-agent: *\nAllow: /\n\nSitemap: ${new URL('/sitemap.xml', siteUrl).toString()}\n`;
}
