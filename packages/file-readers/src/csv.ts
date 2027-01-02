/**
 * CSV files to Markdown (DRD-10): a table like that of an Excel sheet (`table-text.ts`), its first column the number of
 * the row as Excel counts it. The separator is the one of tab, `;`, `,` and `|` that gives the rows the same number of
 * columns; Excel's own line `sep=;` names it. Without a separator the file stays the text it is.
 *
 * At most `MAX_FILLED_CELLS` are read, and as many rows as the text has room for: the text then ends with the row where
 * reading stopped, and the note `cells_left_out` has the row and the number of cells that are missing.
 */
import type { ReadingNote } from './notes.ts'
import { readBlocks, Writer, writeTables } from './table-text.ts'
import { beginningOf } from './text-pieces.ts'
import { MAX_FILLED_CELLS, type Cell, type Row } from './xlsx-sheets.ts'
import { oneLine } from './xlsx-workbook.ts'

/** On equal terms the first one is right: `1,5;2,5` has two decimal commas. */
const SEPARATORS = ['\t', ';', ',', '|'] as const
/** Rows that show which separator the file has. */
const SAMPLE_ROWS = 1_000

/** So many characters show which separator a large file has. */
const SAMPLE_CHARS = 4_000_000

/** How a file is written. */
interface Signs {
  separator: string
  /** Databases write a quote in a field as `\\"`, where others double it. */
  isEscaped: boolean
}
const PLAIN = { doubled: '[^"]*(?:""[^"]*)*', escaped: '[^"\\\\]*(?:(?:""|\\\\[^])[^"\\\\]*)*' }

/**
 * Each row of the file as its fields. A field in quotes may hold separators, line breaks and doubled quotes. `isWhole` false: the text goes on, so the rows end before the first one for
 * which what comes behind the text could matter. Answers where the last one ended. `onRest`: words stand behind the quote that closes a field, which no program writes.
 */
