/**
 * DBR-2: the file that a person exported from a database, as columns and rows: a CSV file, or one sheet of an Excel
 * workbook with the values as Excel shows them. The first row that holds something is the heading; empty rows and
 * columns are left out. Pure: bytes in, cells out.
 */
import { CONFIG_TABLE_LIMITS, type ConfigTableRefusal } from '@nexgile/platform-client'
import { columnLetters } from '@nexgile/shared/personal-data'
import { ApiError } from '../../http/errors.ts'
import { isPowerOfTen } from '@nexgile/file-readers/long-numbers'
import { readTableSheets, TableFileFault, type RawRow, type RawSheet } from '@nexgile/file-readers/table-file'

const L = CONFIG_TABLE_LIMITS
/** The markup of a sheet, unpacked, and of the workbook's strings: 5,000 rows of 100 columns are a fraction of it. */
const PART_BYTES = 64 * 1024 * 1024

/** What names the place of a refusal: a row as the file counts it, a column by its name. */
export interface RefusedAt {
  row?: number
  column?: string
  columns?: string[]
  rows?: number[]
  count?: number
  max?: number
  takenOn?: string
  environments?: string[]
}
/** 422 `config_table_refused`: why a file cannot become a table, for a person and for a program. Never a value of the file. */
export class ConfigTableRefused extends ApiError {
  constructor(
    readonly reason: ConfigTableRefusal,
    readonly at: RefusedAt = {},
  ) {
    super('config_table_refused', undefined, { details: { reason, ...at } })
  }
}

export interface ReadTable {
  /** The sheets that hold something; empty for a CSV file. */
  sheets: string[]
  sheet: string | null
  columns: string[]
  /** Each with a cell for every column, and its number in the file. */
  rows: Array<{ number: number; cells: string[] }>
  /** The columns with long numbers whose last digits a spreadsheet has dropped. */
  rounded?: string[]
}

const isBlank = (cells: readonly string[]) => cells.every((cell) => cell === '')
export const foldName = (name: string): string => name.normalize('NFC').toLowerCase()

/** The headings of a sheet that could be a table: more than one, with a row below them. */
function headingsOf(sheet: RawSheet): string[] {
  const [heading, below] = sheet.rows.filter((row) => !isBlank(row.cells.map((cell) => cell.trim())))
  const names = below ? heading!.cells.map((cell) => cell.trim()).filter((name) => name !== '') : []
  return names.length > 1 ? names : []
}

function rowsOf(bytes: Uint8Array, wanted: string | undefined, fits: (headings: string[]) => boolean): { sheets: string[]; sheet: string | null; rows: RawRow[] } {
  let found: RawSheet[]
  try {
    // the heading, and one row more than are allowed
    found = readTableSheets(bytes, { cells: (L.rows + 2) * L.columns, csvRows: L.rows + 2, partBytes: PART_BYTES })
  } catch (err) {
    throw err instanceof TableFileFault ? new ConfigTableRefused(err.fault) : err
  }
  // a CSV file; one that goes on has a row too many
  if (found[0]!.name === null) return { sheets: [], sheet: null, rows: found[0]!.rows }
  // a workbook often begins with a cover or with notes
  const sheet = wanted === undefined ? (found.find((s) => fits(headingsOf(s))) ?? found[0]!) : found.find((s) => s.name === wanted)
  if (!sheet) throw new ConfigTableRefused('no_sheet')
  if (sheet.isStopped) throw new ConfigTableRefused('too_large')
  return { sheets: found.map((s) => s.name!).slice(0, L.sheets), sheet: sheet.name, rows: sheet.rows }
}

/**
 * Reads the file; throws `ConfigTableRefused` for one that is no table of settings. Of a workbook the `sheet`, or without one
 * the first whose headings are those of what is looked for (`fits`).
 */
export function readTableFile(bytes: Uint8Array, sheet?: string, cellChars: number = L.cellChars, fits: (headings: string[]) => boolean = (headings) => headings.length > 1): ReadTable {
  if (bytes.length > L.fileBytes) throw new ConfigTableRefused('too_large')
  const file = rowsOf(bytes, sheet, fits)
  const [heading, ...rows] = file.rows.map((row) => ({ ...row, cells: row.cells.map((c) => c.trim()) })).filter((row) => !isBlank(row.cells))
  if (!heading) throw new ConfigTableRefused('empty')
  if (rows.length === 0) throw new ConfigTableRefused('no_rows')
  if (rows.length > L.rows) throw new ConfigTableRefused('too_many_rows', { count: rows.length, max: L.rows })

  const width = Math.max(heading.cells.length, ...rows.map((row) => row.cells.length))
  const at: number[] = []
  const columns: string[] = []
  const seen = new Set<string>()
  for (let column = 0; column < width; column++) {
    const title = heading.cells[column] ?? ''
    // a column without a heading is known by its letters, as a spreadsheet names it; one without anything is none
    if (title === '' && rows.every((row) => (row.cells[column] ?? '') === '')) continue
    const name = Array.from(title || columnLetters(column)).slice(0, L.columnChars).join('')
    if (seen.has(foldName(name))) throw new ConfigTableRefused('column_twice', { column: name })
    seen.add(foldName(name))
    at.push(column)
    columns.push(name)
  }
  if (columns.length > L.columns) throw new ConfigTableRefused('too_many_columns', { count: columns.length, max: L.columns })
  if (columns.length < 2) throw new ConfigTableRefused('one_column')
  const rounded = columns.filter((_, i) => rows.some((row) => row.rounded?.includes(at[i]!) || isPowerOfTen(row.cells[at[i]!] ?? '')))
  return {
    sheets: file.sheets,
    sheet: file.sheet,
    columns,
    ...(rounded.length > 0 && { rounded }),
    rows: rows.map((row) => ({
      number: row.number,
      cells: at.map((column, i) => {
        const cell = row.cells[column] ?? ''
        if (cell.length > cellChars) throw new ConfigTableRefused('cell_too_long', { row: row.number, column: columns[i]!, max: cellChars })
        return cell
      }),
    })),
  }
}
