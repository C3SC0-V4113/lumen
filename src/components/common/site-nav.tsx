import { cn } from 'cn';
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

function NavLinks({ lang, pathname }: { lang: Locale; pathname: string }) {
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
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
              <SheetHeader>
                <SheetTitle>{t(lang, 'site.nav.menu')}</SheetTitle>
              </SheetHeader>
              <div className="flex min-w-0 flex-col gap-4 px-2">
                <NavigationMenu
                  aria-label={t(lang, 'site.nav.label')}
                  orientation="vertical"
                  className="max-w-none flex-none justify-start"
                >
                  <NavLinks lang={lang} pathname={pathname} />
                </NavigationMenu>
                <a
                  className={cn(
                    buttonVariants({ variant: 'lamp', size: 'touch' }),
                    'h-auto py-2 text-center whitespace-normal'
                  )}
                  href={getLocalizedPath('/driftlight', lang) + '#wishlist'}
                >
                  {t(lang, 'home.wishlist')}
                </a>
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}
