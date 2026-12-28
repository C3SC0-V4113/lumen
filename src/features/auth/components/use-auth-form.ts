import { useState } from 'react';

import { authErrorKey } from '../shared/messages';

import type { TranslationKey } from '@/i18n';

interface ActionOutcome {
  data?: { location: string };
  error?: { code: string };
}

/**
 * Runs an auth action from a validated form. On success the browser loads the next page, so the
 * form stays pending until then and cannot be sent twice.
 */
export function useAuthForm(
  action: (data: FormData) => Promise<ActionOutcome>,
  initialError: TranslationKey | null
) {
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState(initialError);

  async function submit(form: HTMLFormElement) {
    setPending(true);
    setFormError(null);
    try {
      const { data, error } = await action(new FormData(form));
      if (data) {
        window.location.assign(data.location);
        return;
      }
      setFormError(authErrorKey(error?.code ?? ''));
    } catch {
      setFormError('auth.error.generic');
    }
    setPending(false);
  }

  return { pending, formError, submit };
}
