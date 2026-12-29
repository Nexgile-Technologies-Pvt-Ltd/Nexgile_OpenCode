/**
 * What stands beside a value and says what it is: the words before it on its line, the line above when nothing else stands there, and the
 * head of its column in a table. A tax number has a shape that many numbers have, and `Steuer-ID` before it makes it one.
 */

import { cellAt, type NamedCell, namedCellsIn } from './cells.ts'

/** Characters before a value in which a word may say what it is. */
const CONTEXT_CHARS = 60
/** What separates the cells of a table, in Markdown, a file of a spreadsheet, or text copied from one. */
const CELL_ENDS = ['|', '\t', ';', ','] as const
/** Columns that are held apart by spaces, as a terminal prints them and as they come out of a PDF. */
export const SPACES = '  '
/** A table has at most so many columns, and a longer line is none. */
const COLUMNS_MAX = 60
const LINE_MAX = 4_000

/** Between a word and its value there may be other values of a list, but no other word with a number: `passport X1234567, invoice 4711`. */
const ONLY_A_LIST = /^[^\p{N}]*$|^[^\p{N}]{0,40}(?:[\p{N}\p{Lu}./-]{4,40}(?:[\s,;&]|und|and|oder|or|et|ou|y|o|e|en|i|lub){1,8})+$/u

/** What says that the value is something else: a new sentence, or a word that has numbers of its own. */
const SOMETHING_ELSE = /[.!?]\s+\p{Lu}\p{Ll}|(?<!\p{L})(?:rechnung|bestell|auftrag|artikel|vorgang|ticket|invoice|order|receipt|item(?!\p{Ll})|part(?!\p{Ll})|gate(?!\p{Ll})|flight|flug|facture|commande|factura|pedido|billet|fattura|ordine|faktura|room(?!\p{Ll})|zimmer)/iu
const between = (text: string): boolean => ONLY_A_LIST.test(text) && !SOMETHING_ELSE.test(text)

export interface Beside {
  /**
   * Whether one of `words` says that the value at `start` is one. `words` has the flags `giu`. `mayStand`: what may stand between the word
   * and the value, when it is less than usual.
   */
  says(start: number, words: RegExp, mayStand?: RegExp): boolean
}

interface Table {
  start: number
  end: number
  cellEnd: string
  heads: readonly string[]
}

