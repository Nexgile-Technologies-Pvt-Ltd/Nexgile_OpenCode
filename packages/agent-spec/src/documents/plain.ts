/** Files that are text already: how their signs are written, and where the headings of Markdown and the first line of a table are. */
import { csvRows, SEPARATORS } from '../expr/csv-text.ts'
import { Blocks, unreadable, type Converted } from './blocks.ts'
import { fences } from './fences.ts'
import { plainWords, struck } from './struck.ts'
import { isHeadOfTable, MOST_HEAD as MOST_NAMES } from './table-parts.ts'

/** The first line of a table stands before each part of it, so a longer one is cut there. */
export const MOST_HEAD = 1_600
const CUT_HEAD = `The first line of the table is very long. Only its first ${MOST_HEAD.toLocaleString('en-US')} characters stand before each part.`

const GUESSED = 'The file does not say how its signs are written. Some of them may be wrong.'

/** The text, or null when these bytes are none. `named`: what the file or the system says about its signs. */
export function decoded(bytes: Uint8Array, named?: string): { text: string; isGuessed: boolean } | null {
  const [a, b, c] = bytes
  const marked = a === 0xef && b === 0xbb && c === 0xbf ? 'utf-8' : a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : null
  if (marked === null && bytes.subarray(0, 10_000).includes(0)) return null
  for (const label of [marked, 'utf-8', named]) {
    if (!label) continue
    try {
      return { text: new TextDecoder(label as 'utf-8', { fatal: true }).decode(bytes), isGuessed: false }
    } catch {
      // another way to write signs, or a name that nobody knows
    }
  }
  return { text: new TextDecoder('windows-1252').decode(bytes), isGuessed: true }
}

/** The line of Markdown between the first row of a table and the others: `|---|:-:|`. */
const isUnderHead = (line: string): boolean => line.length < 100_000 && line.includes('|') && /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/.test(line.trim())

/** `~~old~~` of Markdown is struck out, and in a piece of code it is only text. */
const withStruck = (text: string): string => text.replace(/`[^`\n]{0,500}`|~~(?=[^\s~])([^~]*[^\s~])~~(?!~)/g, (all, words?: string) => (words === undefined ? all : struck(words)))

/** `markdown`: a line with `#` is a heading. `table`: the first line belongs to every other one. */
export function convertPlain(bytes: Uint8Array, form: 'text' | 'markdown' | 'table'): Converted {
  const read = decoded(bytes)
  return read ? convertText(read.text, form, read.isGuessed ? [GUESSED] : []) : unreadable('damaged')
}

