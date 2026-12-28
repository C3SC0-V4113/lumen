import { Menu } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { getLocalizedPath, t, type Locale } from '@/i18n';

const nav = [
  ['site.nav.driftlight', '/driftlight'],
  ['site.nav.team', '/team'],
  ['site.nav.pressKit', '/press-kit'],
] as const;

export function SiteNav({ lang }: { lang: Locale }) {
  return (
    <>
      <nav aria-label={t(lang, 'site.nav.label')} className="hidden items-center gap-7 md:flex">
        {nav.map(([key, href]) => (
          <a
            key={href}
            className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            href={getLocalizedPath(href, lang)}
          >
            {t(lang, key)}
          </a>
        ))}
      </nav>
      <div className="md:hidden">
        <Sheet>
          <SheetTrigger
            render={
              <Button
                variant="control"
                size="icon-touch"
                aria-label={t(lang, 'site.nav.openMenu')}
              />
            }
          >
            <Menu aria-hidden="true" data-icon="inline-start" />
          </SheetTrigger>
          <SheetContent side="right">
            <div className="space-y-4 p-6">
              <SheetHeader>
                <SheetTitle>{t(lang, 'site.nav.menu')}</SheetTitle>
              </SheetHeader>
              <nav aria-label={t(lang, 'site.nav.label')} className="flex flex-col gap-5 px-4 py-4">
                {nav.map(([key, href]) => (
                  <a key={href} className="text-lg" href={getLocalizedPath(href, lang)}>
                    {t(lang, key)}
                  </a>
                ))}
                <a
                  className="font-semibold text-primary"
                  href={getLocalizedPath('/driftlight', lang) + '#wishlist'}
                >
                  {t(lang, 'home.wishlist')}
                </a>
              </nav>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}
