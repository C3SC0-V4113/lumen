import { tf, type Locale } from '../../../i18n';

import type { Discipline } from './params';

export { contentLang, getContentNotices } from '../../../i18n/content';

export function getInitials(name: string): string {
  return name
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0] ?? '')
    .join('')
    .toUpperCase();
}

export function getFirstName(name: string): string {
  return name.trim().split(/\s+/u)[0] ?? name;
}

export function getCountText(
  lang: Locale,
  counts: { shown: number; total: number; filtered: boolean }
): string {
  const { shown, total, filtered } = counts;
  if (shown === 0) return tf(lang, 'team.count.none', {});
  if (filtered) {
    return shown === 1
      ? tf(lang, 'team.count.filteredOne', { total })
      : tf(lang, 'team.count.filtered', { count: shown, total });
  }
  return shown === 1
    ? tf(lang, 'team.count.one', {})
    : tf(lang, 'team.count.all', { count: shown });
}

export const disciplineKeys = {
  art: 'discipline.art',
  code: 'discipline.code',
  design: 'discipline.design',
  sound: 'discipline.sound',
  production: 'discipline.production',
} as const satisfies Record<Discipline, string>;
