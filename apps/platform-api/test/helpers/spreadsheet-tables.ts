/** A table that leaves as a file twice: with commas between the cells, and with semicolons for a German or French Excel. */
import { expect } from 'bun:test'
import { csvRows } from '@nexgile/file-readers/csv'

/** The table as a program reads it that takes `separator` for the one between two cells, as Excel does. */
export const tableOf = (file: string, separator: ',' | ';'): string[][] => [...csvRows(`sep=${separator}\n${file.replace(/^\uFEFF/, '')}`)!]

/** Where people write 1.2.2026, a spreadsheet takes a demand 1.10 or a release 1.2.0 for a day. */
const LIKE_A_DAY = /^\d{1,2}\.\d{1,2}(\.\d{0,3})?$/

/** The file with semicolons begins with a byte order mark and holds the same cells as the one with commas, where a text like a day has a `'` in front; returns its table. */
export function sameTable(semicolons: string, commas: string): string[][] {
  const table = tableOf(semicolons, ';')
  expect(semicolons.startsWith('\uFEFF')).toBe(true)
  expect(table[0]!.length).toBeGreaterThan(1)
  expect(table).toEqual(tableOf(commas, ',').map((row) => row.map((cell) => (LIKE_A_DAY.test(cell) ? `'${cell}` : cell))))
  return table
}
