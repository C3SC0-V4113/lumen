import { expect, type Page } from '@playwright/test';

/**
 * The preferences island renders on the server as a plain button. A click before it hydrates only
 * focuses that button and no list opens, so a test that opens the language select right after
 * `goto` must wait for this first.
 */
export const waitForPreferencesHydration = (page: Page) =>
  expect(page.locator('astro-island[component-url*="prefs"]:not([ssr])')).toHaveCount(1);
