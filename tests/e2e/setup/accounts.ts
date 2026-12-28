import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hashPassword } from '../../../src/features/auth/server/password';

/**
 * Creates the E2E accounts in the local database. The password is random for each run and comes
 * from the Playwright configuration; nothing here can reach a remote database. `LUMEN_E2E_STATE`
 * names the state directory of the isolated suite.
 */
const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('E2E_PASSWORD is set by the Playwright configuration');

const state = process.env.LUMEN_E2E_STATE;

const hash = await hashPassword(password);
const now = Date.now();
// No screen deactivates people yet, so asking for a reset link for a "leaver" does it.
//
// Sessions of the "stuck" account cannot be deleted, to test a sign-out that D1 refuses. The trigger stays
// in the local database, so it names one account and lets expired sessions go.
const statements = [
  `DROP TRIGGER IF EXISTS e2e_stuck_session;`,
  `DROP TRIGGER IF EXISTS e2e_leaver;`,
  `DELETE FROM user WHERE email LIKE '%@e2e.test';`,
  `CREATE TRIGGER e2e_leaver AFTER INSERT ON password_reset
   WHEN NEW.user_id LIKE 'e2e-leaver-%'
   BEGIN
     UPDATE user SET active = 0, credential_version = credential_version + 1 WHERE id = NEW.user_id;
   END;`,
  `CREATE TRIGGER e2e_stuck_session BEFORE DELETE ON session
   WHEN OLD.user_id = 'e2e-stuck' AND OLD.expires_at > unixepoch() * 1000
   BEGIN SELECT RAISE(ABORT, 'unavailable'); END;`,
];
// Three tests change a password, so each browser project gets accounts of its own for them.
const accounts = [
  ['admin', 'admin'],
  ['editor', 'editor'],
  ['translator', 'translator'],
  ['contributor', 'contributor'],
  ['stuck', 'editor'],
  ...['chromium', 'firefox', 'webkit'].flatMap((project) => [
    [`reset-${project}`, 'editor'],
    [`plain-${project}`, 'editor'],
    [`device-${project}`, 'editor'],
    // Deactivated while signed in, by the trigger above.
    [`leaver-${project}`, 'editor'],
  ]),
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

// Kai has a profile, so the contributor account edits that one.
statements.push(`UPDATE user SET team_member_id = 'kai-moreno' WHERE id = 'e2e-contributor';`);

const directory = mkdtempSync(join(tmpdir(), 'lumen-e2e-'));
try {
  const file = join(directory, 'accounts.sql');
  writeFileSync(file, statements.join('\n'), { mode: 0o600 });
  execFileSync(
    'pnpm',
    [
      ...['exec', 'wrangler', 'd1', 'execute', 'lumen-local', '--local', '--file', file],
      ...(state ? ['--persist-to', state] : []),
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
