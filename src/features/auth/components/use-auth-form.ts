import { useState } from 'react';

import { authErrorKey } from '../shared/messages';

import type { TranslationKey } from '@/i18n';

interface ActionOutcome {
  data?: { location: string };
  error?: { code: string };
}

/**
 * Runs an auth action from a validated form. On success the browser loads the next page, so the
 * form stays pending until then and cannot be sent twice. After a refusal `focusField` runs,
 * because the disabled button lost the focus. The alert announces the message by itself.
 */
export function useAuthForm(
  action: (data: FormData) => Promise<ActionOutcome>,
  initialError: TranslationKey | null
) {
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState(initialError);

  async function submit(form: HTMLFormElement, focusField: () => void) {
    setPending(true);
    setFormError(null);
    let refusal: TranslationKey;
    try {
      const { data, error } = await action(new FormData(form));
      if (data) {
        window.location.assign(data.location);
        return;
      }
      refusal = authErrorKey(error?.code ?? '');
    } catch {
      refusal = 'auth.error.generic';
    }
    setFormError(refusal);
    setPending(false);
    focusField();
  }

  return { pending, formError, submit };
}
