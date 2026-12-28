import { SITE_ENV } from 'astro:env/server';
import { defineMiddleware } from 'astro:middleware';

import { getLocaleFromUrl } from './i18n';
import {
  getHttpsRedirectLocation,
  hardenResponse,
  renderErrorPageSafely,
} from './lib/security-headers';

export const onRequest = defineMiddleware(async (context, next) => {
  const { url } = context;
  const redirectLocation = getHttpsRedirectLocation(url);
  if (redirectLocation) {
    return hardenResponse(
      new Response(null, {
        status: 308,
        headers: { Location: redirectLocation },
      }),
      url,
      SITE_ENV
    );
  }

  try {
    return hardenResponse(await next(), url, SITE_ENV);
  } catch (error) {
    console.error(
      '[middleware] Request failed:',
      error instanceof Error ? error.name : 'Unknown error'
    );
    // Keep the first recorded language: the rewrite to /500 re-enters this middleware.
    context.locals.errorLocale ??= getLocaleFromUrl(url);
    return renderErrorPageSafely(context.locals, () => context.rewrite('/500'), url, SITE_ENV);
  }
});
