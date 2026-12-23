/**
 * DBR-7: the file of another tool as one table: its columns by their headings, and the rows of the sheet that was chosen, or of
 * every sheet. Cells keep their line breaks (`sheetTable`). Pure: bytes in, cells out.
 */
import { TEST_IMPORT_LIMITS, type TestImportColumn, type TestImportFault } from '@nexgile/platform-client'
import { foldTitle, readTableSheets, sheetTable, TableFileFault, type RawSheet } from '../../knowledge/convert/table-file.ts'

const L = TEST_IMPORT_LIMITS
/** The markup of a sheet, unpacked, and of the workbook's strings. */
const PART_BYTES = 128 * 1024 * 1024

export class TestImportRefused extends Error {
  constructor(
    readonly fault: TestImportFault,
    readonly at: { column?: string; columns?: readonly TestImportColumn[]; sheet?: string; count?: number; max?: number } = {},
  ) {
    super(fault)
  }
}

export interface ImportRow {
  sheet: string | null
  /** As the file counts it. */
  number: number
  cells: string[]
}
export interface ImportTable {
  sheets: Array<{ name: string; rows: number; isRead: boolean }>
  columns: string[]
  /** Each with a cell for every column, '' where the sheet does not have it. */
  rows: ImportRow[]
}

/**
 * Reads the file: the sheet that is named, or else the first one whose columns are those of test cases (`fits`). `all` adds
 * every other sheet that has at least half of its columns: notes and totals beside the cases have others.
 */
export function readImportFile(bytes: Uint8Array, wanted: { sheet?: string | undefined; all?: boolean; fits?: (columns: readonly string[]) => boolean } = {}): ImportTable {
  if (bytes.length > L.fileBytes) throw new TestImportRefused('too_large')
  let found: RawSheet[]
  try {
    found = readTableSheets(bytes, { cells: L.cells, csvRows: L.rows + 2, partBytes: PART_BYTES }, { lines: true })
  } catch (err) {
    throw err instanceof TableFileFault ? new TestImportRefused(err.fault) : err
  }
  if (found.length > L.sheets) found = found.slice(0, L.sheets)
  const tables = new Map(found.map((sheet) => [sheet, sheetTable(sheet, { columnChars: L.columnChars, cells: L.cells })]))
  for (const table of tables.values()) if (table && table.columns.length > L.columns) throw new TestImportRefused('too_many_columns', { count: table.columns.length, max: L.columns })
  const withRows = found.filter((sheet) => (tables.get(sheet)?.rows.length ?? 0) > 0)
  if (withRows.length === 0) throw new TestImportRefused(found.some((sheet) => tables.get(sheet)) ? 'no_rows' : found[0]!.name === null ? 'one_column' : 'empty')

  const columnsOf = (sheet: RawSheet) => tables.get(sheet)!.columns
  const base = wanted.sheet === undefined ? (withRows.find((sheet) => !sheet.hidden && wanted.fits?.(columnsOf(sheet))) ?? withRows[0]!) : withRows.find((sheet) => sheet.name === wanted.sheet)
  if (!base) throw new TestImportRefused('sheet_unknown', { sheet: wanted.sheet! })
  const own = new Set(columnsOf(base).map(foldTitle))
  const isAlike = (sheet: RawSheet) => !sheet.hidden && columnsOf(sheet).filter((name) => own.has(foldTitle(name))).length * 2 >= own.size
  const read = wanted.all ? withRows.filter((sheet) => sheet === base || isAlike(sheet)) : [base]
  if (read.some((sheet) => sheet.isStopped)) throw base.name === null ? new TestImportRefused('too_many_rows', { max: L.rows }) : new TestImportRefused('too_large')

  const columns: string[] = []
  const place = new Map<string, number>()
  for (const sheet of read) {
    for (const name of columnsOf(sheet)) {
      if (place.has(foldTitle(name))) continue
      place.set(foldTitle(name), columns.length)
      columns.push(name)
    }
  }
  if (columns.length > L.columns) throw new TestImportRefused('too_many_columns', { count: columns.length, max: L.columns })
  const rows = read.flatMap((sheet) => {
    const table = tables.get(sheet)!
    if (read.length === 1) return table.rows.map((row) => ({ ...row, sheet: sheet.name }))
    const to = table.columns.map((name) => place.get(foldTitle(name))!)
    return table.rows.map((row) => {
      const cells = columns.map(() => '')
      row.cells.forEach((cell, i) => (cells[to[i]!] = cell))
      return { number: row.number, sheet: sheet.name, cells }
    })
  })
  if (rows.length > L.rows) throw new TestImportRefused('too_many_rows', { count: rows.length, max: L.rows })
  return {
    sheets: withRows.flatMap((sheet) => (sheet.name === null ? [] : [{ name: sheet.name, rows: tables.get(sheet)!.rows.length, isRead: read.includes(sheet) }])),
    columns,
    rows,
  }
}
