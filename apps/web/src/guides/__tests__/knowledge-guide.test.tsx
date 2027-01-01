/** The pages about wiki, code, data and look back lead to the part of the guide that is about them (#2301). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { renderToStaticMarkup } from 'react-dom/server'
import { GUIDE_FILES } from '../guides'
import { KNOWLEDGE_PARTS, KnowledgeGuide } from '../../cloud/KnowledgeGuide'

test('each link opens the guide at its part, in a tab of its own', () => {
  for (const [part, id] of Object.entries(KNOWLEDGE_PARTS)) {
    const html = renderToStaticMarkup(<KnowledgeGuide part={part as keyof typeof KNOWLEDGE_PARTS} />)
    expect(html).toContain(`href="/guides/knowledge#${id}"`)
    expect(html).toContain('target="_blank"')
  }
})

test('what the guide names in bold is on the pages by that name', () => {
  const text = readFileSync(resolve(import.meta.dir, '../../../../..', GUIDE_FILES.knowledge), 'utf8')
  const words = new Set(Object.values(en))
  const names = [...text.matchAll(/\*\*([^*]+)\*\*/g)].map((match) => match[1]!).filter((name) => !name.endsWith(':'))
  expect(names.length).toBeGreaterThan(10)
  expect(names.filter((name) => !words.has(name))).toEqual([])
})
