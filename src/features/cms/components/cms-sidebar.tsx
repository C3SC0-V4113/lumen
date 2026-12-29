import { cn } from 'cn';
import {
  Briefcase,
  CircleUser,
  FileText,
  Gamepad2,
  Images,
  LayoutDashboard,
  Newspaper,
  Settings,
  UserCog,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';

import { LogoMark } from '@/components/common/logo-mark';
import Prefs from '@/components/common/prefs';
import { Button } from '@/components/ui/button';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar';
import { getLocalizedPath, t, type Locale } from '@/i18n';
import { navCurrent } from '@/lib/nav';

import { sectionLabel, type NavGroup, type NavItem, type SectionId } from '../shared/navigation';

const icons: Record<SectionId, LucideIcon> = {
  overview: LayoutDashboard,
  profile: CircleUser,
  pages: FileText,
  team: Users,
  games: Gamepad2,
  jobs: Briefcase,
  press: Newspaper,
  media: Images,
  people: UserCog,
  settings: Settings,
};

interface Props {
  lang: Locale;
  pathname: string;
  navigation: NavGroup[];
}

export function CmsSidebar({ lang, pathname, navigation }: Props) {
  const { isMobile, setOpenMobile } = useSidebar();
  const hasUnavailable = navigation.some(({ items }) => items.some(({ path }) => path === null));

  return (
    <Sidebar
      collapsible="icon"
      mobileTitle={t(lang, 'cms.menu')}
      mobileDescription={t(lang, 'cms.menuDescription')}
    >
      <SidebarHeader className="flex-row items-center">
        <a
          href={getLocalizedPath('/cms', lang)}
          aria-label="Lumen CMS"
          className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-2 group-data-[collapsible=icon]:px-0"
        >
          <LogoMark />
          <span className="font-heading text-xl font-semibold group-data-[collapsible=icon]:hidden">
            Lumen
          </span>
          <span className="text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
            CMS
          </span>
        </a>
        {isMobile && (
          <Button
            variant="ghost"
            size="icon-touch"
            aria-label={t(lang, 'cms.closeMenu')}
            onClick={() => setOpenMobile(false)}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </SidebarHeader>
      <SidebarContent>
        {navigation.map((group) => (
          <nav
            key={group.id}
            aria-label={t(lang, `cms.group.${group.id}`)}
            className={cn(
              group.items.every(({ path }) => path === null) &&
                'group-data-[collapsible=icon]:hidden'
            )}
          >
            <SidebarGroup>
              <SidebarGroupLabel aria-hidden="true">
                {t(lang, `cms.group.${group.id}`)}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => (
                    <Section key={item.id} lang={lang} pathname={pathname} item={item} />
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </nav>
        ))}
        {hasUnavailable && (
          <p className="px-4 py-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
            {t(lang, 'cms.unavailableNote')}
          </p>
        )}
      </SidebarContent>
      <SidebarFooter className="md:hidden">
        <Prefs lang={lang} surface="cms" />
      </SidebarFooter>
    </Sidebar>
  );
}

function Section({ lang, pathname, item }: { lang: Locale; pathname: string; item: NavItem }) {
  const Icon = icons[item.id];
  const label = t(lang, sectionLabel(item.id));
  const name = item.count === null ? label : `${label}, ${item.count}`;
  const content = (
    <>
      <Icon aria-hidden="true" />
      <span className="min-w-0 flex-1 group-data-[collapsible=icon]:sr-only">{label}</span>
      {item.count !== null && (
        <span className="font-mono text-xs tabular-nums group-data-[collapsible=icon]:hidden">
          {item.count}
        </span>
      )}
    </>
  );

  // Collapsed, it would be an icon that nobody can use or ask about.
  if (item.path === null) {
    return (
      <SidebarMenuItem className="group-data-[collapsible=icon]:hidden">
        <SidebarMenuButton
          className="h-11"
          disabled
          aria-label={`${name}, ${t(lang, 'cms.unavailable')}`}
        >
          {content}
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }

  const href = getLocalizedPath(item.path, lang);
  // The start page contains every other page, so only an exact match marks it.
  const current = navCurrent(pathname, href);
  const active = current === 'page' || (current === 'section' && item.id !== 'overview');
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        className="h-11"
        isActive={active}
        tooltip={label}
        render={
          <a
            href={href}
            aria-label={name}
            aria-current={active ? (current === 'page' ? 'page' : 'true') : undefined}
          />
        }
      >
        {content}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
