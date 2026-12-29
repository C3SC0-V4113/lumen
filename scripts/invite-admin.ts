import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';

import { serializeSeedQuery } from './seed-sql';
import * as schema from '../src/db/schema';
import { randomToken } from '../src/features/auth/server/crypto';
import { operatorInvitationStatements } from '../src/features/auth/server/links';
import { createInvitationSchema } from '../src/features/auth/shared/schemas';
import { getLocalizedPath } from '../src/i18n';
import { shouldRedirectToHttps } from '../src/lib/security-headers';

import type { Db } from '../src/db';

/**
 * Creates an admin invitation without a signed-in admin: the first account, or a way back in when
 * no admin can sign in. It needs write access to the database, which is the authorization.
 *
 * The link is printed once. The SQL holds only the token's hash.
 */
const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    locale: { type: 'string', default: 'en' },
    origin: { type: 'string', default: 'http://localhost:4321' },
    sql: { type: 'string' },
  },
});

/** The link is a credential, so it may only point at an exact origin, over HTTPS unless local. */
function linkOrigin(value: string) {
  const url = URL.canParse(value) ? new URL(value) : null;
  // `href` equals the origin only without credentials, path, query or fragment.
  if (!url || url.href !== `${url.origin}/`) return null;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return shouldRedirectToHttps(url.protocol, url.hostname) ? null : url.origin;
}

const origin = linkOrigin(values.origin);
if (!origin) {
  console.error('--origin must be an https:// origin with no path, or http:// on this machine.');
  process.exit(2);
}
const input = createInvitationSchema.safeParse({ ...values, role: 'admin' });
if (!input.success) {
  console.error(
    'Usage: pnpm run auth:invite-admin --email you@example.com --name "Your name" ' +
      '[--locale en|es] [--origin https://…] [--sql file.sql]'
  );
  process.exit(2);
}

const { locale, ...invitation } = input.data;
const token = randomToken();
const db = drizzle(new Database(':memory:'), { schema }) as unknown as Db;
const sql = operatorInvitationStatements(db, invitation, { token, now: Date.now() })
  .map((statement) => {
    const query = statement.toSQL();
    return `${serializeSeedQuery(query.sql, query.params)};\n`;
  })
  .join('');

if (values.sql) {
  try {
    // `wx` refuses an existing file or link, whose owner and permissions would otherwise remain.
    writeFileSync(values.sql, sql, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    console.error(`Could not create ${values.sql}: ${reason}`);
    process.exit(1);
  }
  console.warn(
    `Wrote ${values.sql}. The link works after you run it against the database. Then delete it.`
  );
} else {
  const directory = mkdtempSync(join(tmpdir(), 'lumen-invite-'));
  try {
    const file = join(directory, 'invite.sql');
    writeFileSync(file, sql, { mode: 0o600 });
    execFileSync(
      'pnpm',
      ['exec', 'wrangler', 'd1', 'execute', 'lumen-local', '--local', '--file', file],
      { stdio: ['ignore', 'ignore', 'inherit'] }
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const link = new URL(getLocalizedPath('/cms/invite', locale), origin);
link.searchParams.set('token', token);
process.stdout.write(`${link.href}\n`);
