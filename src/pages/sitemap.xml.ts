import { SITE_URL } from 'astro:env/server';
import { env } from 'cloudflare:workers';

import { getDb } from '../db';
import { collectSitemapEntries } from '../features/seo/server/sitemap';
import { buildSitemap } from '../lib/seo';

import type { APIRoute } from 'astro';

export const GET: APIRoute = async () => {
  const entries = await collectSitemapEntries(getDb(env.DB));
  return new Response(buildSitemap(entries, SITE_URL), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
