import { Fragment, type ReactNode } from 'react';

import Prefs from '@/components/common/prefs';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { SidebarProvider, SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { FormAlert } from '@/features/auth/components/form-alert';
import { getLocalizedPath, t, type Locale, type TranslationKey } from '@/i18n';

import { CmsSidebar } from './cms-sidebar';
import { UserMenu, type Person } from './user-menu';
import { sectionLabel, type NavGroup } from '../shared/navigation';

interface Props {
  lang: Locale;
  pathname: string;
  /** The page's own name, last in the breadcrumb. */
  title: string;
  person: Person;
  navigation: NavGroup[];
  sidebarOpen: boolean;
  signOutAction: string;
  signOutError: TranslationKey | null;
  children?: ReactNode;
}

/** The frame of every CMS page. The page itself arrives as server-rendered children. */
export function CmsShell({
  lang,
  pathname,
  title,
  person,
  navigation,
  sidebarOpen,
  signOutAction,
  signOutError,
  children,
}: Props) {
  const home = getLocalizedPath('/cms', lang);
  const parents =
    pathname.replace(/\/+$/, '') === home
      ? []
      : [{ href: home, label: t(lang, sectionLabel('overview')) }];

  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <CmsSidebar lang={lang} pathname={pathname} navigation={navigation} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 items-center gap-2 border-b bg-card px-2 py-2 md:gap-4 md:px-6">
          <MenuTrigger lang={lang} />
          <Breadcrumb aria-label={t(lang, 'cms.breadcrumb')} className="min-w-0 flex-1">
            <BreadcrumbList>
              {parents.map(({ href, label }) => (
                <Fragment key={href}>
                  <BreadcrumbItem>
                    <BreadcrumbLink href={href}>{label}</BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                </Fragment>
              ))}
              <BreadcrumbItem>
                <BreadcrumbPage>{title}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          <div className="max-md:hidden">
            <Prefs lang={lang} surface="cms" />
          </div>
          <UserMenu lang={lang} person={person} signOutAction={signOutAction} />
        </header>
        <main
          id="main-content"
          tabIndex={-1}
          className="flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-6 md:px-8 md:py-8"
        >
          {signOutError && <FormAlert lang={lang} message={signOutError} />}
          {children}
        </main>
      </div>
    </SidebarProvider>
  );
}

function MenuTrigger({ lang }: { lang: Locale }) {
  const { isMobile, open } = useSidebar();
  const label = isMobile ? 'cms.openMenu' : open ? 'cms.collapseSidebar' : 'cms.expandSidebar';
  return <SidebarTrigger size="icon-touch" aria-label={t(lang, label)} />;
}
