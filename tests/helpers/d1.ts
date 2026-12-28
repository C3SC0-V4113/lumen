import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getPlatformProxy } from 'wrangler';

import { getDb } from '../../src/db';

/**
 * A real local D1 in workerd, empty and not persisted, with every migration applied. Slower than
 * the SQLite helper; use it when `batch` atomicity or concurrent requests matter.
 */
export async function createLocalD1() {
  const directory = mkdtempSync(join(tmpdir(), 'lumen-d1-'));
  const configPath = join(directory, 'wrangler.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'lumen-test',
      compatibility_date: '2026-10-30',
      d1_databases: [{ binding: 'DB', database_name: 'test', database_id: 'test' }],
    })
  );
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath, persist: false });

  const journal = JSON.parse(readFileSync('migrations/meta/_journal.json', 'utf8')) as {
    entries: Array<{ idx: number; tag: string }>;
  };
  for (const { tag } of journal.entries.sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(`migrations/${tag}.sql`, 'utf8')
      .split('--> statement-breakpoint')
      .map((statement) => statement.trim())
      .filter(Boolean);
    await proxy.env.DB.batch(statements.map((statement) => proxy.env.DB.prepare(statement)));
  }

  return {
    d1: proxy.env.DB,
    db: getDb(proxy.env.DB),
    dispose: async () => {
      await proxy.dispose();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
