import { LogOut } from 'lucide-react';
import { useRef } from 'react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { t, type Locale } from '@/i18n';

import type { UserRole } from '@/db/enums';

export interface Person {
  name: string;
  email: string;
  role: UserRole;
}

interface Props {
  lang: Locale;
  person: Person;
  signOutAction: string;
}

function initials(name: string) {
  const words = name.trim().split(/\s+/);
  const letters = [words[0], words.length > 1 ? words[words.length - 1] : ''];
  return letters
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toLocaleUpperCase();
}

export function UserMenu({ lang, person, signOutAction }: Props) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} method="POST" action={signOutAction} className="flex items-center">
      <input type="hidden" name="locale" value={lang} />
      <noscript>
        <Button type="submit" variant="outline" size="touch">
          {t(lang, 'auth.signOut')}
        </Button>
      </noscript>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-touch"
              className="noscript:hidden"
              aria-label={`${t(lang, 'cms.account')}: ${person.name}`}
            />
          }
        >
          <Avatar>
            <AvatarFallback>{initials(person.name)}</AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel>
              <span className="flex flex-col gap-1 wrap-anywhere">
                <span>{t(lang, 'cms.signedInAs')}</span>
                <strong className="text-sm text-foreground">{person.name}</strong>
                <span>{person.email}</span>
                <span>{t(lang, `cms.role.${person.role}`)}</span>
              </span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="min-h-11" onClick={() => form.current?.requestSubmit()}>
            <LogOut aria-hidden="true" />
            {t(lang, 'auth.signOut')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </form>
  );
}
