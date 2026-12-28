import { zodResolver } from '@hookform/resolvers/zod';
import { actions } from 'astro:actions';
import { useId } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { t, type Locale, type TranslationKey } from '@/i18n';

import { AuthField } from './auth-field';
import { FormAlert } from './form-alert';
import { useAuthForm } from './use-auth-form';
import { signInSchema } from '../shared/schemas';

import type { FieldErrors } from '../shared/messages';

interface Props {
  lang: Locale;
  csrf: string;
  /** Where the browser posts the form when the script has not loaded. */
  action: string;
  error: TranslationKey | null;
  /** Set, like `error`, when a post without script was refused. */
  fieldErrors: FieldErrors;
  /** Kept from the refused post. */
  email: string;
  /** The page to come back to, when a session ended there. */
  next: string | null;
}

export function SignInForm({ lang, csrf, action, error, fieldErrors, email, next }: Props) {
  const alertId = useId();
  const { pending, formError, submit } = useAuthForm(actions.auth.signIn, error);
  const { register, handleSubmit, setFocus, formState } = useForm({
    resolver: zodResolver(signInSchema),
    errors: fieldErrors,
    defaultValues: { csrf, locale: lang, email, password: '', next: next ?? undefined },
  });

  return (
    <form
      method="POST"
      action={action}
      noValidate
      onSubmit={(event) => {
        const form = event.currentTarget;
        void handleSubmit(() => submit(form, () => setFocus('password')))(event);
      }}
    >
      <input type="hidden" {...register('csrf')} value={csrf} />
      <input type="hidden" {...register('locale')} value={lang} />
      {next && <input type="hidden" {...register('next')} value={next} />}
      <FieldGroup>
        {formError && <FormAlert id={alertId} lang={lang} message={formError} />}
        <AuthField
          {...register('email')}
          lang={lang}
          label="auth.field.email"
          type="email"
          autoComplete="username"
          required
          defaultValue={email}
          autoFocus={fieldErrors.email !== undefined}
          error={formState.errors.email?.message}
        />
        <AuthField
          {...register('password')}
          lang={lang}
          label="auth.field.password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus={error !== null && !fieldErrors.email}
          error={formState.errors.password?.message}
          formMessageId={formError ? alertId : undefined}
        />
        <Button type="submit" size="touch" disabled={pending}>
          {t(lang, pending ? 'auth.pending' : 'auth.signIn.submit')}
        </Button>
      </FieldGroup>
    </form>
  );
}
