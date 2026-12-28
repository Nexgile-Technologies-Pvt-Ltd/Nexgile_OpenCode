/** Which texts a start does not load, and that each page that shows one of them brings them along (`../late.ts`). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { partOf } from '../../../scripts/late-texts.ts'
import { LOCALES } from '../all.ts'
import { isLate, LATE } from '../late.ts'

const SRC = join(import.meta.dir, '../..')
const PAGES = join(SRC, 'pages/index.ts')
const texts = new Map<string, string>()
/** A file without its comments. */
function codeOf(file: string): string {
  const text = texts.get(file) ?? readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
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
/** `budgets.new` or `budgets.for.${…}`: what of the late texts a file names. */
const NAMED = new RegExp(`['"\`]((?:${LATE.join('|')})\\.[\\w.]+)`, 'g')
/** Not the name of a route such as `models.list`. */
const isLateText = (name: string): boolean => Object.keys(LOCALES.en).some((key) => isLate(key) && (name.endsWith('.') ? key.startsWith(name) : key === name || key === `${name}_other`))
const lateIn = (files: Iterable<string>): string[] => [...files].flatMap((file) => [...codeOf(file).matchAll(NAMED)].filter(([, key]) => isLateText(key!)).map(([, key]) => `${relative(SRC, file)}: ${key}`))

const start = broughtBy(join(SRC, 'main.tsx'))
const pages = [...codeOf(PAGES).matchAll(/path: '([^']+)'.*load: async \(\) => \(await (withLateTexts\()?import\('([^']+)'\)/g)].map(([, path, isWith, file]) => ({ path: path!, isWith: isWith !== undefined, files: broughtBy(join(SRC, 'pages', file!)) }))

test('a start names no late text', () => {
  expect(start.size).toBeGreaterThan(50)
  // the routes of the API have names like texts
  expect(lateIn([...start].filter((file) => !file.endsWith('api/routes.ts')))).toEqual([])
})

test('each page that names a late text brings them along, and no other page does', () => {
  expect(pages).toHaveLength(codeOf(PAGES).match(/^ {2}\{ path: /gm)!.length)
  for (const { path, isWith, files } of pages) {
    const named = lateIn([...files].filter((file) => !start.has(file)))
    expect([path, isWith ? named.length > 0 : named]).toEqual([path, isWith ? true : []])
  }
})

test('a part of a page that brings late texts itself names one', () => {
  const parts = [...new Bun.Glob('**/*.tsx').scanSync(SRC)].flatMap((name) => [...codeOf(join(SRC, name)).matchAll(/withLateTexts\(import\('([^']+)'\)/g)].map(([, file]) => join(SRC, dirname(name), file!)))
  expect(parts.length).toBeGreaterThan(1)
  for (const part of parts) expect([part, lateIn(broughtBy(part)).length > 0]).toEqual([part, true])
})

test('the two parts of a language are the whole, and the titles of the pages come with a start', () => {
  for (const locale of Object.values(LOCALES)) {
    const [first, late] = [partOf(locale, false), partOf(locale, true)]
    expect({ ...first, ...late }).toEqual(locale)
    expect(Object.keys(first).length + Object.keys(late).length).toBe(Object.keys(locale).length)
    expect([Object.hasOwn(first, 'budgets.title'), Object.hasOwn(late, 'budgets.new')]).toEqual([true, true])
    for (const beginning of LATE) expect(Object.keys(late).some((key) => key.startsWith(`${beginning}.`))).toBe(true)
  }
})
