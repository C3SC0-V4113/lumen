import type { Page } from '@playwright/test';

interface Violation {
  directive: string;
  blockedURI: string;
  sourceFile: string;
  sample: string;
}
type Watched = Window & { __cspViolations?: Violation[] };

/** Records what the policy blocks, on every page loaded from now on. */
export function listenForCspViolations(page: Page) {
  return page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      ((window as Watched).__cspViolations ??= []).push({
        directive: event.violatedDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        sample: event.sample,
      });
    });
  });
}

/** What the policy has blocked on the current page. */
export const cspViolations = (page: Page) =>
  page.evaluate(() => (window as Watched).__cspViolations ?? []);
