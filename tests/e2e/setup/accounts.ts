import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hashPassword } from '../../../src/features/auth/server/password';

/**
 * Creates the E2E accounts in the local database. The password is random for each run and comes
 * from `playwright.config.ts`; nothing here can reach a remote database.
 */
const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('E2E_PASSWORD is set by playwright.config.ts');

const hash = await hashPassword(password);
const now = Date.now();
const statements = [`DELETE FROM user WHERE email LIKE '%@e2e.test';`];
// The reset test changes a password, so each browser project gets an account of its own.
const accounts = [
  ['admin', 'admin'],
  ['editor', 'editor'],
  ...['chromium', 'firefox', 'webkit'].map((project) => [`reset-${project}`, 'editor']),
];
for (const [name, role] of accounts) {
  const id = `e2e-${name}`;
  statements.push(
    `INSERT INTO user (id, name, email, role, created_at, updated_at)
     VALUES ('${id}', 'E2E ${name}', '${name}@e2e.test', '${role}', ${now}, ${now});`,
    `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
     VALUES ('${id}', '${id}', 'credential', '${id}', '${hash}', ${now}, ${now});`
  );
}

const directory = mkdtempSync(join(tmpdir(), 'lumen-e2e-'));
try {
  const file = join(directory, 'accounts.sql');
  writeFileSync(file, statements.join('\n'), { mode: 0o600 });
  execFileSync(
    'pnpm',
    ['exec', 'wrangler', 'd1', 'execute', 'lumen-local', '--local', '--file', file],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
