/**
 * A list that somebody looks through by typing finds each of the words in any order, without case, accents and the signs
 * that another keyboard has: `holdsWords` of `shell/find-words.ts` does that, and Studio's `lookedFor` for texts that are
 * looked through many times. Searches of their own (`name.toLowerCase().includes(words)`) did not find "Groß" for "gross",
 * and each did it a little differently (#2512). This reads the source: nobody makes one again.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..')
/** Where a text in small letters is asked for another one, and nobody is looking for anything. */
const NO_SEARCH: Readonly<Record<string, string>> = {
  'account/tokens/NumberChoice.tsx': 'whether the title of a number says its unit already',
  'specs/database/model.ts': 'whether the version of a database names it already',
  'specs/search/jump-in-text.ts': 'where the words of a search stand in a text, sign by sign, to mark them there',
  'cloud/data/UseNumberDialog.tsx': 'which period a question speaks of',
}

const IN_SMALL = String.raw`(?:\.to(?:Locale)?LowerCase\(\w*\)|\b(?:lowerCase|plain|fold)\([^\n]*\))`
/** Asked at once: `….toLowerCase().includes(`. */
const AT_ONCE = new RegExp(String.raw`(?:\.to(?:Locale)?LowerCase\(\w*\)|\b(?:lowerCase|plain|fold)\([\w.]+(?:\([\w., ]*\))?(?:, \w+)?\))\.(?:includes|indexOf)\(`)
/** A text that gets a name: `const text = ….toLowerCase()`. A list of them ends with one bracket more. */
const NAMED = new RegExp(String.raw`^\s*(?:const|let) (\w+) = .*${IN_SMALL};?$`)
/** The places of a source that ask a text in small letters whether it has another one: at once, or by the name that the text got before. */
function ownSearches(source: string): string[] {
  const lines = source.split('\n').filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line))
  const names = new Set(lines.flatMap((line) => (line.includes('ower') || line.includes('plain(') || line.includes('fold(') ? (NAMED.exec(line)?.[1] ?? []) : [])))
  return lines.filter((line) => {
    if (!/\.(?:includes|indexOf)\(/.test(line)) return false
    return AT_ONCE.test(line) || [...line.matchAll(/(?<![.\w])(\w+)\.(?:includes|indexOf)\((?!['"`])/g)].some(([, name]) => names.has(name!))
  }).map((line) => line.trim())
}

test('each search of a list in the page goes through holdsWords', () => {
  const found: string[] = []
  for (const file of new Glob('**/*.{ts,tsx}').scanSync(SRC)) {
    const path = file.replaceAll('\\', '/')
    if (path.includes('__tests__/') || path in NO_SEARCH) continue
    for (const line of ownSearches(readFileSync(join(SRC, file), 'utf8'))) found.push(`${path}: ${line}`)
  }
  expect(found).toEqual([])
})

test('what the test before sees, and what it leaves alone', () => {
  for (const own of [
    "  const shown = all.filter((one) => one.name.toLowerCase().includes(words))",
    "  const shown = all.filter((one) => `${one.key} ${one.name}`.toLocaleLowerCase(locale).includes(words))",
    "  const shown = all.filter((one) => lowerCase(nameOf(one), locale).includes(words))",
    "    const text = [one.name, one.key].join(' ').toLowerCase()\n    return words.every((word) => text.includes(word))",
  ]) expect([own, ownSearches(own).length]).toEqual([own, 1])
  for (const other of [
    "  const shown = all.filter((one) => holdsWords(words, one.name))",
    "  const isKnown = (domains as readonly string[]).includes(typed.toLowerCase())",
    "  // name.toLowerCase().includes(words) was here",
    "  const type = name.toLowerCase()\n  if (TYPES.includes(type) || type.includes('/')) return null",
  ]) expect([other, ownSearches(other)]).toEqual([other, []])
})
