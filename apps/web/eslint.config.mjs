/**
 * ESLint configuration for @nexgile/web: the desktop renderer's rules, as packages/app-ui uses
 * them (navigation, platform checks, z-index, shadows, design-system guardrails). The frames
 * origin's host, server and build (`frames/`, WEB-13) get the same rules as `src/`. The
 * end-to-end suites (`e2e/`, WEB-11) get the flake policy's rule: no fixed `waitForTimeout`
 * (apps/web/e2e/README.md; `support/waits.ts` has the condition waits).
 */
import tsParser from '@typescript-eslint/parser'
import base from '../../apps/electron/eslint.config.mjs'

const NO_FIXED_WAIT = 'No fixed waits in the web end-to-end suites (WEB-11 flake policy): wait for a condition with expect(locator), expect.poll, page.waitForFunction or page.waitForResponse, or holds/steady from e2e/support/waits.ts.'

export default [
  ...base.map(block =>
    Array.isArray(block.files) && block.files.includes('src/**/*.{ts,tsx}')
      ? { ...block, files: [...block.files, 'frames/**/*.ts'] }
      : block,
  ),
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