function* rowsOf(text: string, { separator, isEscaped }: Signs, isWhole = true, onRest?: () => void): Generator<string[], number> {
  const rest = `[^${separator.replace(/[\]\\^-]/, '\\$&')}\\r\\n]*`
  const plain = new RegExp(rest, 'y')
  const before = `${separator === '\t' ? ' ' : '[ \\t]'}*"`
  const quoted = new RegExp(`${before}(${isEscaped ? PLAIN.escaped : PLAIN.doubled})"(${rest})`, 'y')
  const opens = new RegExp(before, 'y')
  let at = 0
  let end = 0
  let fields: string[] = []
  while (at < text.length) {
    quoted.lastIndex = plain.lastIndex = at
    // a quote that nothing closes is a character like others
    const inQuotes = /["\s]/.test(text[at]!) ? quoted.exec(text) : null
    if (!isWhole) {
      opens.lastIndex = at
      // what closes it comes later, or the quote that seems to close it is the first one of two
      if (inQuotes ? inQuotes[2]!.startsWith('"') : opens.test(text)) return end
    }
    if (inQuotes) {
      if (onRest && inQuotes[2]!.trim() !== '') onRest()
      fields.push((isEscaped ? inQuotes[1]!.replace(/""|\\["\\]/g, (sign) => sign[1]!) : inQuotes[1]!.replaceAll('""', '"')) + inQuotes[2]!)
      at = quoted.lastIndex
    } else {
      fields.push(plain.exec(text)![0])
      at = plain.lastIndex
    }
    if (text[at] === separator) {
      at += 1
      if (at < text.length) continue
      fields.push('')
    }
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1
    if (!isWhole && at >= text.length) return end
    yield fields
    fields = []
    end = at
  }
  return end
}

/** The same for a text that comes in pieces: only the row that has begun stays at hand. */
function* rowsIn(pieces: Iterable<string>, signs: Signs): Generator<string[]> {
  let text = ''
  /** Behind a row that did not end in what is there, nobody looks again before there is twice as much: a quote that nothing closes would take hours. */
  let least = 0
  for (const piece of pieces) {
    text += piece
    if (text.length < least) continue
    const end = yield* rowsOf(text, signs, false)
    text = text.slice(end)
    least = end === 0 ? text.length * 2 : 0
  }
  yield* rowsOf(text, signs)
}

/** The separator that splits most rows, and into the same number of fields; null when most rows have none. */
function separatorOf(text: string): string | null {
  let best: { separator: string; score: number } | null = null
  for (const separator of SEPARATORS) {
    const counts = new Map<number, number>()
    let rows = 0
    for (const fields of rowsOf(text, { separator, isEscaped: false })) {
      if (fields.every((field) => field.trim() === '')) continue
      rows += 1
      counts.set(fields.length, (counts.get(fields.length) ?? 0) + 1)
      if (rows === SAMPLE_ROWS) break
    }
    const split = rows - (counts.get(1) ?? 0)
    counts.delete(1)
    const score = (split + Math.max(0, ...counts.values())) / rows
    if (split * 2 > rows && score > (best?.score ?? 0)) best = { separator, score }
  }
  return best?.separator ?? null
}

/** Whether `\\"` is a quote in a field. In `"C:\\bills\\"` it is the end of one, and there nothing stands behind it. */
function isEscapedIn(text: string, separator: string): boolean {
  if (!text.includes('\\"')) return false
  const restsOf = (isEscaped: boolean): number => {
    let [rests, rows] = [0, 0]
    for (const _ of rowsOf(text, { separator, isEscaped }, true, () => void rests++)) if (++rows === SAMPLE_ROWS) break
    return rests
  }
  const doubled = restsOf(false)
  return doubled > 0 && restsOf(true) < doubled
}

/** The rows of a CSV file as their fields, an empty row as one empty field; null for a text without a separator. */
export const csvRows = (text: string | Iterable<string>): Generator<string[]> | null => csvTable(text)?.rows ?? null

/**
 * A row with as many fields as the heading has. Excel leaves out the separators at the end of a line when the last columns of that
 * block of 16 rows are empty (KB 77295), and other programs write more of them than there are headings: both are empty cells. Null
 * for a row with more that say something, for a separator in a text without quotes moves every cell behind it, and for one that ends
 * before one of the columns in `needed`, as the last line of a file that was cut off.
 */
export function rowOfWidth(fields: readonly string[], width: number, needed: Iterable<number>): string[] | null {
  if (fields.length <= Math.max(-1, ...needed) || fields.slice(width).some((field) => field.trim() !== '')) return null
  return Array.from({ length: width }, (_, i) => fields[i] ?? '')
}

/** The same, with the sign that stands between the fields. A text in pieces is one of which nobody has to have all (`openText`). */
export function csvTable(text: string | Iterable<string>): { separator: string; rows: Generator<string[]> } | null {
  const begin = typeof text === 'string' ? text : beginningOf(text, SAMPLE_CHARS)
  const named = /^sep=(.)\r?\n/.exec(begin)
  const separator = named ? named[1]! : separatorOf(begin)
  if (!separator) return null
  const from = named?.[0].length ?? 0
  const signs = { separator, isEscaped: isEscapedIn(begin.slice(from), separator) }
  return { separator, rows: typeof text === 'string' ? rowsOf(text.slice(from), signs) : rowsIn(after(text, from), signs) }
}

/** The pieces without the first characters, which all stand in the first one. */
function* after(pieces: Iterable<string>, from: number): Generator<string> {
  let rest = from
  for (const piece of pieces) {
    yield piece.slice(rest)
    rest = 0
  }
}

/** Digits with separators, a sign, a currency or a percent sign. */
const NUMBER = /^[-+(]?\s?\p{Sc}?\s?[-+]?\d[\d.,'\s]*(e[-+]?\d+)?\s?[%\p{Sc}]?\)?$/iu
const DATE = /^(\d{4}([-./])\d{1,2}\2\d{1,2}|\d{1,2}([-./])\d{1,2}\3(\d{4}|\d\d))(?![\d.,])/
const kindOf = (text: string): Cell['kind'] => (DATE.test(text) ? 'date' : NUMBER.test(text) ? 'number' : 'text')

export function convertCsv(text: string | Iterable<string>, limits: { maxChars: number; maxCells?: number }): { markdown: string; notes: ReadingNote[] } {
  const all = csvRows(text)
  // no table, and the rest of a text is cut where all texts are
  if (!all) return { markdown: typeof text === 'string' ? text : beginningOf(text, limits.maxChars + 1), notes: [] }

  const maxCells = limits.maxCells ?? MAX_FILLED_CELLS
  const rows: Row[] = []
  let number = 0
  let filled = 0
  let stoppedAt: number | null = null
  for (const fields of all) {
    number += 1
    const cells = fields.flatMap((field, column): Cell[] => {
      const value = oneLine(field)
      return value === '' ? [] : [{ column, text: value, kind: kindOf(value) }]
    })
    if (cells.length === 0) continue
    filled += cells.length
    if (filled > maxCells) stoppedAt ??= number
    if (stoppedAt === null) rows.push({ number, hidden: false, cells })
  }

  const out = new Writer(limits.maxChars)
  const from = writeTables({ remarks: [], isHiddenColumn: () => false }, readBlocks({ rows, merged: [] }), out) ?? stoppedAt
  if (from === null) return { markdown: out.parts.join('\n\n'), notes: [] }
  const left = filled - rows.filter((row) => row.number < from).reduce((n, row) => n + row.cells.length, 0)
  return {
    markdown: [...out.parts, `Reading stopped at row ${from}: the file holds more than can be read.`].join('\n\n'),
    notes: [{ code: 'cells_left_out', count: 1, places: [`from row ${from} (${left} ${left === 1 ? 'cell' : 'cells'})`] }],
  }
}
