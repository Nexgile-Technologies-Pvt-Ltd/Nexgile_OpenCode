/** Which texts a start does not load, and that each page that shows one of them brings them along (`../late.ts`). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { hashOf, lateFileName, partOf } from '../../../scripts/late-texts.ts'
import { LOCALES } from '../all.ts'
import { LATE, lateOf } from '../late.ts'

const SRC = join(import.meta.dir, '../..')
const PAGES = join(SRC, 'pages/index.ts')
const texts = new Map<string, string>()
/** A file without its comments. In `accept="image/*"` none begins. */
function codeOf(file: string): string {
  const text = texts.get(file) ?? readFileSync(file, 'utf8').replace(/(?<!\w)\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
  texts.set(file, text)
  return text
}
const LAZY = /(?<!withLateTexts\()import\('(\.[^']+\.tsx?)'\)/g
/** The files that a file brings along, also those that it loads later. The pages are a start of their own, and a part of one can bring its late texts itself. */
function broughtBy(file: string, found = new Set<string>()): Set<string> {
  if (found.has(file)) return found
  found.add(file)
  const names = [...codeOf(file).matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?'(\.[^']+\.tsx?)'/gm), ...(file === PAGES ? [] : codeOf(file).matchAll(LAZY))]
  for (const [, name] of names) broughtBy(join(dirname(file), name!), found)
  return found
}
const BEGINNING = `(?:${LATE.toReversed().join('|').replaceAll('.', '\\.')})\\.`
/** `budgets.new`, `budgets.for.${…}`, ``t(`content.limit.${…}`)`` or ``keyNamed(`runs.problem.${…}`)``: what of the late texts a file names. A route that has the name of a text, such as `quality.mark`, is none when it is asked, and `keys.${…}` alone can be the name of a field. */
const NAMED = new RegExp(`(?<!\\b(?:client|useAnswer)\\()['"\`](${BEGINNING}[\\w.]+)|\\b(?:t|keyNamed)\\(\`(${BEGINNING})\\$\\{`, 'g')
/** Not the name of a route such as `models.list`. */
const isLateText = (name: string): boolean => (name.endsWith('.') ? LATE_KEYS.some((key) => key.startsWith(name)) : ALL_LATE.has(name) || ALL_LATE.has(`${name}_other`))
const LATE_KEYS = Object.keys(LOCALES.en).filter((key) => lateOf(key) !== null)
const ALL_LATE = new Set(LATE_KEYS)
/** A file as the code names it, on Windows too. */
const nameOf = (file: string): string => relative(SRC, file).replaceAll('\\', '/')
const lateIn = (files: Iterable<string>): string[] => [...files].flatMap((file) => [...codeOf(file).matchAll(NAMED)].map(([, key, beginning]) => (key ?? beginning)!).filter(isLateText).map((key) => `${nameOf(file)}: ${key}`))

const start = broughtBy(join(SRC, 'main.tsx'))
/** `'budgets', 'keys'`, as they stand behind the import. */
const listed = (names: string | undefined): string[] => [...(names ?? '').matchAll(/'([\w.]+)'/g)].map(([, name]) => name!)
/** It names the texts that it puts others in the place of. Whoever shows such a text brings it. */
const WORDS = join(SRC, 'work/words.ts')
/** The beginnings that a file and what it brings along name, each once. What a start has anyway names none. */
const beginningsOf = (file: string): string[] => [...new Set(lateIn([...broughtBy(file)].filter((one) => !start.has(one) && one !== WORDS)).map((one) => lateOf(one.split(': ')[1]!)!))].sort()
const pages = [...codeOf(PAGES).matchAll(/path: '([^']+)'.*load: async \(\) => \(await (?:withLateTexts\()?import\('([^']+)'\)(,[^)]*)?\)/g)].map(([, path, file, names]) => ({ path: path!, brings: listed(names), file: join(SRC, 'pages', file!) }))

test('a start names no late text', () => {
  expect(start.size).toBeGreaterThan(25)
  // in order, so that the longer one of two beginnings is found first from behind
  expect<readonly string[]>(LATE).toEqual([...LATE].sort())
  expect([lateOf('bases.tab.how'), lateOf('bases.test.ms')]).toEqual(['bases', 'bases.test'])
  // the routes of the API have names like texts
  expect(lateIn([...start].filter((file) => nameOf(file) !== 'api/routes.ts'))).toEqual([])
})

test('each page brings along the late texts that it names, and no others', () => {
  expect(pages).toHaveLength(codeOf(PAGES).match(/^ {2}\{ path: /gm)!.length)
  for (const { path, brings, file } of pages) expect([path, brings.toSorted()]).toEqual([path, beginningsOf(file)])
})

test('a part of a page that brings late texts itself brings those that it names', () => {
  const parts = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(SRC)].map((name) => name.replaceAll('\\', '/')).filter((name) => name !== 'pages/index.ts' && !name.includes('__tests__/')).flatMap((name) => [...codeOf(join(SRC, name)).matchAll(/withLateTexts\(import\('([^']+)'\)(,[^)]*)\)/g)].map(([, file, names]) => ({ file: join(SRC, dirname(name), file!), brings: listed(names) })))
  expect(parts.length).toBeGreaterThan(1)
  // the pages of the front for employees, which stand in a file of their own
  expect(parts.map(({ file }) => nameOf(file))).toContain('work/pages/Cases.tsx')
  for (const { file, brings } of parts) expect([file, brings.toSorted()]).toEqual([file, beginningsOf(file)])
})

test('the parts of a language are the whole, and the titles of the pages come with a start', () => {
  for (const locale of Object.values(LOCALES)) {
    const [first, ...late] = [null, ...LATE].map((one) => partOf(locale, one))
    expect(Object.assign({}, first, ...late)).toEqual(locale)
    expect([first!, ...late].reduce((sum, part) => sum + Object.keys(part).length, 0)).toBe(Object.keys(locale).length)
    expect([Object.hasOwn(first!, 'budgets.title'), Object.hasOwn(partOf(locale, 'budgets'), 'budgets.new')]).toEqual([true, true])
    for (const [index, part] of late.entries()) expect([LATE[index], Object.keys(part).length > 0]).toEqual([LATE[index], true])
  }
})

test('the late files of a language have one hash in their names, which changes with the texts and with the way they are cut', () => {
  const named = (query: string): string | null => lateFileName(`/src/i18n/locales/de.json?${query}&late`, (file) => `of-${file.at(-7)}`)
  expect([named('bases'), named('bases.facts')]).toEqual(['assets/de.bases-of-d.js', 'assets/de.bases.facts-of-d.js'])
  // a start, a language that is not cut, a page, and a part that has no page
  expect([named('start'), ...['/src/i18n/locales/de.json', '/src/pages/Home.tsx', null, undefined].map((id) => lateFileName(id, () => 'x'))]).toEqual([null, null, null, null, null])
  const now = hashOf('{"bases.a":"A"}')
  expect(now).toMatch(/^[\w-]{8}$/)
  expect(hashOf('{"bases.a":"A"}')).toBe(now)
  expect([hashOf('{"bases.a":"B"}'), hashOf('{"bases.a":"A"}', LATE.slice(1))]).not.toContain(now)
})
