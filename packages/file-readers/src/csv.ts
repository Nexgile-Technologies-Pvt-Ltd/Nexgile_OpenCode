/**
 * CSV files to Markdown (DRD-10): a table like that of an Excel sheet (`table-text.ts`), its first column the number of
 * the row as Excel counts it. The separator is the one of tab, `;` and `,` that gives the rows the same number of
 * columns; Excel's own line `sep=;` names it. Without a separator the file stays the text it is.
 *
 * At most `MAX_FILLED_CELLS` are read, and as many rows as the text has room for: the text then ends with the row where
 * reading stopped, and the note `cells_left_out` has the row and the number of cells that are missing.
 */
import type { ReadingNote } from './notes.ts'
import { readBlocks, Writer, writeTables } from './table-text.ts'
import { MAX_FILLED_CELLS, type Cell, type Row } from './xlsx-sheets.ts'
import { oneLine } from './xlsx-workbook.ts'

/** On equal terms the first one is right: `1,5;2,5` has two decimal commas. */
const SEPARATORS = ['\t', ';', ','] as const
/** Rows that show which separator the file has. */
const SAMPLE_ROWS = 1_000

/** Each row of the file as its fields. A field in quotes may hold separators, line breaks and doubled quotes. */
function* rowsOf(text: string, separator: string): Generator<string[]> {
  const rest = `[^${separator.replace(/[\]\\^-]/, '\\$&')}\\r\\n]*`
  const plain = new RegExp(rest, 'y')
  const quoted = new RegExp(`${separator === '\t' ? ' ' : '[ \\t]'}*"([^"]*(?:""[^"]*)*)"(${rest})`, 'y')
  let at = 0
  let fields: string[] = []
  while (at < text.length) {
    quoted.lastIndex = plain.lastIndex = at
    // a quote that nothing closes is a character like others
    const inQuotes = /["\s]/.test(text[at]!) ? quoted.exec(text) : null
    if (inQuotes) {
      fields.push(inQuotes[1]!.replaceAll('""', '"') + inQuotes[2]!)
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
    yield fields
    fields = []
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1
  }
}

/** The separator that splits most rows, and into the same number of fields; null when most rows have none. */
function separatorOf(text: string): string | null {
  let best: { separator: string; score: number } | null = null
  for (const separator of SEPARATORS) {
    const counts = new Map<number, number>()
    let rows = 0
    for (const fields of rowsOf(text, separator)) {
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

/** The rows of a CSV file as their fields, an empty row as one empty field; null for a text without a separator. */
export const csvRows = (text: string): Generator<string[]> | null => csvTable(text)?.rows ?? null

/** The same, with the sign that stands between the fields. */
export function csvTable(text: string): { separator: string; rows: Generator<string[]> } | null {
  const named = /^sep=(.)\r?\n/.exec(text)
  const body = named ? text.slice(named[0].length) : text
  const separator = named ? named[1]! : separatorOf(body)
  return separator ? { separator, rows: rowsOf(body, separator) } : null
}

/** Digits with separators, a sign, a currency or a percent sign. */
const NUMBER = /^[-+(]?\s?\p{Sc}?\s?[-+]?\d[\d.,'\s]*(e[-+]?\d+)?\s?[%\p{Sc}]?\)?$/iu
const DATE = /^(\d{4}([-./])\d{1,2}\2\d{1,2}|\d{1,2}([-./])\d{1,2}\3(\d{4}|\d\d))(?![\d.,])/
const kindOf = (text: string): Cell['kind'] => (DATE.test(text) ? 'date' : NUMBER.test(text) ? 'number' : 'text')

export function convertCsv(text: string, limits: { maxChars: number; maxCells?: number }): { markdown: string; notes: ReadingNote[] } {
  const all = csvRows(text)
  if (!all) return { markdown: text, notes: [] }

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
