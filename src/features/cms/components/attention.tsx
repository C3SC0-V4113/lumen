import { CircleCheck } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item';
import { t, type Locale } from '@/i18n';

import type { AttentionItem, Overview, ReviewItem, SpanishItem } from '../server/overview';
import type { ReactNode } from 'react';

const dateFormat = { dateStyle: 'medium', timeZone: 'UTC' } as const;
const dates = {
  en: new Intl.DateTimeFormat('en', dateFormat),
  es: new Intl.DateTimeFormat('es', dateFormat),
};

type Kind = 'review' | 'spanish';

interface AttentionCardProps<Entry> {
  lang: Locale;
  kind: Kind;
  list: { total: number; items: Entry[] };
  keyOf: (entry: Entry) => string;
  describe: (entry: Entry) => ReactNode;
  badge: (entry: Entry) => ReactNode;
}

function AttentionCard<Entry extends AttentionItem>({
  lang,
  kind,
  list,
  keyOf,
  describe,
  badge,
}: AttentionCardProps<Entry>) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{t(lang, `cms.overview.${kind}.title`)}</h3>
        </CardTitle>
        <CardDescription>{t(lang, `cms.overview.${kind}.description`)}</CardDescription>
        <CardAction>
          <Badge variant={list.total > 0 ? 'warning' : 'secondary'}>
            <span className="font-mono tabular-nums">{list.total}</span>
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        {list.items.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleCheck aria-hidden="true" />
              </EmptyMedia>
              <EmptyDescription>{t(lang, `cms.overview.${kind}.empty`)}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup>
            {list.items.map((entry) => (
              <Item key={keyOf(entry)} role="listitem" variant="outline" size="sm">
                <ItemContent className="min-w-0">
                  <ItemTitle className="wrap-anywhere">
                    {entry.name ?? t(lang, `cms.type.${entry.type}`)}
                  </ItemTitle>
                  <ItemDescription>{describe(entry)}</ItemDescription>
                </ItemContent>
                <ItemActions>{badge(entry)}</ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </CardContent>
    </Card>
  );
}

export function ReviewCard({
  lang,
  list,
}: {
  lang: Locale;
  list: NonNullable<Overview['review']>;
}) {
  return (
    <AttentionCard<ReviewItem>
      lang={lang}
      kind="review"
      list={list}
      keyOf={({ revision }) => revision}
      describe={({ type, sentAt }) =>
        `${t(lang, `cms.type.${type}`)} · ${t(lang, 'cms.overview.review.sent')} ${dates[lang].format(sentAt)}`
      }
      badge={({ locale }) => <Badge variant="outline">{t(lang, `cms.locale.${locale}`)}</Badge>}
    />
  );
}

export function SpanishCard({
  lang,
  list,
}: {
  lang: Locale;
  list: NonNullable<Overview['spanish']>;
}) {
  return (
    <AttentionCard<SpanishItem>
      lang={lang}
      kind="spanish"
      list={list}
      keyOf={({ type, id }) => `${type}:${id}`}
      describe={({ type }) => t(lang, `cms.type.${type}`)}
      badge={({ state }) => (
        <Badge variant={state === 'missing' ? 'warning' : 'info'}>
          {t(lang, `cms.overview.spanish.${state}`)}
        </Badge>
      )}
    />
  );
}
