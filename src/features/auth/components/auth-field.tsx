import { useId } from 'react';

import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { t, type Locale, type TranslationKey } from '@/i18n';

interface Props extends React.ComponentProps<typeof Input> {
  lang: Locale;
  label: TranslationKey;
  hint?: TranslationKey;
  /** A dictionary key produced by the shared schema. */
  error?: string;
  /** The id of a message about the whole form that this field should also announce. */
  formMessageId?: string;
}

export function AuthField({ lang, label, hint, error, formMessageId, ...props }: Props) {
  const id = useId();
  const describedBy = [formMessageId, hint && `${id}-hint`, error && `${id}-error`]
    .filter(Boolean)
    .join(' ');
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{t(lang, label)}</FieldLabel>
      <Input
        {...props}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className="h-11"
      />
      {hint && <FieldDescription id={`${id}-hint`}>{t(lang, hint)}</FieldDescription>}
      {error && <FieldError id={`${id}-error`}>{t(lang, error as TranslationKey)}</FieldError>}
    </Field>
  );
}
