import { CircleUser } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import { t, type Locale } from '@/i18n';

import { StateBadge } from './state-badge';

import type { publicationStates } from '@/db/enums';

interface Props {
  lang: Locale;
  /** Null when no profile is linked to the account. */
  state: (typeof publicationStates)[number] | null;
}

export function ProfileCard({ lang, state }: Props) {
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>
          <h2>{t(lang, 'cms.overview.profile.title')}</h2>
        </CardTitle>
        <CardDescription>{t(lang, 'cms.overview.profile.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        {state ? (
          <div className="flex flex-wrap items-center gap-2">
            {t(lang, 'cms.overview.profile.status')}
            <StateBadge lang={lang} state={state} />
          </div>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleUser aria-hidden="true" />
              </EmptyMedia>
              <EmptyDescription>{t(lang, 'cms.overview.profile.none')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </CardContent>
    </Card>
  );
}
