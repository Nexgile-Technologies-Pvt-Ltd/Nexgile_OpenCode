/** What the process that reads rows (`rows.ts`) is told, and what comes back when a file has none. Nothing here reads a file. */
import type { OnlyRows, RowsRead } from '@nexgile/agent-spec/data-step'
import { type Unreadable, WHY_UNREADABLE } from '@nexgile/agent-spec/documents'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { FileTable } from '@nexgile/agent-spec/schema'

export interface RowsOrder {
  table: FileTable
  /** By whose clock a day with a time is meant. */
  timeZone: string
  /** Values of the case, so they go to the process in front of the file and not as an argument, which other programs of the machine can see. */
  only?: OnlyRows
}
/** The argument: `before` says how many bytes stand in front of the file. */
export type RowsAsked = Omit<RowsOrder, 'only'> & { before?: number }

/** Of these kinds, a file has tables and nothing around them. */
const TABLE_TYPES: readonly string[] = [TYPES.xlsx, TYPES.xls, TYPES.ods, TYPES.csv, TYPES.text]
export const isTable = (type: string | null): type is string => type !== null && TABLE_TYPES.includes(type)

const not = (why: string, code: 'wrong_value' | 'too_large' = 'wrong_value'): RowsRead => ({ ok: false, code, message: `The rows of the file cannot be read. ${why}` })
export const notRead = (why: Unreadable): RowsRead => not(WHY_UNREADABLE[why], why === 'too_much' ? 'too_large' : 'wrong_value')
export const NO_TABLE = not('Rows are read from Excel workbooks and from tables that are written as text (CSV).')
export const NO_FILES_HERE = not('This area does not read such files. An administrator can switch it on: "features: [files]" in the settings of the area.')
export const LOST = not('The file is not there any more.')
/** Of a file that lies in another system (STP-7). */
export const CHANGED_THERE = not('It lies in another system, and somebody has changed it there since it was handed in, so it is not the file that was meant. Hand it in again.')
export const NOT_GIVEN = not('It lies in another system, which does not give it any more.')

/**
 * Of a file that somebody made up for a try or a test: the text of the sheet that is wanted. A line such as "## Prices" begins a sheet with this
 * name. A text without such a line is the one sheet of its file, whatever its name.
 */
export function sheetOfText(text: string, sheet: string | number = 1): string | null {
  const sheets = namedSheets(text)
  if (sheets[0]!.name === null) return typeof sheet === 'number' && sheet > 1 ? null : text
  return (typeof sheet === 'number' ? sheets[sheet - 1] : sheets.find(({ name }) => name!.toLowerCase() === sheet.toLowerCase()))?.text ?? null
}
/** All of them. A text without such a line has one sheet without a name. */
export function namedSheets(text: string): Array<{ name: string | null; text: string }> {
  const [before = '', ...rest] = text.split(/^## +(?! )(.*[^ \t\r\n\u2028\u2029])[ \t]*(?:\r?\n|$(?![^]))/m)
  if (rest.length === 0) return [{ name: null, text }]
  const sheets = rest.flatMap((name, index) => (index % 2 === 0 ? [{ name, text: rest[index + 1] ?? '' }] : []))
  if (before.trim() !== '') sheets.unshift({ name: '', text: before })
  return sheets
}
