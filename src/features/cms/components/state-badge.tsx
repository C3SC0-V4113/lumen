import { Badge } from '@/components/ui/badge';
import { t, type Locale } from '@/i18n';

import type { jobStates, publicationStates } from '@/db/enums';

type State = (typeof publicationStates)[number] | (typeof jobStates)[number];

const variants = {
  draft: 'secondary',
  review: 'warning',
  published: 'success',
  hidden: 'outline',
  open: 'success',
  closed: 'outline',
  filled: 'info',
} as const satisfies Record<State, string>;

export function StateBadge({ lang, state, total }: { lang: Locale; state: State; total?: number }) {
  return (
    <Badge variant={variants[state]}>
      {t(lang, `cms.state.${state}`)}
      {total !== undefined && <span className="font-mono tabular-nums">{total}</span>}
    </Badge>
  );
}
