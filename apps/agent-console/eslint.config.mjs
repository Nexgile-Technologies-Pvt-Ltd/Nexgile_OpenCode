// ESLint config: the shared base for the cloud and specs packages (eslint.platform.mjs, FND-02), also for the browser tests and the scripts
import base from '../../eslint.platform.mjs'
import noLiteralUiText from '../web/eslint-rules/no-literal-ui-text.cjs'

export default [
  ...base.map((block) => (block.files ? { ...block, files: [...block.files, 'e2e/**/*.ts', 'scripts/**/*.ts'] } : block)),
  {
    // Every text is in src/i18n/locales, in each language
    files: ['src/**/*.tsx'],
    ignores: ['src/**/__tests__/**'],
    plugins: { 'nexgile-web': { rules: { 'no-literal-ui-text': noLiteralUiText } } },
    rules: { 'nexgile-web/no-literal-ui-text': 'error' },
  },
  { ignores: ['e2e/test-results/**', 'e2e/playwright-report/**'] },
]
