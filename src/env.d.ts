/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    errorPageFailed?: boolean;
  }
}

declare namespace Cloudflare {
  interface Env {
    /** A Worker secret, so Wrangler's generated types do not know it. It may be missing. */
    BETTER_AUTH_SECRET?: string;
  }
}
