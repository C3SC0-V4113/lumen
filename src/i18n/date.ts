import type { Locale } from './index';

const formats: Record<Locale, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }),
  es: new Intl.DateTimeFormat('es', { dateStyle: 'long', timeZone: 'UTC' }),
};

/** Dates are shown in UTC so the same date reads the same for every visitor. */
export function formatDate(value: number | Date, lang: Locale): string {
  return formats[lang].format(value);
}
