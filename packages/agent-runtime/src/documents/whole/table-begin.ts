/**
 * The beginning of a table in a file, as a person sees it who opens it: the first rows of one sheet, with what each cell shows. It is for a look
 * at a file in the Console and never for a decision. It runs only in the process of `child.ts`.
 */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { type Unreadable } from '@nexgile/agent-spec/documents'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import { isOldOfficeType, OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import { FileLocked } from '@nexgile/file-readers/locked'
import { readableFile } from '@nexgile/file-readers/read-file'
import { eachRowOfText, eachRowOfWorkbook, NoSuchSheet, type SheetCell, type SheetRow, TooManyTexts } from '@nexgile/file-readers/table-rows'
import { openWorkbook } from '@nexgile/file-readers/xlsx-workbook'

export interface TableBeginOrder {
  /** The first one is 1. A text has only one. */
  sheet: number
  rows: number
  columns: number
  /** So many characters of a cell. */
  letters: number
}

/** `cells`: each row from the first column on that is told. A cell that a program would still have to calculate has no value in the file. */
export type TableBegin =
  | { ok: true; /** The names of the sheets. Of a text: none. */ sheets: string[]; rows: Array<{ number: number; cells: Array<string | null> }>; /** Of the whole sheet, those that hold something. */ count: number; columns: number }
  | { ok: false; why: Unreadable | 'no_sheet' }

/** Of a cell that a program would still have to calculate: null. */
export function shownOf(cell: SheetCell | undefined): string | null {
  if (cell === undefined) return ''
  switch (cell.kind) {
    case 'text': return cell.text
    case 'number': return cell.shown
    case 'boolean': return cell.is ? 'TRUE' : 'FALSE'
    case 'error': return cell.name
    case 'not_calculated': return null
  }
}

export async function readTableBegin(file: FileBytes, type: string, { sheet, rows: most, columns: mostColumns, letters }: TableBeginOrder): Promise<TableBegin> {
  try {
    const { bytes, contentType } = await readableFile(file, type)
    const rows: SheetRow[] = []
    let [count, columns] = [0, 0]
    const take = (row: SheetRow): void => {
      count++
      columns = Math.max(columns, ...row.cells.keys().map((column) => column + 1))
      if (rows.length < most) rows.push(row)
    }
    const isWorkbook = contentType === TYPES.xlsx
    if (!isWorkbook && sheet > 1) return { ok: false, why: 'no_sheet' }
    if (isWorkbook) eachRowOfWorkbook(bytes, sheet, take)
    else eachRowOfText(bytes, take)
    const cut = (text: string): string => (text.length <= letters ? text : `${text.slice(0, letters).toWellFormed()}…`)
    return {
      ok: true, count, columns, sheets: isWorkbook ? openWorkbook(bytes).sheets.filter(({ hidden }) => !hidden).map(({ name }) => cut(name)) : [],
      rows: rows.map(({ number, cells }) => ({ number, cells: Array.from({ length: Math.min(columns, mostColumns) }, (_, column) => { const shown = shownOf(cells.get(column)); return shown === null ? null : cut(shown) }) })),
    }
  } catch (error) {
    if (error instanceof NoSuchSheet) return { ok: false, why: 'no_sheet' }
    if (error instanceof TooManyTexts) return { ok: false, why: 'too_much' }
    if (error instanceof FileLocked) return { ok: false, why: 'password' }
    if (isOldOfficeType(type) && Bun.which(OFFICE_COMMAND, { PATH: process.env.PATH ?? '' }) === null) return { ok: false, why: 'old_office' }
    return { ok: false, why: 'damaged' }
  }
}
