/**
 * A file that a person exported from another program, as rows of cells: a CSV file, or the sheets of an Excel workbook
 * with the values as Excel shows them (DBR-2's configuration tables, DBR-7's test cases). What the rows mean, and how
 * many there may be, is for the caller. Pure: bytes in, cells out.
 */
import { columnLetters } from '@nexgile/shared/personal-data'
import { csvRows } from './csv.ts'
import { decodeText } from './encoding.ts'
import { partSize } from './office-package.ts'
import { readWorkbook } from './xlsx-sheets.ts'
import { allLines, oneLine, openWorkbook, type Area } from './xlsx-workbook.ts'

/** `one_column`: no separator splits the text into columns. `old_excel`: a workbook of Excel 2003 or older. */
export type TableFileFaultKind = 'unreadable' | 'empty' | 'one_column' | 'old_excel' | 'too_large'
export class TableFileFault extends Error {
  constructor(readonly fault: TableFileFaultKind) {
    super(fault)
  }
}

export interface RawRow {
  /** As the file counts it; 1 is the first. */
  number: number
  /** From the first column on; the last ones can be missing. */
  cells: string[]
}
export interface RawSheet {
  /** Null for a CSV file. */
  name: string | null
  hidden: boolean
  /** Only those that hold something. */
  rows: RawRow[]
  /** Areas whose cells were made one: only the first of them has the value. */
  merged: Area[]
  /** It holds more than was read. */
  isStopped: boolean
}

export interface TableFileLimits {
  cells: number
  /** Rows of a CSV file that hold something. */
  csvRows: number
  /** The markup of one sheet, or of the workbook's strings, unpacked. */
  partBytes: number
}

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b
const isOldOffice = (bytes: Uint8Array) => bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0

function csvSheet(bytes: Uint8Array, limits: TableFileLimits, words: (text: string) => string): RawSheet {
  let text: string
  try {
    text = decodeText(bytes).text.replace(/^\ufeff/, '')
  } catch {
    throw new TableFileFault('unreadable')
  }
  if (text.includes('\u0000')) throw new TableFileFault('unreadable')
  if (text.trim() === '') throw new TableFileFault('empty')
  const all = csvRows(text)
  if (!all) throw new TableFileFault('one_column')
  const sheet: RawSheet = { name: null, hidden: false, rows: [], merged: [], isStopped: false }
  let number = 0
  for (const fields of all) {
    number++
    if (fields.every((f) => f.trim() === '')) continue
    if (sheet.rows.length === limits.csvRows) {
      sheet.isStopped = true
      break
    }
    sheet.rows.push({ number, cells: fields.map(words) })
  }
  return sheet
}

function excelSheets(bytes: Uint8Array, limits: TableFileLimits, lines: boolean): RawSheet[] {
  let book: ReturnType<typeof readWorkbook>
  try {
    const parts = openWorkbook(bytes)
    for (const path of [...parts.sheets.map((s) => s.path), ...(parts.stringsPath ? [parts.stringsPath] : [])]) {
      if ((partSize(bytes, path) ?? 0) > limits.partBytes) throw new TableFileFault('too_large')
    }
    book = readWorkbook(bytes, limits.cells, { lines })
  } catch (err) {
    if (err instanceof TableFileFault) throw err
    throw new TableFileFault('unreadable')
  }
  const filled = book.sheets.filter((s) => s.rows.length > 0 || s.stopped)
  if (filled.length === 0) throw new TableFileFault('empty')
  return filled.map((sheet) => ({
    name: sheet.name,
    hidden: sheet.hidden,
    merged: sheet.merged,
    isStopped: sheet.stopped !== null,
    rows: sheet.rows.map((row): RawRow => {
      const cells: string[] = []
      for (const cell of row.cells) {
        while (cells.length < cell.column) cells.push('')
        cells[cell.column] = cell.text
      }
      return { number: row.number, cells }
    }),
  }))
}

/** The sheets that hold something, hidden ones last; one without a name for a CSV file. `lines`: a cell keeps its line breaks. */
export function readTableSheets(bytes: Uint8Array, limits: TableFileLimits, { lines = false }: { lines?: boolean } = {}): RawSheet[] {
  if (isOldOffice(bytes)) throw new TableFileFault('old_excel')
  return isZip(bytes) ? excelSheets(bytes, limits, lines) : [csvSheet(bytes, limits, lines ? allLines : oneLine)]
}

/** Headings are one when only their case and their spaces differ. */
export const foldTitle = (name: string): string => name.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()

/** Gives each cell of an area over several rows the value of its first. */
function fillMerged(sheet: RawSheet, cells: number): void {
  const at = new Map(sheet.rows.map((row, i) => [row.number, i]))
  // areas of a sheet never overlap; a file that says so must not cost more than its cells
  let left = cells
  for (const { fromRow, toRow, fromColumn } of sheet.merged) {
    const first = at.get(fromRow)
    const value = first === undefined ? '' : (sheet.rows[first]!.cells[fromColumn] ?? '')
    if (value === '') continue
    for (let i = first! + 1; i < sheet.rows.length && sheet.rows[i]!.number <= toRow && left > 0; i++, left--) {
      const { cells: own } = sheet.rows[i]!
      while (own.length <= fromColumn) own.push('')
      own[fromColumn] = value
    }
  }
}

/**
 * A sheet as a table: its columns by their headings, each with a name of its own, and the rows under them, with a cell for
 * every column. The heading is the first row with more than one filled cell, because a report can begin with its title. A
 * value that was written once for several rows, in a cell made of them all, counts for each of them. Null without a heading.
 */
export function sheetTable(sheet: RawSheet, limits: { columnChars: number; cells: number }): { columns: string[]; rows: RawRow[] } | null {
  fillMerged(sheet, limits.cells)
  const start = sheet.rows.findIndex((row) => row.cells.filter((cell) => cell.trim() !== '').length > 1)
  if (start < 0) return null
  const heading = sheet.rows[start]!.cells
  const rows = sheet.rows.slice(start + 1)
  let width = heading.length
  for (const row of rows) width = Math.max(width, row.cells.length)
  const at: number[] = []
  const columns: string[] = []
  const seen = new Set<string>()
  for (let column = 0; column < width; column++) {
    const title = (heading[column] ?? '').toWellFormed().replace(/\s+/g, ' ').trim()
    // a column without a heading is known by its letters, as a spreadsheet names it; one without anything is none
    if (title === '' && rows.every((row) => (row.cells[column] ?? '') === '')) continue
    const name = Array.from(title || columnLetters(column)).slice(0, limits.columnChars - 6).join('')
    // ALM writes a test's description and its steps' under one name
    let own = name
    for (let n = 2; seen.has(foldTitle(own)); n++) own = `${name} (${n})`
    seen.add(foldTitle(own))
    at.push(column)
    columns.push(own)
  }
  return { columns, rows: rows.map((row) => ({ number: row.number, cells: at.map((column) => (row.cells[column] ?? '').toWellFormed()) })) }
}
