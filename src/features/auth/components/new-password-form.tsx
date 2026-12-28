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
import { newPasswordSchema } from '../shared/schemas';

import type { FieldErrors } from '../shared/messages';

interface Props {
  lang: Locale;
  purpose: 'invitation' | 'reset';
  csrf: string;
  token: string;
  email: string;
  /** Where the browser posts the form when the script has not loaded. */
  action: string;
  error: TranslationKey | null;
  /** Set, like `error`, when a post without script was refused. */
  fieldErrors: FieldErrors;
}

const purposes = {
  invitation: { action: actions.auth.acceptInvitation, submit: 'auth.invitation.submit' },
  reset: { action: actions.auth.resetPassword, submit: 'auth.reset.submit' },
} as const;

export function NewPasswordForm({
  lang,
  purpose,
  csrf,
  token,
  email,
  action,
  error,
  fieldErrors,
}: Props) {
  const alertId = useId();
  const { pending, formError, submit } = useAuthForm(purposes[purpose].action, error);
  const { register, handleSubmit, setFocus, formState } = useForm({
    resolver: zodResolver(newPasswordSchema),
    errors: fieldErrors,
    defaultValues: { csrf, locale: lang, token, password: '', confirmPassword: '' },
  });

  const onlyConfirmation = fieldErrors.confirmPassword !== undefined && !fieldErrors.password;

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
      <input type="hidden" {...register('token')} value={token} />
      <FieldGroup>
        {formError && <FormAlert id={alertId} lang={lang} message={formError} />}
        <AuthField
          lang={lang}
          label="auth.field.email"
          type="email"
          autoComplete="username"
          value={email}
          readOnly
        />
        <AuthField
          {...register('password')}
          lang={lang}
          label="auth.field.newPassword"
          hint="auth.field.passwordHint"
          type="password"
          autoComplete="new-password"
          required
          autoFocus={error !== null && !onlyConfirmation}
          error={formState.errors.password?.message}
          formMessageId={formError ? alertId : undefined}
        />
        <AuthField
          {...register('confirmPassword')}
          lang={lang}
          label="auth.field.confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          autoFocus={onlyConfirmation}
          error={formState.errors.confirmPassword?.message}
        />
        <Button type="submit" size="touch" disabled={pending}>
          {t(lang, pending ? 'auth.pending' : purposes[purpose].submit)}
        </Button>
      </FieldGroup>
    </form>
  );
}
