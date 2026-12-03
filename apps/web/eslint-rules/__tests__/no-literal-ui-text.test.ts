/**
 * WEB-12 step 9: the rule that keeps literal UI text out of `apps/web/src`, and the config that turns it on there
 * (not in tests, not in the development-only `/__dev` route).
 */
import { describe, expect, it } from 'bun:test'
import { ESLint, Linter } from 'eslint'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const rule = require('../no-literal-ui-text.cjs')
const parser = require('@typescript-eslint/parser')

function lint(code: string, options?: { allow: string[] }) {
  const linter = new Linter({ configType: 'flat' })
  return linter.verify(code, [{
    files: ['**/*.tsx'],
    languageOptions: { parser, parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } } },
    plugins: { web: { rules: { 'no-literal-ui-text': rule } } },
    rules: { 'web/no-literal-ui-text': options ? ['error', options] : 'error' },
  }], { filename: 'page.tsx' })
}

describe('no-literal-ui-text', () => {
  it('flags JSX text with a letter, and a string written as a child', () => {
    const messages = lint(`const A = () => <p>Save changes</p>; const B = () => <p>{'Delete'}</p>; const C = () => <p>{\`Retry\`}</p>`)
    expect(messages.map(m => m.message)).toEqual([
      expect.stringContaining('"Save changes"'),
      expect.stringContaining('"Delete"'),
      expect.stringContaining('"Retry"'),
    ])
  })

  it('flags a literal in a prop a person reads or hears', () => {
    const messages = lint(`const A = () => <>
      <button aria-label="Close" />
      <img alt={'Logo'} />
      <input placeholder="Search" />
      <span title={\`Copy\`} />
      <Field label="Name" />
    </>`)
    expect(messages.map(m => m.message)).toEqual([
      expect.stringContaining('in aria-label'),
      expect.stringContaining('in alt'),
      expect.stringContaining('in placeholder'),
      expect.stringContaining('in title'),
      expect.stringContaining('in label'),
    ])
  })

  it('allows t() calls, other expressions, text without a letter and other props', () => {
    const messages = lint(`const A = ({ t, name, n }) => <>
      <p>{t('web.shell.productName')}</p>
      <button aria-label={t('web.close')} title={name}>{n} · {name}</button>
      <span>— / 2 · ({n})</span>
      <div className="flex gap-2" data-state="open" role="status" id="main" />
      <input type="text" autoComplete="off" />
      <p>{\`\${n}\`}</p>
    </>`)
    expect(messages).toEqual([])
  })

  it('allows the texts of its allow list, and those a file passes', () => {
    expect(lint(`const A = () => <kbd>Ctrl</kbd>`)).toEqual([])
    expect(lint(`const A = () => <code>SPEC104</code>`)).toEqual([])
    expect(lint(`const A = () => <code>CUSTOM1</code>`, { allow: ['CUSTOM1'] })).toEqual([])
    expect(lint(`const A = () => <code>CUSTOM1</code>`)).toHaveLength(1)
    for (const [text, reason] of rule.ALLOWED as Map<string, string>) {
      expect(reason.length, text).toBeGreaterThan(3)
    }
  })
})

describe('the web app’s config', () => {
  const web = join(import.meta.dir, '..', '..')
  const eslint = new ESLint({ cwd: web })
  const literal = 'export const A = () => <p>Hello there</p>\n'

  it('fails on a JSX text literal added under src', async () => {
    const [result] = await eslint.lintText(literal, { filePath: join(web, 'src/pages/Example.tsx') })
    expect(result!.messages.map(m => m.ruleId)).toContain('nexgile-web/no-literal-ui-text')
  })

  it('leaves tests and the development-only route alone', async () => {
    for (const file of ['src/pages/__tests__/example.test.tsx', 'src/pages/example.test.tsx', 'src/dev/Example.tsx']) {
      const [result] = await eslint.lintText(literal, { filePath: join(web, file) })
      expect(result!.messages.map(m => m.ruleId), file).not.toContain('nexgile-web/no-literal-ui-text')
    }
  })
})
