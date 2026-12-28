import { Menu } from 'lucide-react';

import { Button, buttonVariants } from '@/components/ui/button';
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from '@/components/ui/navigation-menu';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { getLocalizedPath, t, type Locale } from '@/i18n';
import { navCurrent } from '@/lib/nav';

const nav = [
  ['site.nav.driftlight', '/driftlight'],
  ['site.nav.team', '/team'],
  ['site.nav.pressKit', '/press-kit'],
] as const;

function NavLinks({
  lang,
  pathname,
  wishlist = false,
}: {
  lang: Locale;
  pathname: string;
  wishlist?: boolean;
}) {
  return (
    <NavigationMenuList role="list" className="flex-col items-stretch md:flex-row">
      {nav.map(([key, href]) => {
        const current = navCurrent(pathname, href);
        return (
          <NavigationMenuItem key={href}>
            <NavigationMenuLink
              active={current !== undefined}
              aria-current={
                current === 'page' ? 'page' : current === 'section' ? 'true' : undefined
              }
              className="min-h-11"
              href={getLocalizedPath(href, lang)}
            >
              {t(lang, key)}
            </NavigationMenuLink>
          </NavigationMenuItem>
        );
      })}
      {wishlist && (
        <NavigationMenuItem className="mt-2">
          <a
            className={buttonVariants({ variant: 'lamp', size: 'touch' })}
            href={getLocalizedPath('/driftlight', lang) + '#wishlist'}
          >
            {t(lang, 'home.wishlist')}
          </a>
        </NavigationMenuItem>
      )}
    </NavigationMenuList>
  );
}

export function SiteNav({ lang, pathname }: { lang: Locale; pathname: string }) {
  return (
    <>
      <NavigationMenu aria-label={t(lang, 'site.nav.label')} className="hidden md:flex">
        <NavLinks lang={lang} pathname={pathname} />
      </NavigationMenu>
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
            <div className="flex flex-col gap-4 p-6">
              <SheetHeader>
                <SheetTitle>{t(lang, 'site.nav.menu')}</SheetTitle>
              </SheetHeader>
              <div className="px-2">
                <NavigationMenu
                  aria-label={t(lang, 'site.nav.label')}
                  orientation="vertical"
                  className="max-w-none flex-none justify-start"
                >
                  <NavLinks lang={lang} pathname={pathname} wishlist />
                </NavigationMenu>
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}
