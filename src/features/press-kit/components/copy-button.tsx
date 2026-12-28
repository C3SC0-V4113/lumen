import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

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
  const attempt = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function announce(message: string) {
    const region = document.getElementById(statusId);
    if (!region) return;
    // Clearing first makes a repeated message announce again; a pending write is cancelled.
    window.clearTimeout(timer.current);
    region.textContent = '';
    timer.current = window.setTimeout(() => {
      region.textContent = message;
    }, 50);
  }

  async function copy() {
    // Only the latest attempt may change the icon or the message.
    attempt.current += 1;
    // A write queued by an earlier attempt must not land while this one is pending.
    window.clearTimeout(timer.current);
    const current = attempt.current;
    try {
      await navigator.clipboard.writeText(text);
      if (current !== attempt.current) return;
      setCopied(true);
      announce(copiedLabel);
    } catch {
      if (current !== attempt.current) return;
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
