import { CircleAlert } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { t, type Locale, type TranslationKey } from '@/i18n';

export function FormAlert({ lang, message }: { lang: Locale; message: TranslationKey }) {
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{t(lang, 'auth.error.title')}</AlertTitle>
      <AlertDescription>{t(lang, message)}</AlertDescription>
    </Alert>
  );
}
