/** The pages about findings, searches, scanners, packages, attack tests and public code lead to the part of the guide that is about them (#2300). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { renderToStaticMarkup } from 'react-dom/server'
import { GUIDE_FILES } from '../guides'
import { WEAK_CODE_PARTS, WeakCodeGuide } from '../../cloud/WeakCodeGuide'

const TEXT = readFileSync(resolve(import.meta.dir, '../../../../..', GUIDE_FILES['weak-code']), 'utf8')

test('each link opens the guide at its part, in a tab of its own', () => {
  for (const [part, id] of Object.entries(WEAK_CODE_PARTS)) {
    const html = renderToStaticMarkup(<WeakCodeGuide part={part as keyof typeof WEAK_CODE_PARTS} />)
    expect(html).toContain(`href="/guides/weak-code#${id}"`)
    expect(html).toContain('target="_blank"')
  }
})

test('what the guide names in bold is on the pages by that name', () => {
  const words = new Set(Object.values(en).map((text) => text.replace(/ \{\{\w+\}\}$/, '')))
  const names = [...TEXT.matchAll(/\*\*([^*]+)\*\*/g)].map((match) => match[1]!).filter((name) => !name.endsWith(':'))
  expect(names.length).toBeGreaterThan(10)
  expect(names.filter((name) => !words.has(name))).toEqual([])
})
