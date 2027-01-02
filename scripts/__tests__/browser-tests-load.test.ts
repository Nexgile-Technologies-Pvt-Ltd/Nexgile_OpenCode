/**
 * Every browser test of the web app can be loaded. Playwright loads the files in Node and not in a browser, and a single one that cannot be
 * loaded takes all the others with it: the run of GitHub ends with "0 tests in 0 files". A test may use a part of the app, and that part
 * brings along whatever it imports. Node refuses a JSON file without `with { type: 'json' }`, and everything that only Vite can read: a
 * style, a picture, `?raw`. So on 1 January 2027 a function that got the app's formatters, and with them all texts, stopped 2,000 tests.
 *
 * When this fails: the message says by which files the test gets there. Put what the test needs into a file of its own that does not import
 * the app's texts (`apps/web/src/studio/edit/owner.ts` is one), or say the value in the test.
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const readers = { ts: new Bun.Transpiler({ loader: 'ts' }), tsx: new Bun.Transpiler({ loader: 'tsx' }) }
const CODE = /\.[cm]?[jt]sx?$/

interface Import { path: string; /** Why Node cannot load it, if it cannot. */ isRefused: boolean }
const seen = new Map<string, Import[]>()

/** What a file loads as soon as it is loaded itself: neither its types nor what it imports later. */
function importsOf(file: string): Import[] {
  const known = seen.get(file)
  if (known) return known
  const text = CODE.test(file) ? readFileSync(file, 'utf8') : ''
  const found = readers[file.endsWith('x') ? 'tsx' : 'ts'].scan(text).imports.filter(({ kind }) => kind === 'import-statement').flatMap(({ path: name }): Import[] => {
    if (name.includes('?')) return [{ path: name, isRefused: true }]
    let path: string
    try { path = Bun.resolveSync(name, dirname(file)) } catch { return [] } // a built-in module, or one of Playwright's own
    if (!isAbsolute(path) || /[\\/]node_modules[\\/]/.test(path)) return []
    if (CODE.test(path)) return [{ path, isRefused: false }]
    const quoted = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return [{ path, isRefused: !(path.endsWith('.json') && new RegExp(`from ['"]${quoted}['"] with \\{ type: ['"]json['"] \\}`).test(text)) }]
  })
  seen.set(file, found)
  return found
}

/** The way from a file to the first one that Node refuses, or null. */
function wayToRefused(start: string): string[] | null {
  const from = new Map<string, string | null>([[start, null]])
  for (const file of from.keys()) {
    for (const { path, isRefused } of importsOf(file)) {
      if (from.has(path)) continue
      from.set(path, file)
      if (isRefused) {
        const way = [path]
        for (let at = from.get(path) ?? null; at !== null; at = from.get(at) ?? null) way.unshift(at)
        return way
      }
    }
  }
  return null
}

const browserTests = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.e2e.ts') && !name.includes('node_modules')).map((name) => join(ROOT, folder, name))

describe('the browser tests can be loaded', () => {
  test('no test of the web app gets to a file that Node cannot load', () => {
    const files = browserTests('apps/web/e2e')
    expect(files.length).toBeGreaterThan(300)
    const refused = files.flatMap((file) => {
      const way = wayToRefused(file)
      return way ? [way.map((path) => (isAbsolute(path) ? relative(ROOT, path) : path)).join(' > ')] : []
    })
    expect(refused).toEqual([])
  })

  test('it finds what Node refuses, over several files, and nothing else', () => {
    const folder = mkdtempSync(join(tmpdir(), 'browser-tests-load-'))
    const write = (name: string, text: string) => { writeFileSync(join(folder, name), text); return join(folder, name) }
    try {
      write('words.json', '{}')
      write('look.css', '')
      write('words.ts', "import words from './words.json'\nexport const word = (key: string) => (words as Record<string, string>)[key]\n")
      write('helper.ts', "import { word } from './words'\nexport type Word = string\nexport const first = word('first')\n")
      const wayOf = (name: string, text: string) => wayToRefused(write(name, text))?.map((path) => (isAbsolute(path) ? relative(folder, path) : path)) ?? null
      expect(wayOf('far.e2e.ts', "import { first } from './helper'\nconsole.log(first)\n")).toEqual(['far.e2e.ts', 'helper.ts', 'words.ts', 'words.json'])
      expect(wayOf('style.e2e.ts', "import './look.css'\n")).toEqual(['style.e2e.ts', 'look.css'])
      expect(wayOf('raw.e2e.ts', "import text from './words.json?raw'\nconsole.log(text)\n")).toEqual(['raw.e2e.ts', './words.json?raw'])
      expect(wayOf('typed.e2e.ts', "import words from './words.json' with { type: 'json' }\nconsole.log(words)\n")).toBeNull()
      expect(wayOf('type-only.e2e.ts', "import type { Word } from './helper'\nexport const word: Word = 'x'\n")).toBeNull()
      expect(wayOf('later.e2e.ts', "export const words = () => import('./words.json')\n")).toBeNull()
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
