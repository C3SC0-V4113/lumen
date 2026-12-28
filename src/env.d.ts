/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    errorPageFailed?: boolean;
    /** Language of the request that failed, kept because a rewrite may not keep the URL. */
    errorLocale?: 'en' | 'es';
  }
}

declare namespace Cloudflare {
  interface Env {
    /** A Worker secret, so Wrangler's generated types do not know it. It may be missing. */
    BETTER_AUTH_SECRET?: string;
  }
}
