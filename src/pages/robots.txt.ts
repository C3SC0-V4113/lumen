import { SITE_ENV, SITE_URL } from 'astro:env/server';

import { buildRobotsTxt } from '../lib/seo';

import type { APIRoute } from 'astro';

export const GET: APIRoute = () =>
  new Response(buildRobotsTxt(SITE_ENV, SITE_URL), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
