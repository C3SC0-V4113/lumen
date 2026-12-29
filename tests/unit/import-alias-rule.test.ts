// @vitest-environment node
import path from 'node:path';

import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';

import rule from '../../eslint-rules/import-alias.mjs';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const at = (file: string) => path.join(process.cwd(), file);
const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: 'latest', sourceType: 'module' },
});
const bad = (code: string, filename: string, count = 1) => ({
  code,
  filename: at(filename),
  errors: Array.from({ length: count }, () => ({ messageId: 'useAlias' as const })),
});
const ok = (code: string, filename: string) => ({ code, filename: at(filename) });

tester.run('import-alias', rule, {
  valid: [
    // A directory import is judged by the index it lands on.
    ok("import './';", 'src/i18n/date.ts'),
    ok("import './index';", 'src/i18n/date.ts'),
    ok("import '../';", 'src/features/team/components/a.tsx'),
    // The source root is the rule's own repository, not the directory ESLint runs from.
    { code: "import '../i18n';", filename: '/fixture/src/lib/a.ts' },
    ok("import '../i18n';", 'tests/unit/a.test.ts'),
    ok("import { x } from '../ui/button';", 'src/components/common/a.astro/1_1.js'),
    ok("import { x } from './x';", 'src/lib/a.ts'),
    ok("import { x } from '../shared/x';", 'src/features/team/components/a.tsx'),
    ok("import { x } from '../../shared/x';", 'src/features/team/components/deep/a.tsx'),
    ok("import { x } from '../ui/button';", 'src/components/common/a.astro'),
    ok("import { x } from '@/i18n';", 'src/lib/a.ts'),
    ok("import 'some-package/src/foo';", 'tests/unit/a.test.ts'),
    ok("import('../fixtures/src/example');", 'tests/unit/a.test.ts'),
    ok("vi.mock('../fixtures/src/example');", 'tests/unit/a.test.ts'),
    ok("import { x } from '../helpers/db';", 'tests/integration/a.test.ts'),
    ok("import config from '../../astro.config.mjs';", 'tests/unit/a.test.ts'),
    ok('import(`../../${name}`);', 'src/lib/a.ts'),
    // An Astro <script> is linted as a virtual `<file>.astro/<n>.ts`: it resolves from the .astro file.
    ok("import { x } from '../ui/button';", 'src/components/common/a.astro/1_0.ts'),
  ],
  invalid: [
    bad("import './i18n';", 'src/middleware.ts'),
    bad("import './i18n/index';", 'src/middleware.ts'),
    bad("import './i18n?raw';", 'src/middleware.ts'),
    bad("import '../../';", 'src/features/team/components/a.tsx'),
    {
      code: "import '../i18n';",
      filename: '/fixture/src/lib/a.ts',
      options: [{ root: '/fixture' }],
      errors: [{ messageId: 'useAlias' as const }],
    },
    {
      code: "import '../../src/db';",
      filename: '/fixture/tests/unit/a.test.ts',
      options: [{ root: '/fixture' }],
      errors: [{ messageId: 'useAlias' as const }],
    },
    bad("import './../../index.astro';", 'src/pages/es/cms/invite.astro'),
    bad("import '.././../index.astro';", 'src/pages/es/cms/invite.astro'),
    bad("vi['mock']('../../src/db');", 'tests/unit/a.test.ts'),
    bad("vi.doUnmock('../../src/db');", 'tests/unit/a.test.ts'),
    bad("import '../../i18n';", 'src/components/common/a.astro/1_1.js'),
    bad("import { x } from '../../../i18n';", 'src/features/team/components/a.tsx'),
    bad("import { x } from '../../components/ui/button';", 'src/features/team/components/a.tsx'),
    bad("import { x } from '../../content/server/x';", 'src/features/team/components/a.tsx'),
    bad("import { x } from '../i18n';", 'src/lib/seo.ts'),
    bad("export { t } from '../i18n';", 'src/lib/seo.ts'),
    bad("export * from '../i18n';", 'src/lib/seo.ts'),
    bad("import { x } from '../../i18n';", 'src/components/common/deep/a.astro'),
    bad("import { x } from './lib/x';", 'src/middleware.ts'),
    bad("import('../i18n');", 'src/lib/a.ts'),
    bad('import(`../i18n`);', 'src/lib/a.ts'),
    bad("type T = import('../i18n').Locale;", 'src/lib/a.ts'),
    bad("import x = require('../i18n');", 'src/lib/a.ts'),
    bad("const x = require('../i18n');", 'src/lib/a.ts'),
    bad("vi.mock('../i18n');", 'src/lib/a.ts'),
    bad("import 'x.css'; import './../i18n';", 'src/lib/a.ts'),
    bad("import { x } from '../../src/db';", 'tests/unit/a.test.ts'),
    bad("import('../../src/db');", 'tests/unit/a.test.ts'),
    bad('import(`../../src/db`);', 'tests/unit/a.test.ts'),
    bad("vi.mock('../../src/db');", 'tests/unit/a.test.ts'),
    bad("vi.doMock('../../src/db');", 'tests/unit/a.test.ts'),
    bad("vi.mock('../src/db/schema');", 'scripts/seed-sql.ts'),
    bad("import { x } from '../src/db/schema';", 'scripts/seed-sql.ts'),
    // The same checks inside an Astro <script> block.
    bad("import { x } from '../../../i18n';", 'src/features/team/components/a.astro/1_0.ts'),
    bad("import('../i18n');", 'src/pages/a.astro/1_0.ts'),
  ],
});
