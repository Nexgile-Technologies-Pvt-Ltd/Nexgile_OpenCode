/** What the process that reads rows (`rows.ts`) is told, and what comes back when a file has none. Nothing here reads a file. */
import type { RowsRead } from '@nexgile/agent-spec/data-step'
import { type Unreadable, WHY_UNREADABLE } from '@nexgile/agent-spec/documents'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { FileTable } from '@nexgile/agent-spec/schema'

export interface RowsOrder {
  table: FileTable
  /** By whose clock a day with a time is meant. */
  timeZone: string
}

/** Of these kinds, a file has tables and nothing around them. */
const TABLE_TYPES: readonly string[] = [TYPES.xlsx, TYPES.xls, TYPES.ods, TYPES.csv, TYPES.text]
export const isTable = (type: string | null): type is string => type !== null && TABLE_TYPES.includes(type)

const not = (why: string, code: 'wrong_value' | 'too_large' = 'wrong_value'): RowsRead => ({ ok: false, code, message: `The rows of the file cannot be read. ${why}` })
export const notRead = (why: Unreadable): RowsRead => not(WHY_UNREADABLE[why], why === 'too_much' ? 'too_large' : 'wrong_value')
export const NO_TABLE = not('Rows are read from Excel workbooks and from tables that are written as text (CSV).')
export const NO_FILES_HERE = not('This area does not read such files. An administrator can switch it on: "features: [files]" in the settings of the area.')
export const LOST = not('The file is not there any more.')

/**
 * Of a file that somebody made up for a try or a test: the text of the sheet that is wanted. A line such as "## Prices" begins a sheet with this
 * name. A text without such a line is the one sheet of its file, whatever its name.
 */
export function sheetOfText(text: string, sheet: string | number = 1): string | null {
  const [before = '', ...rest] = text.split(/^## +(.+?)[ \t]*(?:\r?\n|$(?![^]))/m)
  if (rest.length === 0) return typeof sheet === 'number' && sheet > 1 ? null : text
  const sheets = rest.flatMap((name, index) => (index % 2 === 0 ? [{ name, text: rest[index + 1] ?? '' }] : []))
  if (before.trim() !== '') sheets.unshift({ name: '', text: before })
  return (typeof sheet === 'number' ? sheets[sheet - 1] : sheets.find(({ name }) => name.toLowerCase() === sheet.toLowerCase()))?.text ?? null
}

/** The names of the sheets are words of the file, so none of them is told. */
export const noSheet = (sheet: string | number, there: number): RowsRead => ({
  ok: false, code: 'wrong_value',
  message: `The file has no sheet ${typeof sheet === 'number' ? `number ${sheet}` : `"${sheet}"`}.${there > 0 ? ` It shows ${there} ${there === 1 ? 'sheet' : 'sheets'}.` : ''}`,
})
