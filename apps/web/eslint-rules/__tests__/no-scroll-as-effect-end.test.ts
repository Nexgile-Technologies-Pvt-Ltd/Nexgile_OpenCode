/** The rule that keeps an effect from giving back the promise of scrolling, and the configs that turn it on. */
import { describe, expect, it } from 'bun:test'
import { ESLint, Linter } from 'eslint'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const rule = require('../no-scroll-as-effect-end.cjs')
const parser = require('@typescript-eslint/parser')

const found = (code: string) =>
  new Linter({ configType: 'flat' }).verify(code, [{
    files: ['**/*.tsx'],
    languageOptions: { parser, parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } } },
    plugins: { web: { rules: { 'no-scroll-as-effect-end': rule } } },
    rules: { 'web/no-scroll-as-effect-end': 'error' },
  }], { filename: 'page.tsx' }).map(({ message }) => message)

describe('no-scroll-as-effect-end', () => {
  it.each([
    'useEffect(() => mark.current?.scrollIntoView({ block: "nearest" }), [line])',
    'React.useLayoutEffect(() => box.scrollTo(0, 0))',
    'useEffect(() => { if (isOpen) return; return box.current!.scrollBy({ top: 10 }) }, [])',
    'useEffect(() => isOpen && box.current?.scrollIntoView(), [isOpen])',
    'useEffect(() => (isOpen ? box.current?.scrollIntoView() : undefined), [isOpen])',
    'useEffect(() => window.scrollTo(0, 0), [])',
  ])('flags %s', (code) => expect(found(code)).toEqual([expect.stringContaining('Put this in braces')]))

  it.each([
    'useEffect(() => { mark.current?.scrollIntoView() }, [line])',
    'useEffect(() => void mark.current?.scrollIntoView(), [line])',
    'useEffect(() => heading.current?.focus(), [])',
    'useEffect(() => { const stop = follow(() => box.scrollTo(0, 0)); return stop }, [])',
    'useEffect(() => watch(() => box.scrollTo(0, 0)), [])',
    'const go = () => box.scrollIntoView()',
    'useEffect(end, [])',
  ])('leaves %s alone', (code) => expect(found(code)).toEqual([]))

  it.each(['apps/web', 'apps/agent-console'])('is on in %s', async (app) => {
    const cwd = join(import.meta.dir, '../../../..', app)
    const { rules } = await new ESLint({ cwd }).calculateConfigForFile(join(cwd, 'src/some/Page.tsx')) as { rules: Record<string, unknown[]> }
    expect(rules['nexgile-effects/no-scroll-as-effect-end']).toEqual([2])
  })
})
