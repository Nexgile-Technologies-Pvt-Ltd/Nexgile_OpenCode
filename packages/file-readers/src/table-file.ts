/**
 * A file that a person exported from another program, as rows of cells: a CSV file, or the sheets of an Excel workbook
 * with the values as Excel shows them (DBR-2's configuration tables, DBR-7's test cases). What the rows mean, and how
 * many there may be, is for the caller. Pure: bytes in, cells out.
 */
import { columnLetter } from '@nexgile/sheet-cells'
import { type FileBytes } from './bytes.ts'
import { csvRows } from './csv.ts'
import { decodeText } from './encoding.ts'
import { hasLostDigits } from './long-numbers.ts'
import { partSizes, xmlSize } from './office-package.ts'
import { readWorkbook } from './xlsx-sheets.ts'
import { allLines, oneLine, opensWith, openWorkbook, type Area, type WorkbookParts } from './xlsx-workbook.ts'

/** `one_column`: no separator splits the text into columns. `old_excel`: a workbook of Excel 2003 or older. `locked`: it has a password. */
export type TableFileFaultKind = 'unreadable' | 'empty' | 'one_column' | 'old_excel' | 'locked' | 'too_large'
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
  /** Of a workbook: the columns in which it has a long number whose last digits are gone (`long-numbers.ts`). */
  rounded?: number[]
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
  /** The markup of one sheet, or of the workbook's strings, unpacked. All of it together may be twice as much. */
  partBytes: number
}

/**
 * Places of a table that are kept, the empty ones between and beside its values too: a hundred thousand rows with two hundred
 * columns. A file of 200 KB can have a value in the last column of a million rows, and nothing else.
 */
export const MOST_PLACES = 20_000_000
/** Sheets of a workbook. */
const MOST_SHEETS = 5_000

/** Refuses a workbook whose sheets and texts unpack to too much; one part can stand for many sheets. */
export function checkSize(bytes: FileBytes, { sheets, stringsPath }: { sheets: ReadonlyArray<{ path: string }>; stringsPath: string | null }, partBytes: number): void {
  if (sheets.length > MOST_SHEETS) throw new TableFileFault('too_large')
  const sizes = partSizes(bytes)
  let total = 0
  for (const path of [...sheets.map((s) => s.path), ...(stringsPath ? [stringsPath] : [])]) {
    const size = sizes.get(path.toLowerCase()) ?? 0
    total += size
    if (size > partBytes || total > 2 * partBytes) throw new TableFileFault('too_large')
  }
}

/** The same for what is unpacked to know the sheets: their names, the formats, notes and tables. */
export function checkMarkup(bytes: FileBytes, partBytes: number): void {
  if (xmlSize(bytes, opensWith) > partBytes) throw new TableFileFault('too_large')
}

/** A workbook that is small enough to be read; throws `TableFileFault` for one that is not. */
export function openWorkbookWithin(bytes: FileBytes, partBytes: number): WorkbookParts {
  checkMarkup(bytes, partBytes)
  const parts = openWorkbook(bytes)
  // a Word file is a package of the same form
  if (parts.sheets.length === 0) throw new TableFileFault('unreadable')
  checkSize(bytes, parts, partBytes)
  return parts
}

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b
const isOldOffice = (bytes: Uint8Array) => bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
/** A web page or other markup, which old programs write into a file that they call `.xls`. */
export const isMarkup = (text: string) => /^\s*<(?:!doctype|html|head|body|table|meta|\?xml)\b/i.test(text)

/** Whether an OLE file names a stream so: its directory has the names in UTF-16, and nothing else of the file is opened for it. */
function namesStream(bytes: Uint8Array, name: string): boolean {
  const wanted = Uint8Array.from([...name, '\0'].flatMap((c) => [c.charCodeAt(0), 0]))
  for (let at = bytes.indexOf(wanted[0]!); at >= 0; at = bytes.indexOf(wanted[0]!, at + 1)) if (wanted.every((b, i) => bytes[at + i] === b)) return true
  return false
}

/** Why a file of the form that Excel 2003 wrote is not read: a password puts a workbook of today into one, too. Null for another file. */
export const oldOfficeFault = (bytes: Uint8Array): 'old_excel' | 'locked' | null => (!isOldOffice(bytes) ? null : namesStream(bytes, 'EncryptedPackage') ? 'locked' : 'old_excel')

