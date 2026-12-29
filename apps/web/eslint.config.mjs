/**
 * ESLint configuration for @nexgile/web: the desktop renderer's rules, as packages/app-ui uses
 * them (navigation, platform checks, z-index, shadows, design-system guardrails). The frames
 * origin's host, server and build (`frames/`, WEB-13) get the same rules as `src/`. The
 * end-to-end suites (`e2e/`, WEB-11) get the flake policy's rule: no fixed `waitForTimeout`
 * (apps/web/e2e/README.md; `support/waits.ts` has the condition waits). `src/` has no literal UI
 * text (WEB-12, `eslint-rules/no-literal-ui-text.cjs`), except in tests and the development-only
 * `/__dev` route.
 */
import tsParser from '@typescript-eslint/parser'
import base from '../../apps/electron/eslint.config.mjs'
import noLiteralUiText from './eslint-rules/no-literal-ui-text.cjs'
import noScrollAsEffectEnd from './eslint-rules/no-scroll-as-effect-end.cjs'

const NO_FIXED_WAIT = 'No fixed waits in the web end-to-end suites (WEB-11 flake policy): wait for a condition with expect(locator), expect.poll, page.waitForFunction or page.waitForResponse, or holds/steady from e2e/support/waits.ts.'

export default [
  ...base.map(block =>
    Array.isArray(block.files) && block.files.includes('src/**/*.{ts,tsx}')
      ? { ...block, files: [...block.files, 'frames/**/*.ts'] }
      : block,
  ),
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/__tests__/**', 'src/**/*.test.{ts,tsx}', 'src/dev/**'],
    plugins: { 'nexgile-web': { rules: { 'no-literal-ui-text': noLiteralUiText } } },
    rules: { 'nexgile-web/no-literal-ui-text': 'error' },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'frames/**/*.ts', 'e2e/**/*.ts'],
    plugins: { 'nexgile-effects': { rules: { 'no-scroll-as-effect-end': noScrollAsEffectEnd } } },
    // Two equal cases or conditions: only the first is ever reached. A merge of two changes leaves such a pair, and the type check is silent.
    rules: { 'no-duplicate-case': 'error', 'no-dupe-else-if': 'error', 'nexgile-effects/no-scroll-as-effect-end': 'error' },
  },
  {
    ignores: ['e2e/**/test-results/**', 'e2e/**/playwright-report/**', 'e2e/**/blob-report/**', 'e2e/.auth/**'],
  },
  {
    files: ['e2e/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    },
    rules: {
      'no-restricted-syntax': [
        'error',
        // page.waitForTimeout(…), frame.waitForTimeout, a copy of the method, and page['waitForTimeout']
        { selector: "MemberExpression[property.name='waitForTimeout']", message: NO_FIXED_WAIT },
        { selector: "MemberExpression[property.value='waitForTimeout']", message: NO_FIXED_WAIT },
      ],
    },
  },
]
