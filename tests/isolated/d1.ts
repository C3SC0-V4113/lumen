import { execFileSync } from 'node:child_process';

/** Runs SQL against the isolated local D1 state the server under test is reading. */
export function d1(sql: string) {
  execFileSync(
    'pnpm',
    [
      'exec',
      'wrangler',
      'd1',
      'execute',
      'lumen-local',
      '--local',
      '--persist-to',
      '.wrangler/isolated',
      '--command',
      sql,
    ],
    { stdio: 'pipe' }
  );
}