/** The same for a text whose signs are known. `notes`: what else is to be said about it. */
export function convertText(text: string, form: 'text' | 'markdown' | 'table', notes: readonly string[] = []): Converted {
  const lines = plainWords(text).split(/\r\n|\r|\n/)
  const blocks = new Blocks()
  if (form === 'table') {
    const [first = { text: '', line: 1 }, ...rows] = rowsOf(lines)
    const hasRows = rows.length > 0
    const isLong = first.text.length > MOST_HEAD
    const wide = isLong && hasRows ? wideTable(text, notes) : null
    if (wide) return wide
    // cut in front of the parts, it stands whole among them
    if (!hasRows || isLong) blocks.add(first)
    for (const row of rows) blocks.add(row)
    const result = blocks.result([...notes, ...(hasRows && isLong ? [CUT_HEAD] : [])])
    return result.kind === 'text' && hasRows ? { ...result, head: isLong ? first.text.slice(0, MOST_HEAD).toWellFormed() : first.text } : result
  }
  let from = 0
  let paragraph: string[] = []
  const kindOf = fences()
  let isCode = false
  /** The paragraph is a piece of code, or has one in it. */
  let hasCode = false
  const sayStruck = (text: string): string => (form === 'markdown' && !hasCode ? withStruck(text) : text)
  /** The table that is read, and the line of its first row. */
  let table: { number: number; from: number } | undefined
  const flush = () => {
    blocks.add({ text: sayStruck(paragraph.join('\n')), line: from + 1 }, hasCode)
    paragraph = []
    hasCode = isCode
  }
  for (const [i, line] of lines.entries()) {
    const isFence = form === 'markdown' && kindOf(line) === 'fence'
    if (isFence) [isCode, hasCode] = [!isCode, true]
    const heading = form === 'markdown' && !isCode ? /^(#{1,6})\s+(\S.*)$/.exec(line) : null
    if (heading || (line.trim() === '' && !isCode)) flush()
    if (heading || line.trim() === '' || isFence) table = undefined
    if (table) {
      if (i > table.from + 1) blocks.add({ text: sayStruck(line), line: i + 1, table: table.number })
      continue
    }
    if (form === 'markdown' && !isCode && line.includes('|') && isUnderHead(lines[i + 1] ?? '')) {
      flush()
      table = { number: blocks.addTable(), from: i }
      blocks.setHead(table.number, line)
      // the line below it is only there to show it as a table, and nobody shows one that is longer than a part
      blocks.add({ text: line.length > MOST_NAMES ? line : `${line}\n${lines[i + 1]}`, line: i + 1, table: table.number, isHead: true })
      continue
    }
    if (heading) blocks.add({ text: sayStruck(withoutEnd(heading[2]!)), level: heading[1]!.length, line: i + 1 })
    else if (line.trim() !== '' || isCode) {
      if (paragraph.length === 0) from = i
      paragraph.push(line)
    }
  }
  flush()
  return blocks.result([...notes])
}

/** One row in ten can have more or fewer cells than there are names. With more of them it is another kind of text. */
const ODD_PART = 0.1

/** A table with more names of columns than can stand before each part: with its cells, so that each part has some of the columns. Null when it is none. */
function wideTable(text: string, notes: readonly string[]): Converted | null {
  const [first = ''] = /^[^\r\n]*/.exec(text.trimStart()) ?? []
  const separator = SEPARATORS.map((sign) => ({ sign, count: first.split(sign).length })).reduce((best, one) => (one.count > best.count ? one : best)).sign
  const rows = csvRows(plainWords(text), separator)
  const names = rows.next()
  if (names.done) return null
  const width = names.value.cells.length
  const rowOf = (cells: readonly string[]): string => `| ${cells.map((cell) => cell.replace(/\s+/g, ' ').trim().replaceAll('|', '\\|')).join(' | ')} |`
  const head = rowOf(names.value.cells)
  if (width < 3 || !isHeadOfTable(head)) return null
  const blocks = new Blocks()
  const table = blocks.addTable()
  blocks.setHead(table, head)
  blocks.add({ text: head, line: names.value.line, table, isHead: true })
  let [count, odd] = [0, 0]
  for (let row = rows.next(); !blocks.isFull; row = rows.next()) {
    if (row.done) {
      if (row.value !== null) return null
      break
    }
    const { cells, line } = row.value
    count++
    if (cells.length !== width) odd++
    blocks.add({ text: rowOf([...cells, ...Array.from({ length: Math.max(0, width - cells.length) }, () => '')]), line, table })
  }
  return odd > count * ODD_PART ? null : blocks.result([...notes])
}

/** A cell in quotation marks goes on in the next line. Without its end in so many lines or characters, its first mark was only a sign. */
const MOST_LINES = 200
const MOST_CELL = 20_000
/** After so many of them, the file does not write its cells so. */
const MOST_WITHOUT_END = 100

/** The rows of a table with something in them, each as one line. */
function rowsOf(lines: readonly string[]): Array<{ text: string; line: number }> {
  const rows: Array<{ text: string; line: number }> = []
  let withoutEnd = 0
  for (let i = 0; i < lines.length; i++) {
    const parts = [lines[i]!.trim()]
    if (parts[0] === '') continue
    let last = i
    if (withoutEnd < MOST_WITHOUT_END) {
      let characters = 0
      let end = endOf(lines[i]!, false)
      while (end === 'in_cell' && last + 1 < lines.length && last - i < MOST_LINES && characters < MOST_CELL) {
        const next = lines[++last]!
        characters += next.length
        if (next.trim() !== '') parts.push(next.trim())
        end = endOf(next, true)
      }
      if (last > i && end !== 'in_row') withoutEnd++
      if (end !== 'in_row') last = i
    }
    rows.push({ text: last === i ? parts[0]! : parts.join(' '), line: i + 1 })
    i = last
  }
  return rows
}

/** Where a line of a table ends: behind a cell, or in the middle of one in quotation marks. `isInside`: it began in one. */
function endOf(line: string, isInside: boolean): 'in_row' | 'in_cell' | 'unclear' {
  let isQuoted = isInside
  for (const { 0: marks, index } of line.matchAll(/"+/g)) {
    // two marks are one that belongs to the text, or an empty cell
    if (marks.length % 2 === 0) continue
    if (isQuoted) {
      if (!/^\s*(?:[,;\t|]|$)/.test(line.slice(index + marks.length, index + marks.length + 20))) return 'unclear'
      isQuoted = false
    } else if (/(?:^|[,;\t|])\s*$/.test(line.slice(Math.max(0, index - 20), index))) isQuoted = true
  }
  return isQuoted ? 'in_cell' : 'in_row'
}

/** A heading may end with the signs that it begins with: `## Returns ##`. In `# C#` it is a letter of the word. */
function withoutEnd(heading: string): string {
  const text = heading.trimEnd()
  let end = text.length
  while (end > 0 && text[end - 1] === '#') end--
  return end > 0 && end < text.length && /\s/.test(text[end - 1]!) ? text.slice(0, end).trimEnd() : text
}
