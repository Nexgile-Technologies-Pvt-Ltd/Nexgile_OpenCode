/** A file with notes about agents as rows of texts (BLD-3): a CSV file, or the first sheet of an Excel workbook that has rows. Pure: it runs in a process of its own (`../reading`). */
import { STUDIO_VALUES_LIMITS as V } from '@nexgile/platform-client/schemas/studio-registry-values'
import { readTableSheets, sheetTable, TableFileFault, type RawRow, type TableFileFaultKind } from '@nexgile/file-readers/table-file'

/** Markup of one sheet, unpacked. */
const PART_BYTES = 64 * 1024 * 1024
/** Characters of a heading. A longer one is no name of a note, and the person sees its beginning. */
const HEADING_CHARS = 200

export type ReadValuesTable = { ok: true; columns: string[]; rows: RawRow[] } | { ok: false; why: TableFileFaultKind | 'no_rows' | 'too_many_rows' | 'too_many_columns' }

export function readValuesTable(bytes: Uint8Array): ReadValuesTable {
  try {
    const sheets = readTableSheets(bytes, { cells: V.fileRows * 20, csvRows: V.fileRows + 2, partBytes: PART_BYTES }, { lines: true })
    const tables = sheets.filter(({ hidden }) => !hidden).flatMap((sheet) => {
      const table = sheetTable(sheet, { columnChars: HEADING_CHARS, cells: V.fileRows * 20 })
      return table ? [{ sheet, ...table }] : []
    })
    const table = tables.find(({ rows }) => rows.length > 0)
    if (!table) return { ok: false, why: tables.length > 0 ? 'no_rows' : 'one_column' }
    if (table.columns.length > V.fileColumns) return { ok: false, why: 'too_many_columns' }
    if (table.sheet.isStopped || table.rows.length > V.fileRows) return { ok: false, why: 'too_many_rows' }
    return { ok: true, columns: table.columns, rows: table.rows }
  } catch (error) {
    if (error instanceof TableFileFault) return { ok: false, why: error.fault }
    throw error
  }
}
