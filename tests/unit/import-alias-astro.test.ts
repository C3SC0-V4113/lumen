// @vitest-environment node
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// Goes through eslint-plugin-astro's real processor and the project's own config, so the virtual
// file names are the ones ESLint really builds for <script> blocks.
const eslint = new ESLint({ cwd: process.cwd() });
const aliasMessages = async (code: string) => {
  const [result] = await eslint.lintText(code, { filePath: 'src/pages/probe.astro' });
  return result.messages.filter((message) => message.ruleId === 'local/import-alias');
};
const script = (body: string) => `<h1>Probe</h1>\n<script>\n${body}\n</script>\n`;

describe('import-alias in Astro files', () => {
  it('reports a static import in a bundled <script>', async () => {
    const messages = await aliasMessages(
      script("  import { t } from '../i18n';\n  console.error(t);")
    );
    expect(messages).toHaveLength(1);
    expect(messages[0].line).toBe(3);
  });

  it('reports a dynamic import in a bundled <script>', async () => {
    const messages = await aliasMessages(
      script("  const load = () => import('../i18n');\n  console.error(load);")
    );
    expect(messages).toHaveLength(1);
  });

  it('reports frontmatter imports', async () => {
    const messages = await aliasMessages(
      "---\nimport { t } from '../i18n';\nconsole.error(t);\n---\n"
    );
    expect(messages).toHaveLength(1);
  });

  it('accepts the alias and same-folder imports in a <script>', async () => {
    const messages = await aliasMessages(
      script(
        "  import { t } from '@/i18n';\n  import { u } from './sibling';\n  const load = () => import('./sibling');\n  console.error(t, u, load);"
      )
    );
    expect(messages).toHaveLength(0);
  });
});
