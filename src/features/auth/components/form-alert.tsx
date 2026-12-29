import { CircleAlert } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { t, type Locale, type TranslationKey } from '@/i18n';

interface Props {
  lang: Locale;
  message: TranslationKey;
  id?: string;
}

export function FormAlert({ lang, message, id }: Props) {
  return (
    <Alert id={id} variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{t(lang, 'auth.error.title')}</AlertTitle>
      <AlertDescription>{t(lang, message)}</AlertDescription>
    </Alert>
  );
}
