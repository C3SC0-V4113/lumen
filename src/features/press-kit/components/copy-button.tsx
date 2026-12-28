import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';

interface CopyButtonProps {
  text: string;
  label: string;
  copiedLabel: string;
  failedLabel: string;
  /** The id of a `role="status"` element in the server HTML, next to this button. */
  statusId: string;
}

/**
 * Copies a text that is also on the page. The result is written to a status region that exists in
 * the server HTML, so it is already known to assistive technology when the button appears. A
 * failure resets the success state and leaves the manual-copy instruction on the page.
 */
export function CopyButton({ text, label, copiedLabel, failedLabel, statusId }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  function announce(message: string) {
    const region = document.getElementById(statusId);
    if (!region) return;
    // Clearing first makes a repeated message announce again.
    region.textContent = '';
    window.setTimeout(() => {
      region.textContent = message;
    }, 50);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      announce(copiedLabel);
    } catch {
      setCopied(false);
      announce(failedLabel);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="touch"
      className="h-auto min-h-11 text-center whitespace-normal"
      onClick={() => void copy()}
    >
      {copied ? (
        <Check aria-hidden="true" data-icon="inline-start" />
      ) : (
        <Copy aria-hidden="true" data-icon="inline-start" />
      )}
      {label}
    </Button>
  );
}
