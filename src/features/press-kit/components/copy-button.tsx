import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';

interface CopyButtonProps {
  text: string;
  label: string;
  copiedLabel: string;
  failedLabel: string;
}

/** Copies a text that is also on the page; the toast is the accessible announcement. */
export function CopyButton({ text, label, copiedLabel, failedLabel }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.add({ type: 'success', title: copiedLabel });
    } catch {
      toast.add({ type: 'error', title: failedLabel });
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
