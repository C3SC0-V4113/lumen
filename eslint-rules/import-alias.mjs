import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Keeps imports on the `@/` alias (see AGENTS.md, "Imports"). The relative specifier is resolved
 * against the real file, so the decision is made on real paths and not on the spelling.
 *
 * - In `src/`: a relative import must stay inside the same feature (`src/features/<name>`), or stay in
 *   the same top-level folder without climbing two levels. Anything else uses `@/`.
 * - Anywhere else (tests, scripts): a relative import must not resolve into the repository's `src/`.
 *
 * It looks at static imports, re-exports, dynamic imports, `import()` types, `import x = require()`,
 * `require()` and `vi.mock`-style calls, with plain strings or substitution-free template literals.
 */

const MOCK_METHODS = new Set([
  'mock',
  'doMock',
  'unmock',
  'doUnmock',
  'importActual',
  'importMock',
]);

// The repository root is where this file lives (one level up), whatever directory ESLint runs from.
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Astro hands each <script> block to ESLint as a virtual `<file>.astro/<block>_<n>.ts`; resolve from the .astro file.
const realFilename = (filename) =>
  filename.match(/^(.*\.astro)[\\/]\d+(?:_\d+)?\.[jt]s$/)?.[1] ?? filename;

const topFolder = (relative) => {
  const parts = relative.split(path.sep);
  return parts.length > 1 ? parts[0] : '';
};

const featureOf = (relative) => {
  const parts = relative.split(path.sep);
  return parts[0] === 'features' && parts.length > 2 ? parts[1] : null;
};

const isInside = (parent, child) => {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

const staticValue = (node) => {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
  return null;
};

// A directory import lands on its index file, so it is judged by the folder it names.
const isDirectory = (candidate) => {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
};

const isRelative = (specifier) => /^\.\.?(\/|\\|$)/.test(specifier);

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    // `root` only exists so a unit test can point the rule at a fixture tree.
    schema: [
      { type: 'object', properties: { root: { type: 'string' } }, additionalProperties: false },
    ],
    messages: {
      useAlias:
        "Use the '@/' alias instead of '{{specifier}}' (it leaves its feature or top-level folder, or reaches src from outside).",
    },
  },
  create(context) {
    const root = context.options[0]?.root ?? DEFAULT_ROOT;
    const src = path.join(root, 'src');
    const file = realFilename(context.filename);
    const fileInSrc = isInside(src, file);

    const check = (node, specifier) => {
      if (specifier === null || !isRelative(specifier)) return;
      const clean = specifier.split(/[?#]/)[0];
      const resolved = path.resolve(path.dirname(file), clean);
      const target = isDirectory(resolved) ? path.join(resolved, 'index') : resolved;
      const targetInSrc = isInside(src, target);

      if (!fileInSrc) {
        if (targetInSrc) context.report({ node, messageId: 'useAlias', data: { specifier } });
        return;
      }
      if (!targetInSrc) return;

      const from = path.relative(src, file);
      const to = path.relative(src, target);
      const feature = featureOf(from);
      if (feature !== null) {
        if (featureOf(to) !== feature) {
          context.report({ node, messageId: 'useAlias', data: { specifier } });
        }
        return;
      }
      const climbsTwice = /^\.\.\/\.\.(?:\/|$)/.test(
        path.posix.normalize(clean.replaceAll('\\', '/'))
      );
      if (topFolder(from) !== topFolder(to) || climbsTwice) {
        context.report({ node, messageId: 'useAlias', data: { specifier } });
      }
    };

    const source = (node) => check(node.source, staticValue(node.source));

    return {
      ImportDeclaration: source,
      ExportAllDeclaration: source,
      ExportNamedDeclaration(node) {
        if (node.source) source(node);
      },
      ImportExpression: source,
      TSImportType(node) {
        const argument = node.argument ?? node.parameter;
        check(argument, staticValue(argument?.literal ?? argument));
      },
      TSExternalModuleReference(node) {
        check(node.expression, staticValue(node.expression));
      },
      CallExpression(node) {
        const { callee } = node;
        const isRequire = callee.type === 'Identifier' && callee.name === 'require';
        const isMock =
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          (callee.object.name === 'vi' || callee.object.name === 'jest') &&
          MOCK_METHODS.has(callee.computed ? staticValue(callee.property) : callee.property.name);
        if (isRequire || isMock) check(node.arguments[0], staticValue(node.arguments[0]));
      },
    };
  },
};