export function besideIn(text: string): Beside {
  let tables: readonly Table[] | null = null
  let cells: readonly NamedCell[] | null = null
  /** Where the line of `start` begins, or null when that is further away than `most`: a text without line breaks can be very long. */
  const lineStartOf = (start: number, most: number): number | null => {
    const from = Math.max(0, start - most)
    const at = text.slice(from, start).lastIndexOf('\n')
    return at !== -1 ? from + at + 1 : from === 0 ? 0 : null
  }

  function headOf(start: number): string {
    tables ??= tablesIn(text)
    // the last table that begins before it
    let [low, high] = [0, tables.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (tables[middle]!.start <= start) low = middle + 1
      else high = middle
    }
    const table = tables[low - 1]
    if (!table || start >= table.end) return ''
    const lineStart = lineStartOf(start, LINE_MAX)
    return lineStart === null || lineStart <= table.start ? '' : (table.heads[cellsBefore(text.slice(lineStart, start), table.cellEnd)] ?? '')
  }

  return {
    says(start, words, mayStand) {
      const lineStart = lineStartOf(start, CONTEXT_CHARS)
      let from = lineStart ?? start - CONTEXT_CHARS
      // `Steuer-ID:` alone on the line above says it too
      if (lineStart !== null && lineStart > 0 && /^[\s>|*"'-]*$/.test(text.slice(lineStart, start))) {
        const above = lineStartOf(lineStart - 1, CONTEXT_CHARS) ?? lineStart - CONTEXT_CHARS
        if (/:\s*$/.test(text.slice(above, lineStart))) from = Math.max(above, start - CONTEXT_CHARS)
      }
      // `customerBirthDate`, as a program writes it in a text, is `customer Birth Date`
      const part = wordsInField(text.slice(from, start))
      let last: RegExpMatchArray | undefined
      for (const match of part.matchAll(words)) last = match
      const rest = last && part.slice(last.index! + last[0].length)
      if (rest !== undefined && (mayStand ? mayStand.test(rest) : between(rest))) return true
      const head = wordsInField(headOf(start))
      if (head !== '' && head.search(words) !== -1) return true
      cells ??= namedCellsIn(text)
      return cellAt(cells, start)?.heads.some((one) => wordsInField(one).search(words) !== -1) === true
    },
  }
}

/** `customerBirthDate` is `customer Birth Date`, and `customer_tax_id` is `customer tax id`. */
export const wordsInField = (text: string): string => text.replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').replaceAll('_', ' ')

const cellsBefore = (line: string, cellEnd: string): number => {
  if (cellEnd === SPACES) return line.match(/\S {2,}/g)?.length ?? 0
  let count = 0
  let quoted = false
  for (const char of line) {
    if (char === '"') quoted = !quoted
    else if (char === cellEnd && !quoted) count++
  }
  return count
}

/** Spaces at the end of a line hold nothing apart, and a tab there does. */
const cellsIn = (line: string, cellEnd: string): number => cellsBefore(cellEnd === SPACES ? line.trimEnd() : line, cellEnd)

/** The tables of a text: at least two lines, one after the other, with the same number of cells. */
export function tablesIn(text: string): Table[] {
  const { tables, open } = linesIn(text)
  return open && open.end > open.start ? [...tables, open] : tables
}

/** The heads of the table that the next line of this text could go on with. A line counts to a table by the number of its cells, so by all of it. */
export const openHeads = (lines: string): readonly string[] => linesIn(lines).open?.heads ?? []

function linesIn(text: string): { tables: Table[]; open: Table | null } {
  const tables: Table[] = []
  let open: (Table & { cells: number }) | null = null
  let start = 0
  while (start < text.length) {
    let end = text.indexOf('\n', start)
    if (end === -1) end = text.length
    const line = end - start > LINE_MAX ? '' : text.slice(start, end)
    const cells: number = open && line !== '' ? cellsIn(line, open.cellEnd) : 0
    if (open && cells === open.cells) open.end = end
    else {
      if (open && open.end > open.start) tables.push(open)
      open = null
      const cellEnd = FIELD_OF_JSON.test(line) ? undefined : (CELL_ENDS.find((one) => line.includes(one)) ?? (areHeadsInSpaces(line) ? SPACES : undefined))
      const count = cellEnd ? cellsIn(line, cellEnd) : 0
      if (cellEnd && count > 0 && count <= COLUMNS_MAX) open = { start, end: start, cellEnd, cells: count, heads: headsOf(line, cellEnd) }
    }
    start = end + 1
  }
  return { tables, open }
}

/** `"born": "1984-03-12",`: lines of JSON have one comma each, and the first one is no head of the others. */
const FIELD_OF_JSON = /^\s{0,80}(["'])[^"'\n]{1,60}\1\s{0,3}:/

/** Not two sentences with two spaces between them. */
const areHeadsInSpaces = (line: string): boolean => /\S {2,}\S/.test(line) && !/[.!?:](?: {2,}|$)/.test(line)

/** The cells of a line, without their quotes. */
export function headsOf(line: string, cellEnd: string): string[] {
  if (cellEnd === SPACES) return line.trim().split(/ {2,}/)
  const cells: string[] = []
  let quoted = false
  let cell = ''
  for (const char of line) {
    if (char === '"') quoted = !quoted
    else if (char === cellEnd && !quoted) {
      cells.push(cell.trim())
      cell = ''
    } else cell += char
  }
  return [...cells, cell.trim()]
}
