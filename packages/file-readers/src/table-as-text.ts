/**
 * The file that a person fills in or exports for a program that names its own columns (results of a run, measurements, the
 * differences of a parallel run): always as the text of a CSV file, whatever Excel made of it. Pure: bytes in, text out.
 *
 * - A CSV file comes in the characters its program writes. Excel's plain "CSV" is Windows-1252 in the West and Mac Roman on a
 *   Mac, its "Unicode text" is UTF-16 (`encoding.ts`).
 * - Of a workbook it is the first shown sheet that has the `columns` in a heading, with notes above it left out. A cell is what
 *   was meant, not what is shown: a number has all its digits and the decimal mark the reader expects, a day is `2026-11-30`, a
 *   month `2026-11`, a time `22:00`. Every row stays on its line, so that a fault names the row that Excel counts.
 */
import { plainNumber } from '@nexgile/sheet-cells'
import { decodeText } from './encoding.ts'
import { asPowerOfTen, hasLostDigits } from './long-numbers.ts'
import { checkMarkup, checkSize, isMarkup, MOST_PLACES, oldOfficeFault, TableFileFault } from './table-file.ts'
import { rowsOfWorkbook, TooManyTexts, type SheetCell, type SheetRow } from './table-rows.ts'
import { openWorkbook } from './xlsx-workbook.ts'

export interface TableAsText {
  /** The headings that make a sheet the right one, in small letters; any one of these lists. */
  columns: ReadonlyArray<readonly string[]>
  /** With what the reader takes decimals to be written. */
  decimal?: 'point' | 'comma'
  /** Columns whose numbers are names, such as a version: as they are shown, 1.10 and not 1.1. In small letters. */
  asShown?: readonly string[]
  /** A long number whose last digits are gone (`long-numbers.ts`) is written as a power of ten, so that the reader sees it. */
  marksRounded?: boolean
  /** Rows that are read of a sheet, its heading not counted: one more than the reader takes, so that it says so itself. */
  rows: number
  /** The markup of a sheet, unpacked, and of the workbook's strings. */
  partBytes: number
}

/** Rows above the heading: a title, a day, a note. */
const ROWS_ABOVE = 50
/** No heading that a reader looks for is as long. */
const LONGEST_TITLE = 1_000

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b

const quoted = (cell: string) => (/["\t\r\n]|^\s|\s$/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)

function textOf(cell: SheetCell, decimal: 'point' | 'comma', { marksRounded = false, isShown = false }: { marksRounded?: boolean; isShown?: boolean } = {}): string {
  switch (cell.kind) {
    case 'text':
      return cell.text
    case 'boolean':
      return String(cell.is)
    case 'error':
      return cell.name
    case 'not_calculated':
      return '#NOT CALCULATED'
    case 'number': {
      if (cell.time !== undefined || isShown) return cell.shown
      if (marksRounded && hasLostDigits(cell.exact)) return asPowerOfTen(cell.exact)
      // a key such as 00471, and a share such as 5 %, are what the format makes of the number
      if (/^0\d+$/.test(cell.shown)) return cell.shown
      if (/%$/.test(cell.shown)) return `${withMark(plainNumber(Number(cell.exact) * 100), decimal)}%`
      return withMark(cell.exact, decimal)
    }
  }
}
const withMark = (number: string, decimal: 'point' | 'comma') => (decimal === 'comma' ? number.replace('.', ',') : number)

/** Characters of the text: many cells can show the same long one. */
const MOST_TEXT = 100_000_000

/** Nothing more is needed of the sheet. */
class Enough extends Error {}

function workbookText(bytes: Uint8Array, { columns, decimal = 'point', asShown = [], marksRounded = false, rows, partBytes }: TableAsText): string {
  checkMarkup(bytes, partBytes)
  const { sheets, stringsPath } = openWorkbook(bytes)
  if (sheets.length === 0) throw new TableFileFault('unreadable')
  const shown = sheets.filter(({ hidden }) => !hidden)
  checkSize(bytes, { sheets: shown, stringsPath }, partBytes)
  const each = rowsOfWorkbook(bytes)
  const rowsOf = (sheet: number, onRow: (row: SheetRow) => void) => {
    try {
      each(sheet, onRow)
    } catch (err) {
      if (!(err instanceof Enough)) throw err
    }
  }
  let filled: number | null = null
  let found: { sheet: number; heading: number; width: number } | null = null
  const shownColumns = new Set<number>()
  for (let sheet = 1; sheet <= shown.length && !found; sheet++) {
    let seen = 0
    rowsOf(sheet, ({ number, cells }) => {
      filled ??= sheet
      const titles = new Map([...cells].map(([column, cell]) => [textOf(cell, 'point').slice(0, LONGEST_TITLE).trim().toLowerCase(), column]))
      if (columns.some((all) => all.every((title) => titles.has(title)))) {
        found = { sheet, heading: number, width: Math.max(...cells.keys()) + 1 }
        for (const title of asShown) if (titles.has(title)) shownColumns.add(titles.get(title)!)
      }
      if (found || ++seen === ROWS_ABOVE) throw new Enough()
    })
  }
  if (filled === null) throw new TableFileFault('empty')
  // no sheet has them: the reader names the column that is missing
  const { sheet, heading, width } = found ?? { sheet: filled, heading: 1, width: 0 }
  const lines: string[] = []
  let [taken, places, characters] = [0, 0, 0]
  rowsOf(sheet, ({ number, cells }) => {
    if (number < heading) return
    if (taken++ > rows + 1) throw new Enough()
    while (lines.length < number - 1) lines.push('')
    const length = Math.max(width, ...[...cells.keys()].map((column) => column + 1))
    const row = Array.from({ length }, (_, column) => {
      const cell = cells.get(column)
      return cell ? quoted(textOf(cell, decimal, { marksRounded, isShown: shownColumns.has(column) })) : ''
    })
    for (const text of row) characters += text.length
    if ((places += length) > MOST_PLACES || characters > MOST_TEXT) throw new TableFileFault('too_large')
    lines.push(row.join('\t'))
  })
  return `sep=\t\n${lines.join('\n')}\n`
}

/** Throws `TableFileFault` for a file that is no table: an old or a locked workbook, a picture, a web page. */
export function tableAsText(bytes: Uint8Array, wanted: TableAsText): string {
  const old = oldOfficeFault(bytes)
  if (old) throw new TableFileFault(old)
  let text: string
  try {
    text = isZip(bytes) ? workbookText(bytes, wanted) : decodeText(bytes).text.replace(/^\ufeff/, '')
  } catch (err) {
    if (err instanceof TableFileFault) throw err
    throw new TableFileFault(err instanceof TooManyTexts ? 'too_large' : 'unreadable')
  }
  if (isMarkup(text)) throw new TableFileFault('unreadable')
  return text.normalize('NFC')
}
