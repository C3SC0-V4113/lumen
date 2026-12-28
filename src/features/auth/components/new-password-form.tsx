import { zodResolver } from '@hookform/resolvers/zod';
import { actions } from 'astro:actions';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { t, type Locale, type TranslationKey } from '@/i18n';

import { AuthField } from './auth-field';
import { FormAlert } from './form-alert';
import { useAuthForm } from './use-auth-form';
import { newPasswordSchema } from '../shared/schemas';

interface Props {
  lang: Locale;
  purpose: 'invitation' | 'reset';
  csrf: string;
  token: string;
  email: string;
  /** Where the browser posts the form when the script has not loaded. */
  action: string;
  error: TranslationKey | null;
}

const purposes = {
  invitation: { action: actions.auth.acceptInvitation, submit: 'auth.invitation.submit' },
  reset: { action: actions.auth.resetPassword, submit: 'auth.reset.submit' },
} as const;

export function NewPasswordForm({ lang, purpose, csrf, token, email, action, error }: Props) {
  const { pending, formError, submit } = useAuthForm(purposes[purpose].action, error);
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(newPasswordSchema),
    defaultValues: { csrf, token, password: '', confirmPassword: '' },
  });

  return (
    <form
      method="POST"
      action={action}
      noValidate
      onSubmit={(event) => {
        const form = event.currentTarget;
        void handleSubmit(() => submit(form))(event);
      }}
    >
      <input type="hidden" {...register('csrf')} value={csrf} />
      <input type="hidden" {...register('token')} value={token} />
      <FieldGroup>
        {formError && <FormAlert lang={lang} message={formError} />}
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
          error={formState.errors.password?.message}
        />
        <AuthField
          {...register('confirmPassword')}
          lang={lang}
          label="auth.field.confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          error={formState.errors.confirmPassword?.message}
        />
        <Button type="submit" size="touch" disabled={pending}>
          {t(lang, pending ? 'auth.pending' : purposes[purpose].submit)}
        </Button>
      </FieldGroup>
    </form>
  );
}
