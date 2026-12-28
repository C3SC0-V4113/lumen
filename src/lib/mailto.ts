const mailbox =
  /^([^\s@<>"',;:()[\]\\]+)@([\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)+)$/u;

/** One mailbox (`local@domain`), or null. No lists, names or display parts. */
export function parseMailbox(value: string): string | null {
  // Controls are rejected before trimming, so an encoded newline at an edge is not normalized away.
  if (/\p{Cc}/u.test(value)) return null;
  const address = value.trim();
  if (!mailbox.test(address)) return null;
  const local = address.slice(0, address.lastIndexOf('@'));
  return local.startsWith('.') || local.endsWith('.') || local.includes('..') ? null : address;
}

/**
 * A `mailto:` href for one mailbox. The local part is encoded so that `?`, `#` and `%` keep their
 * meaning as part of the address; the visible label stays the readable address.
 */
export function mailtoHref(address: string): string {
  const at = address.lastIndexOf('@');
  return `mailto:${encodeURIComponent(address.slice(0, at))}@${address.slice(at + 1)}`;
}
