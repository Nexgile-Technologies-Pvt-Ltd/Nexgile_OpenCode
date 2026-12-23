/**
 * DBR-2: the file that a person exported from a database, as columns and rows: a CSV file, or one sheet of an Excel
 * workbook with the values as Excel shows them. The first row that holds something is the heading; empty rows and
 * columns are left out. Pure: bytes in, cells out.
 */
import { CONFIG_TABLE_LIMITS, type ConfigTableRefusal } from '@nexgile/platform-client'
import { columnLetters } from '@nexgile/shared/personal-data'
import { ApiError } from '../../http/errors.ts'
import { csvRows } from '../../knowledge/convert/csv.ts'
import { decodeText } from '../../knowledge/convert/encoding.ts'
import { partSize } from '../../knowledge/convert/office-package.ts'
import { readWorkbook } from '../../knowledge/convert/xlsx-sheets.ts'
import { oneLine, openWorkbook } from '../../knowledge/convert/xlsx-workbook.ts'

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
}

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b
const isOldOffice = (bytes: Uint8Array) => bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
const isBlank = (cells: readonly string[]) => cells.every((cell) => cell === '')
export const foldName = (name: string): string => name.normalize('NFC').toLowerCase()

type RawRow = { number: number; cells: string[] }

function csvFile(bytes: Uint8Array): RawRow[] {
  let text: string
  try {
    text = decodeText(bytes).text.replace(/^\ufeff/, '')
  } catch {
    throw new ConfigTableRefused('unreadable')
  }
  if (text.includes('\u0000')) throw new ConfigTableRefused('unreadable')
  if (text.trim() === '') throw new ConfigTableRefused('empty')
  const all = csvRows(text)
  if (!all) throw new ConfigTableRefused('one_column')
  const rows: RawRow[] = []
  let number = 0
  for (const fields of all) {
    number++
    // no more than the refusal needs
    if (rows.length <= L.rows + 1 || fields.some((f) => f.trim() !== '')) rows.push({ number, cells: rows.length <= L.rows + 1 ? fields.map(oneLine) : [''] })
  }
  return rows
}

function excelFile(bytes: Uint8Array, wanted: string | undefined): { sheets: string[]; sheet: string; rows: RawRow[] } {
  let book: ReturnType<typeof readWorkbook>
  try {
    const parts = openWorkbook(bytes)
    for (const path of [...parts.sheets.map((s) => s.path), ...(parts.stringsPath ? [parts.stringsPath] : [])]) {
      if ((partSize(bytes, path) ?? 0) > PART_BYTES) throw new ConfigTableRefused('too_large')
    }
    book = readWorkbook(bytes, (L.rows + 2) * L.columns)
  } catch (err) {
    if (err instanceof ConfigTableRefused) throw err
    throw new ConfigTableRefused('unreadable')
  }
  const filled = book.sheets.filter((s) => s.rows.length > 0 || s.stopped)
  if (filled.length === 0) throw new ConfigTableRefused('empty')
  const sheets = filled.map((s) => s.name).slice(0, L.sheets)
  const sheet = wanted === undefined ? filled[0]! : filled.find((s) => s.name === wanted)
  if (!sheet) throw new ConfigTableRefused('no_sheet')
  if (sheet.stopped) throw new ConfigTableRefused('too_large')
  const rows = sheet.rows.map((row): RawRow => {
    const cells: string[] = []
    for (const cell of row.cells) {
      while (cells.length < cell.column) cells.push('')
      cells[cell.column] = cell.text
    }
    return { number: row.number, cells }
  })
  return { sheets, sheet: sheet.name, rows }
}

/** Reads the file; throws `ConfigTableRefused` for one that is no table of settings. */
export function readTableFile(bytes: Uint8Array, sheet?: string): ReadTable {
  if (bytes.length > L.fileBytes) throw new ConfigTableRefused('too_large')
  if (isOldOffice(bytes)) throw new ConfigTableRefused('old_excel')
  const file = isZip(bytes) ? excelFile(bytes, sheet) : { sheets: [], sheet: null, rows: csvFile(bytes) }
  const [heading, ...rows] = file.rows.map((row) => ({ number: row.number, cells: row.cells.map((c) => c.trim()) })).filter((row) => !isBlank(row.cells))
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
  return {
    sheets: file.sheets,
    sheet: file.sheet,
    columns,
    rows: rows.map((row) => ({
      number: row.number,
      cells: at.map((column, i) => {
        const cell = row.cells[column] ?? ''
        if (cell.length > L.cellChars) throw new ConfigTableRefused('cell_too_long', { row: row.number, column: columns[i]!, max: L.cellChars })
        return cell
      }),
    })),
  }
}
