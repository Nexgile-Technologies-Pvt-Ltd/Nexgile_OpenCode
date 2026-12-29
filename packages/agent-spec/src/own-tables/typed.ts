/**
 * Rows as somebody types them into a field of a form, or pastes them out of a spreadsheet: one line for each row, and between two values a tab, a semicolon
 * or a comma, whichever the first line has. What stands in them is checked where the rows are used.
 */
import type { MadeUpRow, RowsBack } from '../schema/test-rows.ts'
import { lineOf, linesOfTable } from './csv.ts'

export type TypedRows<Row> = { ok: true; rows: Row[] } | { ok: false; line: number; why: 'broken' | 'too_many' | 'no_name' | 'same_name' }

function betweenIn(text: string): string {
  const [first = ''] = text.replace(/"(?:[^"]|"")*"/g, '').trimStart().split('\n', 1)
  return ['\t', ';', ','].find((sign) => first.includes(sign)) ?? ','
}

const trimmed = (value: string | null): string | null => value?.trim() || null

/** A line with nothing but spaces. `""` is a row whose only value is missing. */
const isBlank = ([first, ...more]: ReadonlyArray<string | null>): boolean => more.length === 0 && first !== '' && trimmed(first ?? null) === null

/** The rows that have to come back. */
export function typedRowsBack(text: string): TypedRows<RowsBack[number]> {
  const rows: RowsBack = []
  for (const { line, cells, isBroken } of linesOfTable(text, betweenIn(text))) {
    if (isBroken) return { ok: false, line, why: 'broken' }
    if (!isBlank(cells)) rows.push(cells.map(trimmed))
  }
  return { ok: true, rows }
}

/** The rows of one business object. The first line has the names of the fields. */
export function typedMadeUp(text: string): TypedRows<MadeUpRow> {
  const rows: MadeUpRow[] = []
  let names: string[] | null = null
  for (const { line, cells, isBroken } of linesOfTable(text, betweenIn(text))) {
    if (isBroken) return { ok: false, line, why: 'broken' }
    if (isBlank(cells)) continue
    const values = cells.map(trimmed)
    if (names === null) {
      const found = values.map((name) => name ?? '')
      if (found.includes('')) return { ok: false, line, why: 'no_name' }
      if (new Set(found).size < found.length) return { ok: false, line, why: 'same_name' }
      names = found
      continue
    }
    if (values.length > names.length) return { ok: false, line, why: 'too_many' }
    rows.push(Object.fromEntries(names.flatMap((name, at) => (values[at] == null ? [] : [[name, values[at]!]]))))
  }
  return { ok: true, rows }
}

/** Rows as such a text. */
export const textOfRows = (rows: ReadonlyArray<readonly (string | number | boolean | null)[]>): string => rows.map((row) => lineOf(row.map((value) => (value === null ? null : String(value))))).join('\n')
