import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/** Gives local and CI runs a throwaway BETTER_AUTH_SECRET. An existing value is never replaced. */
const file = '.dev.vars';
const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
if (!/^BETTER_AUTH_SECRET=/m.test(current)) {
  const separator = current && !current.endsWith('\n') ? '\n' : '';
  const line = `BETTER_AUTH_SECRET=${randomBytes(32).toString('base64url')}\n`;
  writeFileSync(file, `${current}${separator}${line}`, { mode: 0o600 });
}
