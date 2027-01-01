/**
 * The rows of a table in a file as data (FIL-3): an Excel workbook of today or of before, a sheet of another office program, or a table that is
 * written as text. It runs only in the process of `child.ts`. What the columns are says the step that takes them.
 */
import { type FileRow, noSheet, rowsOfFile, type RowsRead } from '@nexgile/agent-spec/data-step'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import { isOldOfficeType, OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import { FileLocked } from '@nexgile/file-readers/locked'
import { readableFile } from '@nexgile/file-readers/read-file'
import { eachRowOfText, eachRowOfWorkbook, NoSuchSheet, TooManyTexts } from '@nexgile/file-readers/table-rows'
import { notRead, type RowsOrder } from './table.ts'

export async function readRows(file: FileBytes, type: string, { table, timeZone, only }: RowsOrder): Promise<RowsRead> {
  try {
    const { bytes, contentType } = await readableFile(file, type)
    const sheet = table.sheet ?? 1
    if (contentType === TYPES.xlsx) return rowsOfFile(table, timeZone, (take: (row: FileRow) => void) => eachRowOfWorkbook(bytes, sheet, take), only)
    // a text has one table, and no name for it
    if (typeof sheet === 'number' && sheet > 1) return noSheet(sheet, 1)
    return rowsOfFile(table, timeZone, (take: (row: FileRow) => void) => eachRowOfText(bytes, take), only)
  } catch (error) {
    if (error instanceof NoSuchSheet) return noSheet(table.sheet ?? 1, error.sheets)
    if (error instanceof TooManyTexts) return notRead('too_much')
    if (error instanceof FileLocked) return notRead('password')
    if (isOldOfficeType(type) && Bun.which(OFFICE_COMMAND, { PATH: process.env.PATH ?? '' }) === null) return notRead('old_office')
    return notRead('damaged')
  }
}
