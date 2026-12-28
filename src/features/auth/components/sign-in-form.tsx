import { zodResolver } from '@hookform/resolvers/zod';
import { actions } from 'astro:actions';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { t, type Locale, type TranslationKey } from '@/i18n';

import { AuthField } from './auth-field';
import { FormAlert } from './form-alert';
import { useAuthForm } from './use-auth-form';
import { signInSchema } from '../shared/schemas';

interface Props {
  lang: Locale;
  csrf: string;
  /** Where the browser posts the form when the script has not loaded. */
  action: string;
  error: TranslationKey | null;
}

export function SignInForm({ lang, csrf, action, error }: Props) {
  const { pending, formError, submit } = useAuthForm(actions.auth.signIn, error);
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(signInSchema),
    defaultValues: { csrf, email: '', password: '' },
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
      <FieldGroup>
        {formError && <FormAlert lang={lang} message={formError} />}
        <AuthField
          {...register('email')}
          lang={lang}
          label="auth.field.email"
          type="email"
          autoComplete="username"
          required
          error={formState.errors.email?.message}
        />
        <AuthField
          {...register('password')}
          lang={lang}
          label="auth.field.password"
          type="password"
          autoComplete="current-password"
          required
          error={formState.errors.password?.message}
        />
        <Button type="submit" size="touch" disabled={pending}>
          {t(lang, pending ? 'auth.pending' : 'auth.signIn.submit')}
        </Button>
      </FieldGroup>
    </form>
  );
}
