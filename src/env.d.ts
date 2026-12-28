/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    errorPageFailed?: boolean;
    /** Language of the request that failed, kept because a rewrite may not keep the URL. */
    errorLocale?: 'en' | 'es';
  }
}
