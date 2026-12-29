// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { invitation } from '../../src/db/schema';
import { findInvitationEmail } from '../../src/features/auth/server/links';
import { createLocalD1 } from '../helpers/d1';

// Each case starts the script in a process of its own.
vi.setConfig({ testTimeout: 60_000 });

const directory = mkdtempSync(join(tmpdir(), 'lumen-invite-test-'));
let local: Awaited<ReturnType<typeof createLocalD1>>;

beforeAll(async () => {
  local = await createLocalD1();
}, 60_000);

afterAll(async () => {
  rmSync(directory, { recursive: true, force: true });
  await local.dispose();
});

function run(origin: string, file: string) {
  const options = ['--email', 'Owner@Example.com', '--name', "O'Hara", '--sql', file];
  return spawnSync(
    'node_modules/.bin/tsx',
    ['scripts/invite-admin.ts', ...options, '--origin', origin],
    { encoding: 'utf8' }
  );
}

describe('first admin invitation script', () => {
  it('writes a private file whose SQL makes the printed link work', async () => {
    const file = join(directory, 'invite.sql');
    const { status, stdout } = run('https://lumen.test', file);
    expect(status).toBe(0);
    const link = new URL(stdout.trim());
    expect(link.origin + link.pathname).toBe('https://lumen.test/cms/invite');
    const token = link.searchParams.get('token') ?? '';

    expect(statSync(file).mode & 0o777).toBe(0o600);
    const sql = readFileSync(file, 'utf8');
    expect(sql).not.toContain(token);
    const statements = sql.split(';\n').filter(Boolean);
    await local.d1.batch(statements.map((statement) => local.d1.prepare(statement)));
    expect(await findInvitationEmail(local.db, token)).toBe('owner@example.com');
    const [row] = await local.db.select().from(invitation);
    expect(row).toMatchObject({ role: 'admin', createdBy: null, issuerVersion: null });
  });

  it('never replaces an existing file, and prints no link then', () => {
    const file = join(directory, 'existing.sql');
    writeFileSync(file, 'keep me', { mode: 0o644 });
    const { status, stdout } = run('https://lumen.test', file);
    expect(status).toBe(1);
    expect(stdout).toBe('');
    expect(readFileSync(file, 'utf8')).toBe('keep me');
  });

  it.each([
    'http://lumen.test',
    'javascript:alert(1)',
    'mailto:a@b.co',
    'https://user:pass@lumen.test',
    'https://lumen.test/path',
    'not a url',
  ])('refuses the origin %s before writing anything', (origin) => {
    const file = join(directory, 'refused.sql');
    const { status, stdout } = run(origin, file);
    expect(status).toBe(2);
    expect(stdout).toBe('');
    expect(existsSync(file)).toBe(false);
  });
});
