/**
 * The guide for each role (docs/agents/guide, SHP-6 #1442) names the buttons and pages of Studio and of the Console. Somebody who works with
 * the guide alone looks for exactly these words, so each of them has to be in the product. And each link in docs/agents has to lead somewhere.
 */
import { expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const DOCS = join(ROOT, 'docs/agents')
const pagesIn = (folder: string) => readdirSync(folder).filter((name) => name.endsWith('.md')).map((name) => ({ name, folder, text: readFileSync(join(folder, name), 'utf8') }))
const GUIDE = pagesIn(join(DOCS, 'guide'))

/** "Take {{count}} of {{all}} files" and "Take 2 of 8 files" are the same words. */
const form = (text: string) => text.replaceAll(/\{\{[^}]+\}\}|\d+/g, '…').trim().toLowerCase()
const wordsOf = (path: string) => Object.values(JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Record<string, string>).map(form)
const words = new Set(['packages/shared/src/i18n/locales/en.json', 'apps/agent-console/src/i18n/locales/en.json'].flatMap(wordsOf))
/** What stands on it, also when it says a size or a number in brackets behind that. */
const isInTheProduct = (name: string) => words.has(form(name)) || words.has(`${form(name)} (…)`)

/** As GitHub makes the address of a heading. */
const anchors = (markdown: string) => new Set([...markdown.matchAll(/^#+ (.+)$/gm)].map(([, title]) => title!.toLowerCase().replaceAll(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')))

test.each(GUIDE)('docs/agents/guide/$name: every button and page that it names is there under this name', ({ text }) => {
  // bold words that end like a sentence begin a paragraph
  const names = [...text.matchAll(/\*\*([^*\n]+)\*\*/g)].map(([, name]) => name!).filter((name) => !/[.:?]$/.test(name))
  expect(names.length).toBeGreaterThan(0)
  expect(names.filter((name) => !isInTheProduct(name))).toEqual([])
})

test.each([...pagesIn(DOCS), ...GUIDE])('$name: every link to a page and to its headings leads somewhere', ({ folder, text }) => {
  const broken = [...text.replaceAll(/```[\s\S]*?```/g, '').matchAll(/\]\((?!https?:|user:|mention:)([^)#\s]*)(?:#([^)]+))?\)/g)].filter(([, path, anchor]) => {
    const file = path ? join(folder, path) : null
    if (file && !existsSync(file)) return true
    return anchor !== undefined && !anchors(file ? readFileSync(file, 'utf8') : text).has(anchor)
  })
  expect(broken.map(([link]) => link)).toEqual([])
})
