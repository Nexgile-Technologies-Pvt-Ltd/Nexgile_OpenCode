/**
 * ESLint base config for the cloud and specs packages (FND-02, docs/ci.md):
 * apps/cloud-runner, apps/relay, packages/browser-host, packages/protect, packages/redaction, packages/sheet-cells, packages/diagram-source, packages/document-systems, packages/file-readers,
 * packages/spec-model, packages/spec-editor, packages/feedback-button, packages/text-recognition, packages/text-vectors, packages/tunnel, and
 * those of the agent Runtime: apps/agent-runtime, apps/agent-console, packages/agent-spec, packages/agent-ontology, packages/data-across, packages/agent-connectors, packages/agent-picture,
 * packages/agent-runtime and packages/adk
 * (apps/platform-api, packages/db and packages/platform-client use
 * packages/shared's config directly; apps/web uses the desktop renderer's,
 * apps/electron/eslint.config.mjs, as packages/app-ui does, since it shows the same screens).
 *
 * It starts from packages/shared's config (flat config, the TypeScript parser and
 * shared's two rules). Each of those packages has an eslint.config.mjs that
 * re-exports it; a package that needs more rules adds them there. The root
 * `bun run lint:platform` (part of `bun run lint`) lints them all.
 */

import tsParser from '@typescript-eslint/parser'
import tsPlugin from '@typescript-eslint/eslint-plugin'
import noDirectOpenImport from './packages/shared/eslint-rules/no-direct-open-import.cjs'
import noInlineSourceAuthCheck from './packages/shared/eslint-rules/no-inline-source-auth-check.cjs'

export default [
  {
    ignores: ['dist/**', 'node_modules/**', '*.cjs'],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      'craft-shared': {
        rules: {
          'no-direct-open-import': noDirectOpenImport,
          'no-inline-source-auth-check': noInlineSourceAuthCheck,
        },
      },
    },
    rules: {
      // Use openUrl() from @nexgile/shared's utils instead of the 'open' package
      'craft-shared/no-direct-open-import': 'error',
      // Use isSourceUsable() instead of inline source.config.isAuthenticated checks
      'craft-shared/no-inline-source-auth-check': 'error',
      'no-debugger': 'error',
      // Two equal cases or conditions: only the first is ever reached. A merge of two changes leaves such a pair, and the type check is silent
      'no-duplicate-case': 'error',
      'no-dupe-else-if': 'error',
    },
  },
]
