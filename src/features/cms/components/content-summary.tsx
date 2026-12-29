import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { t, type Locale } from '@/i18n';

import { StateBadge } from './state-badge';
import { sectionLabel } from '../shared/navigation';

import type { Overview } from '../server/overview';

interface Props {
  lang: Locale;
  content: NonNullable<Overview['content']>;
}

export function ContentSummary({ lang, content }: Props) {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {(['team', 'games', 'jobs'] as const).map((section) => {
        const states = content[section];
        const total = states.reduce((sum, state) => sum + state.total, 0);
        return (
          <Card key={section}>
            <CardHeader>
              <CardTitle>
                <h3>{t(lang, sectionLabel(section))}</h3>
              </CardTitle>
              <CardDescription>
                <span className="font-mono text-2xl text-foreground tabular-nums">{total}</span>{' '}
                {t(lang, 'cms.overview.total')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-2">
                {states.length === 0
                  ? t(lang, 'cms.overview.none')
                  : states.map(({ state, total: count }) => (
                      <StateBadge key={state} lang={lang} state={state} total={count} />
                    ))}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