function csvSheet(bytes: Uint8Array, limits: TableFileLimits, words: (text: string) => string): RawSheet {
  let text: string
  try {
    text = decodeText(bytes).text.replace(/^\ufeff/, '')
  } catch {
    throw new TableFileFault('unreadable')
  }
  if (text.includes('\u0000') || isMarkup(text)) throw new TableFileFault('unreadable')
  if (text.trim() === '') throw new TableFileFault('empty')
  const all = csvRows(text)
  if (!all) throw new TableFileFault('one_column')
  const sheet: RawSheet = { name: null, hidden: false, rows: [], merged: [], isStopped: false }
  let [number, width] = [0, 0]
  for (const fields of all) {
    number++
    if (fields.every((f) => f.trim() === '')) continue
    if (sheet.rows.length === limits.csvRows) {
      sheet.isStopped = true
      break
    }
    width = Math.max(width, fields.length)
    if (width * (sheet.rows.length + 1) > MOST_PLACES) throw new TableFileFault('too_large')
    sheet.rows.push({ number, cells: fields.map(words) })
  }
  return sheet
}

function excelSheets(bytes: Uint8Array, limits: TableFileLimits, lines: boolean): RawSheet[] {
  let book: ReturnType<typeof readWorkbook>
  try {
    openWorkbookWithin(bytes, limits.partBytes)
    book = readWorkbook(bytes, limits.cells, { lines })
  } catch (err) {
    if (err instanceof TableFileFault) throw err
    throw new TableFileFault('unreadable')
  }
  const filled = book.sheets.filter((s) => s.rows.length > 0 || s.stopped)
  if (filled.length === 0) throw new TableFileFault('empty')
  let places = 0
  for (const { rows } of filled) {
    let width = 0
    for (const { cells } of rows) width = Math.max(width, (cells.at(-1)?.column ?? -1) + 1)
    places += width * rows.length
  }
  if (places > MOST_PLACES) throw new TableFileFault('too_large')
  return filled.map((sheet) => ({
    name: sheet.name,
    hidden: sheet.hidden,
    merged: sheet.merged,
    isStopped: sheet.stopped !== null,
    rows: sheet.rows.map((row): RawRow => {
      const cells: string[] = []
      const rounded: number[] = []
      for (const cell of row.cells) {
        while (cells.length < cell.column) cells.push('')
        cells[cell.column] = cell.text
        if (cell.kind === 'number' && hasLostDigits(cell.text)) rounded.push(cell.column)
      }
      return { number: row.number, cells, ...(rounded.length > 0 && { rounded }) }
    }),
  }))
}

/** The sheets that hold something, hidden ones last; one without a name for a CSV file. `lines`: a cell keeps its line breaks. */
export function readTableSheets(bytes: Uint8Array, limits: TableFileLimits, { lines = false }: { lines?: boolean } = {}): RawSheet[] {
  const old = oldOfficeFault(bytes)
  if (old) throw new TableFileFault(old)
  return isZip(bytes) ? excelSheets(bytes, limits, lines) : [csvSheet(bytes, limits, lines ? allLines : oneLine)]
}

/** Headings are one when only their case and their spaces differ. */
export const foldTitle = (name: string): string => name.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()

/** Gives each cell of an area over several rows the value of its first. */
export function fillMerged(sheet: RawSheet, cells: number): void {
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
  /** The number that a name with others like it gets next. */
  const nexts = new Map<string, number>()
  for (let column = 0; column < width; column++) {
    const title = (heading[column] ?? '').toWellFormed().replace(/\s+/g, ' ').trim()
    // a column without a heading is known by its letters, as a spreadsheet names it; one without anything is none
    if (title === '' && rows.every((row) => (row.cells[column] ?? '') === '')) continue
    const name = Array.from(title || columnLetter(column)).slice(0, limits.columnChars - 6).join('')
    // ALM writes a test's description and its steps' under one name
    let own = name
    if (seen.has(foldTitle(own))) {
      let n = nexts.get(foldTitle(name)) ?? 2
      while (seen.has(foldTitle((own = `${name} (${n})`)))) n++
      nexts.set(foldTitle(name), n + 1)
    }
    seen.add(foldTitle(own))
    at.push(column)
    columns.push(own)
  }
  return { columns, rows: rows.map((row) => ({ number: row.number, cells: at.map((column) => (row.cells[column] ?? '').toWellFormed()) })) }
}
