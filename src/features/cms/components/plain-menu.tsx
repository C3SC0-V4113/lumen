import { buttonVariants } from '@/components/ui/button';
import { getLocalizedPath, t, type Locale } from '@/i18n';
import { navCurrent } from '@/lib/nav';

import { sectionLabel, type NavGroup } from '../shared/navigation';

const languages = { en: 'English', es: 'Español' } as const;

interface Props {
  lang: Locale;
  pathname: string;
  navigation: NavGroup[];
}

/**
 * The menu and the language for browsers without script, where neither the mobile menu nor the
 * preferences can open. Wide screens keep the sidebar, so there it only adds the language.
 */
export function PlainMenu({ lang, pathname, navigation }: Props) {
  const other = lang === 'en' ? 'es' : 'en';
  const link = buttonVariants({ variant: 'ghost', size: 'touch' });
  return (
    <noscript>
      <nav
        aria-label={t(lang, 'cms.menu')}
        className="flex flex-wrap gap-2 border-b bg-card px-2 py-2 md:px-6"
      >
        <div className="contents md:hidden">
          {navigation
            .flatMap(({ items }) => items)
            .map(({ id, path }) => {
              if (path === null) return null;
              const href = getLocalizedPath(path, lang);
              const current = navCurrent(pathname, href) === 'page' ? 'page' : undefined;
              return (
                <a key={id} href={href} aria-current={current} className={link}>
                  {t(lang, sectionLabel(id))}
                </a>
              );
            })}
        </div>
        <a href={getLocalizedPath(pathname, other)} lang={other} hrefLang={other} className={link}>
          {languages[other]}
        </a>
      </nav>
    </noscript>
  );
}
