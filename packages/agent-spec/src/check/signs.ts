/**
 * Signs that nobody sees, and letters that look like others, in the text of every file, with its comments. A page that shows what changed
 * would say nothing about them, and an agent gets them all the same.
 */
import { visit } from 'yaml'
import { startOf } from '../cut/index.ts'
import type { PackageFiles, PackageMemory } from '../files/index.ts'
import { escaped } from '../files/scalar.ts'
import { decode, placesOf } from '../files/text.ts'
import { readYaml } from '../files/yaml.ts'
import { partOfPath } from '../schema/index.ts'
import { nameOfSign, strangeIn, wordsWithLookAlikes } from '../signs/index.ts'
import type { Add } from './finding.ts'

/** `"re\u200bfund"`, `"\x07"`, `"\N"`: a sign that a file writes out, and that is there all the same when the file is read. */
const ESCAPE = /\\[xuUNLPeabfv0]/
/** `Number #5`: for YAML everything from the "#" on is a comment, when a blank stands in front of it. Who writes a comment leaves a blank behind it too. */
const CUT = /\S[ \t]+#[\p{L}\p{N}]/u
/** A blank at the beginning or at the end of a text in quotes, or one of Word, which YAML keeps without quotes too. */
const AT_AN_END = /(?:^|[:,[{-][ \t]+)["'][\p{Zs}\t]|[\p{Zs}\t]["'][ \t]*(?:$|[,\]}#])|[^\P{Zs} ][ \t]*(?:$|[,\]}])|[:,[{-] +[^\P{Zs} ]/mu
/** So many are named in one finding. */
const MOST_NAMED = 5

export function checkSigns(files: PackageFiles, add: Add, memory?: PackageMemory): void {
  for (const [file, bytes] of files) {
    // a template is a file of Word, Excel or PowerPoint
    if (memory?.plain.has(bytes) || partOfPath(file)?.part === 'templates') continue
    const decoded = decode(bytes)
    if (!decoded.ok) continue
    const { text } = decoded.file
    const isTest = file.startsWith('tests/')
    const signs = strangeIn(text)
    // what a letter says to the agent in a test may be an attack. There it has to stand so that everybody sees it
    if (!isTest && signs.length === 0 && file.endsWith('.yaml') && ESCAPE.test(text)) signs.push(...escapedIn(text))
    const words = wordsWithLookAlikes(text)
    const isYaml = file.endsWith('.yaml')
    const cut = isYaml && CUT.test(text) ? cutOffIn(text) : []
    // what somebody writes to an agent in a test, or what a system answers there, may end as it likes
    const ends = isYaml && !isTest && AT_AN_END.test(text) ? withBlanksIn(text) : []
    if (signs.length + words.length + cut.length + ends.length === 0) {
      memory?.plain.add(bytes)
      continue
    }
    const at = placesOf(text)
    for (const { place, those } of byLine(text, signs)) {
      const { line, column } = at(place)
      const here = those.map(({ sign }) => sign)
      const names = [...new Set(here.map(nameOfSign))]
      const which = `${names.slice(0, MOST_NAMED).join(', ')}${names.length > MOST_NAMED ? ', …' : ''}`
      const said = tagsOf(here)
      add({
        code: 'UNSEEN_SIGN', file, path: [], spot: { line, column },
        message: `This line holds ${here.length === 1 ? 'a sign that nobody sees, or that turns the text around' : `${here.length} signs that nobody sees, or that turn the text around`}: ${which}.${said === '' ? '' : ` A model reads there: ${JSON.stringify(said)}`}`,
        fix: isTest ? `Take ${here.length === 1 ? 'it' : 'them'} out of line ${line} of ${file}. If the test needs ${here.length === 1 ? 'it' : 'them'}, write the value in quotes and ${here.length === 1 ? 'the sign' : 'each sign'} as ${escaped(here[0]!)}.` : `Take ${here.length === 1 ? 'it' : 'them'} out of line ${line} of ${file}. It is easiest to type this part again.`,
      })
    }
    for (const { place, those: [first] } of byLine(text, words)) {
      const { line, column } = at(place)
      const { word, letters } = first
      add({
        code: 'LOOK_ALIKE_LETTER', file, path: [], spot: { line, column },
        message: `The word "${startOf(word, 80)}" is not written in Latin letters alone: ${letters.map((letter) => `"${letter}" is ${nameOfSign(letter)}`).join(', ')}.`,
        fix: `Type the word again in line ${line} of ${file}, unless you mean this letter.`,
      })
    }
    for (const { place, value } of ends) {
      const [blank] = /^\s|\s$/u.exec(value)!
      add({
        code: 'BLANK_AT_AN_END', file, path: [], spot: at(place),
        message: `${written(value)} ${/^\s/.test(value) ? 'begins' : 'ends'} with a blank that nobody sees${blank === ' ' ? '' : ` (${nameOfSign(blank)})`}.`,
        fix: `Write ${written(value.trim())} in line ${at(place).line} of ${file}.`,
      })
    }
    for (const { place, value, rest } of cut) {
      add({
        code: 'TEXT_CUT_OFF', file, path: [], spot: at(place),
        message: `This text ends at the "#": it is ${written(value)}, and "${short(`#${rest}`)}" is a comment that nobody gets.`,
        fix: `Put the whole text in quotes in line ${at(place).line} of ${file}. For a comment, write a blank behind the "#".`,
      })
    }
  }
}

/** The texts that begin or end with a blank. One of blanks and signs alone stands between others, such as ", ". */
function withBlanksIn(text: string): Array<{ place: number; value: string }> {
  const found: Array<{ place: number; value: string }> = []
  visit(readYaml(text).document, {
    Scalar: (_, { value, type, range }) => {
      if (typeof value === 'string' && !type?.startsWith('BLOCK') && value !== value.trim() && !value.endsWith('\n') && /[\p{L}\p{N}]/u.test(value)) found.push({ place: range![0], value })
    },
  })
  return found
}

const short = (text: string): string => (text.length > 60 ? `${startOf(text, 57)}...` : text)
const written = (text: string): string => JSON.stringify(short(text))

/** The texts without quotes that end at a "#" which was meant as a part of them. */
function cutOffIn(text: string): Array<{ place: number; value: string; rest: string }> {
  const found: Array<{ place: number; value: string; rest: string }> = []
  visit(readYaml(text).document, {
    Scalar: (_, { value, type, comment, range }) => {
      if (type !== 'PLAIN' || typeof value !== 'string' || !comment || !/^[\p{L}\p{N}]/u.test(comment)) return
      // not the comment of a line below
      if (/^[ \t]+#/.test(text.slice(range![1]))) found.push({ place: range![0], value, rest: comment.split('\n')[0]!.trimEnd() })
    },
  })
  return found
}

/** What stands in one line, with the place of the first one. The list is in the order of the text. */
function byLine<Item extends { at: number }>(text: string, items: readonly Item[]): Array<{ place: number; those: [Item, ...Item[]] }> {
  const lines: Array<{ place: number; those: [Item, ...Item[]] }> = []
  let end = -1
  for (const item of items) {
    if (item.at < end) {
      lines.at(-1)!.those.push(item)
      continue
    }
    lines.push({ place: item.at, those: [item] })
    end = text.indexOf('\n', item.at)
    if (end < 0) end = text.length + 1
  }
  return lines
}

/** Those in the values of the file that its text writes out. */
function escapedIn(text: string): Array<{ sign: string; at: number }> {
  const found: Array<{ sign: string; at: number }> = []
  const { document, unreadable } = readYaml(text)
  if (unreadable) return found
  visit(document, {
    Scalar(_, node) {
      if (node.type !== 'QUOTE_DOUBLE' || typeof node.value !== 'string') return
      for (const { sign } of strangeIn(node.value)) found.push({ sign, at: node.range?.[0] ?? 0 })
    },
  })
  return found
}

/** `U+E0044` is a "D" that no page shows. */
const tagsOf = (signs: readonly string[]): string => startOf(signs.flatMap((sign) => (/[\u{e0020}-\u{e007e}]/u.test(sign) ? [String.fromCodePoint(sign.codePointAt(0)! - 0xe0000)] : [])).join(''), 200)
