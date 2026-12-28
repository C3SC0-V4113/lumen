/// <reference types="astro/client" />

import type { CurrentSession } from '@/features/auth/server/request';

declare global {
  namespace App {
    interface Locals {
      errorPageFailed?: boolean;
      /** Language of the request that failed, kept because a rewrite may not keep the URL. */
      errorLocale?: 'en' | 'es';
      /** Set by the guard on every request that needs a session, and only there. */
      session?: CurrentSession;
    }
  }

  namespace Cloudflare {
    interface Env {
      /** A Worker secret, so Wrangler's generated types do not know it. It may be missing. */
      BETTER_AUTH_SECRET?: string;
    }
  }
}
