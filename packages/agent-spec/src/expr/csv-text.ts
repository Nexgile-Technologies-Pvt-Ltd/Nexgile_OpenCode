/** Tables as text: RFC 4180, with the separators that programs use beside the comma. The first line names the columns. */
import type { ReadText } from './json-text.ts'

export const SEPARATORS: readonly string[] = [',', ';', '\t', '|']

export interface CsvRow {
  /** The line of the text in which it begins, from 1. */
  line: number
  cells: string[]
}

/**
 * Each row with its cells, one after the other, so that whoever wants only the first ones stops there. Lines without anything in them are
 * passed over. What comes back at the end says why the rest is no table, or null when all of it was one.
 */
export function* csvRows(text: string, separator: string): Generator<CsvRow, string | null> {
  let at = text.startsWith('\ufeff') ? 1 : 0
  let line = 1
  while (at < text.length) {
    const row: CsvRow = { line, cells: [] }
    for (;;) {
      if (text[at] === '"') {
        const begun = line
        let cell = ''
        for (let from = ++at; ; ) {
          const end = text.indexOf('"', from)
          if (end < 0) return `in line ${begun} a cell begins with " and does not end`
          cell += text.slice(from, end)
          if (text[end + 1] !== '"') {
            at = end + 1
            break
          }
          cell += '"'
          from = end + 2
        }
        for (let i = 0; i < cell.length; i++) if (cell[i] === '\n' || (cell[i] === '\r' && cell[i + 1] !== '\n')) line++
        row.cells.push(cell)
        if (at < text.length && text[at] !== separator && text[at] !== '\n' && text[at] !== '\r') return `in line ${line} something stands behind the " that ends a cell`
      } else {
        let end = at
        while (end < text.length && text[end] !== separator && text[end] !== '\n' && text[end] !== '\r') end++
        row.cells.push(text.slice(at, end))
        at = end
      }
      if (text[at] !== separator) break
      at++
    }
    if (text[at] === '\r' && text[at + 1] === '\n') at++
    at++
    line++
    if (row.cells.length > 1 || row.cells[0] !== '') yield row
  }
  return null
}

/** All rows of a table that has no more than so many, beside the one with the titles. */
export function readCsvText(text: string, separator: string, mostRows: number): ReadText<CsvRow[]> {
  const rows: CsvRow[] = []
  const work = csvRows(text, separator)
  for (;;) {
    const { done, value } = work.next()
    if (done) return value === null ? { ok: true, value: rows } : { ok: false, why: value }
    if (rows.push(value) > mostRows + 1) return { ok: false, why: `it has more than ${mostRows} rows` }
  }
}

/** One line of a table. A cell stands in quotes when it holds something that would end it. */
export const writeCsvLine = (cells: readonly string[], separator: string): string =>
  `${cells.map((cell) => (/["\r\n]|^\s|\s$/.test(cell) || cell.includes(separator) || (cell === '' && cells.length === 1) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(separator)}\r\n`
