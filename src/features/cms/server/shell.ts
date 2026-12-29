import { actions } from 'astro:actions';
import { env } from 'cloudflare:workers';

import { getDb } from '@/db';

import { getNavCounts, getOverview } from './overview';
import { countedSections, navigationFor, type NavCounts } from '../shared/navigation';

import type { CurrentSession } from '@/features/auth/server/request';
import type { AstroGlobal } from 'astro';

function logCmsFailure(step: string, error: unknown) {
  console.error(`[cms] ${step} failed:`, error instanceof Error ? error.name : 'Unknown error');
}

/** The person behind a CMS page. The guard already refused everybody else, so this fails closed. */
export function currentPerson(astro: AstroGlobal): CurrentSession['user'] {
  const { session } = astro.locals;
  if (!session) throw new Error('A CMS page was rendered without passing the guard');
  return session.user;
}

/**
 * What the frame around every CMS page needs. `known` holds the counts that the page has read
 * already. Without the others the menu still works.
 */
export async function loadShell(astro: AstroGlobal, known: NavCounts = {}) {
  const { name, email, role } = currentPerson(astro);
  const signOut = astro.getActionResult(actions.auth.signOut);
  const missing = countedSections(role).filter((section) => known[section] === undefined);
  const counts = await getNavCounts(getDb(env.DB), missing).catch((error: unknown) => {
    logCmsFailure('menu counts', error);
    return {};
  });
  return {
    person: { name, email, role },
    navigation: navigationFor(role, { ...known, ...counts }),
    // Written by the sidebar in the browser. Reading it here avoids a jump after loading.
    sidebarOpen: astro.cookies.get('sidebar_state')?.value !== 'false',
    signOutAction: String(actions.auth.signOut),
    signOutError: signOut?.error ? ('cms.signOutFailed' as const) : null,
  };
}

/** Null when the database did not answer; the page says so. */
export async function loadOverview(astro: AstroGlobal) {
  const person = currentPerson(astro);
  return getOverview(getDb(env.DB), person).catch((error: unknown) => {
    logCmsFailure('overview', error);
    return null;
  });
}
