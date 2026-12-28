/** Tables as text: RFC 4180, with the separators that programs use beside the comma. The first line names the columns. */
import type { ReadText } from './json-text.ts'

export const SEPARATORS: readonly string[] = [',', ';', '\t', '|']

export interface CsvRow {
  /** The line of the text in which it begins, from 1. */
  line: number
  cells: string[]
}

/** Every row with its cells. Lines without anything in them are passed over. */
export function readCsvText(text: string, separator: string, mostRows: number): ReadText<CsvRow[]> {
  const rows: CsvRow[] = []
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
          if (end < 0) return { ok: false, why: `in line ${begun} a cell begins with " and does not end` }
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
        if (at < text.length && text[at] !== separator && text[at] !== '\n' && text[at] !== '\r') return { ok: false, why: `in line ${line} something stands behind the " that ends a cell` }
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
    if (row.cells.length === 1 && row.cells[0] === '') continue
    if (rows.push(row) > mostRows + 1) return { ok: false, why: `it has more than ${mostRows} rows` }
  }
  return { ok: true, value: rows }
}

/** One line of a table. A cell stands in quotes when it holds something that would end it. */
export const writeCsvLine = (cells: readonly string[], separator: string): string =>
  `${cells.map((cell) => (/["\r\n]|^\s|\s$/.test(cell) || cell.includes(separator) || (cell === '' && cells.length === 1) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(separator)}\r\n`
