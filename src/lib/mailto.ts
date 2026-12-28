const mailbox =
  /^([^\s@<>"',;:()[\]\\]+)@([\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)+)$/u;

/** One mailbox (`local@domain`), or null. No lists, names or display parts. */
export function parseMailbox(value: string): string | null {
  const address = value.trim();
  return mailbox.test(address) ? address : null;
}

/**
 * A `mailto:` href for one mailbox. The local part is encoded so that `?`, `#` and `%` keep their
 * meaning as part of the address; the visible label stays the readable address.
 */
export function mailtoHref(address: string): string {
  const at = address.lastIndexOf('@');
  return `mailto:${encodeURIComponent(address.slice(0, at))}@${address.slice(at + 1)}`;
}
