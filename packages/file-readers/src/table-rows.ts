/**
 * The rows of one sheet, cell by cell with their kinds, for a program that takes a table as data (FIL-3): an Excel workbook, or a table that is
 * written as text (CSV). A sheet is unpacked and read piece by piece, and each row is handed on and forgotten. Nothing here is cut short:
 * whoever takes the rows says when there are too many.
 *
 * What a cell shows and what it holds are two things: `00471` in a part number is the number 471 with a format, and `5%` is 0.05.
 */
import { columnIndex, dayAndTimeOf, plainNumber, shownNumber, storedCells, xmlAttribute, type StoredCell } from '@nexgile/sheet-cells'
import type { FileBytes } from './bytes.ts'
import { csvTable } from './csv.ts'
import { linesIn, openText } from './text-pieces.ts'
import { eachElement, rowNumber } from './xlsx-sheets.ts'
import { allLines, areaOf, isOn, openWorkbook, type WorkbookParts, withOwnResult } from './xlsx-workbook.ts'

export type SheetCell =
  | { kind: 'text'; text: string }
  /** `day` and `time` are those of a cell that shows a day or a time. Null: Excel has no such day. */
  | { kind: 'number'; shown: string; exact: string; day?: string | null; time?: string }
  | { kind: 'boolean'; is: boolean }
  | { kind: 'error'; name: string }
  | { kind: 'not_calculated' }

export interface SheetRow {
  /** As the program counts it that a person opens the file with. */
  number: number
  /** Only the cells that hold something, by their column: 0 is A. */
  cells: Map<number, SheetCell>
  /** Of a text: how many cells the row has. */
  width?: number
  /** Of a workbook: the cells over several columns that somebody has made one. Only the first of them has the value. */
  across?: Array<{ column: number; until: number }>
  /** Of a workbook: nobody sees it in the program, because of a filter for example. */
  isHidden?: true
}

/** The file has no such sheet. `sheets`: how many it shows. */
export class NoSuchSheet extends Error {
  constructor(readonly sheets: number) {
    super('no such sheet')
  }
}

/** The texts of a workbook that are kept while it is read, in characters. More of them do not fit into the memory that a reader has. */
const MOST_STRINGS = 150_000_000
export class TooManyTexts extends Error {}

/** The rows of a sheet: the one with this name, or the one at this place among those that are shown. The rows without anything are left out. */
export const eachRowOfWorkbook = (bytes: FileBytes, sheet: string | number, onRow: (row: SheetRow) => void): void => rowsOfWorkbook(bytes)(sheet, onRow)

/** For more than one sheet of a workbook, or one sheet twice: the workbook is opened once, and its texts are read once. */
export function rowsOfWorkbook(bytes: FileBytes): (sheet: string | number, onRow: (row: SheetRow) => void) => void {
  const workbook = openWorkbook(bytes)
  let strings: SharedText[] | null = null
  return (sheet, onRow) => rowsOfSheet(bytes, workbook, () => (strings ??= stringsOf(bytes, workbook)), sheet, onRow)
}

function rowsOfSheet(bytes: FileBytes, workbook: WorkbookParts, textsOf: () => SharedText[], sheet: string | number, onRow: (row: SheetRow) => void): void {
  const shown = workbook.sheets.filter(({ hidden }) => !hidden)
  const found = typeof sheet === 'number' ? shown[sheet - 1] : (workbook.sheets.find(({ name }) => name === sheet) ?? workbook.sheets.find(({ name }) => name.trim().toLowerCase() === sheet.trim().toLowerCase()))
  if (!found) throw new NoSuchSheet(shown.length)
  const strings = textsOf()
  const { downwards: merged, across } = joinedIn(bytes, found.path)
  /** The value of an area that goes on in the rows below, by its column. */
  const lasting = new Map<number, { until: number; cell: SheetCell }>()
  let number = 0
  const goOn = (cells: Map<number, SheetCell>) => {
    for (const [column, { until, cell }] of lasting) {
      if (until < number) lasting.delete(column)
      else if (!cells.has(column)) cells.set(column, cell)
    }
  }
  const isThere = eachElement(bytes, found.path, ['row'], (_, xml) => {
    const tag = xml.slice(0, xml.indexOf('>') + 1)
    number = rowNumber(tag, number)
    const cells = new Map<number, SheetCell>()
    let column = -1
    for (const stored of storedCells(xml)) {
      column = stored.ref ? columnIndex(stored.ref.replace(/[^A-Za-z]/g, '')) : column + 1
      const cell = column < 0 ? null : cellOf(withOwnResult(stored, workbook), workbook, strings)
      if (cell) cells.set(column, cell)
    }
    if (lasting.size > 0) goOn(cells)
    for (const { column, until } of merged.get(number) ?? []) if (cells.has(column)) lasting.set(column, { until, cell: cells.get(column)! })
    const joined = across.get(number)
    if (cells.size > 0) onRow({ number, cells, ...(joined && { across: joined }), ...(/\shidden="(?:1|true)"/.test(tag) && { isHidden: true }) })
  })
  if (!isThere) throw new Error('a sheet is missing')
}

/** The rows of a table that is written as text. A text without a sign between cells is a table with one column. Answers with that sign. */
export function eachRowOfText(bytes: FileBytes, onRow: (row: SheetRow) => void): string | null {
  const { separator, each } = openTextTable(bytes)
  each(onRow)
  return separator
}

/** The same for whoever has to know the sign first. Null: there is none. */
export function openTextTable(bytes: FileBytes): { separator: string | null; each: (onRow: (row: SheetRow) => void) => void } {
  const opened = openText(bytes)
  const text = { [Symbol.iterator]: () => plainPieces(opened.pieces()) }
  const table = csvTable(text)
  return { separator: table?.separator ?? null, each: (onRow) => rowsOfText(table?.rows ?? cellsOf(linesIn(text)), onRow) }
}

function* plainPieces(pieces: Iterable<string>): Generator<string> {
  let isFirst = true
  for (const piece of pieces) {
    if (piece.includes('\u0000')) throw new Error('the file is no text')
    yield isFirst ? piece.replace(/^\ufeff/, '') : piece
    isFirst = false
  }
}

/**
 * Whoever writes a table for a spreadsheet puts a `'` before a cell that the spreadsheet would calculate, or make a number or a day of: `'+49 30 1234`,
 * `'-12.50`, `'004711`, `'3-4`, `'MAR-1`. It does not belong to the value. In `'t Hof`, `'90s` and `'-5 °C' is cold` it does.
 */
const PROTECTED = /^'(?![^']*'(?:$|[\s.,;:!?)]))(?=[\t\r\n]|\s*[=+\-@＝＋－＠]|[(.$€£¥]?\s?\d[\d.,:/'’ \-]*\)?\s?(?:[%$€£¥]|CHF|EUR|USD)?$|\d+e\d+$|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[- ]?\d{1,4}$)/i

function rowsOfText(rows: Iterable<string[]>, onRow: (row: SheetRow) => void): void {
  // the line with which Excel names the sign between the cells is no row, and Excel does not count it either
  let number = 0
  for (const fields of rows) {
    number += 1
    // a program writes a sign for every cell of its table, also behind the last one that holds something
    const width = fields.findLastIndex((field) => field.trim() !== '') + 1
    if (width > 0) onRow({ number, cells: new Map(fields.flatMap((field, column): Array<[number, SheetCell]> => (field.trim() === '' ? [] : [[column, { kind: 'text', text: field.replace(PROTECTED, '') }]]))), width })
  }
}

function* cellsOf(lines: Iterable<string>): Generator<string[]> {
  for (const line of lines) yield [line.length > 1 && line.startsWith('"') && line.endsWith('"') ? line.slice(1, -1).replaceAll('""', '"') : line]
}

/** One with fonts of its own can look different in each cell. */
type SharedText = string | ((style?: number) => string)

function stringsOf(bytes: FileBytes, { stringsPath: path, looks }: WorkbookParts): SharedText[] {
  const strings: SharedText[] = []
  let left = MOST_STRINGS
  if (path) eachElement(bytes, path, ['si'], (_, xml) => {
    // here and not for each cell: many cells can show the same long one
    const text = looks.ofString(xml, allLines)
    left -= (typeof text === 'string' ? text : text()).length
    if (left < 0) throw new TooManyTexts()
    strings.push(text)
  })
  return strings
}

type Joined = Map<number, Array<{ column: number; until: number }>>

/** The areas whose cells were made one, by their first row. Over several rows, such a value counts for each of them (`until` is the last row). */
function joinedIn(bytes: FileBytes, path: string): { downwards: Joined; across: Joined } {
  const [downwards, across]: [Joined, Joined] = [new Map(), new Map()]
  const add = (to: Joined, row: number, one: { column: number; until: number }) => {
    const there = to.get(row)
    if (there) there.push(one)
    else to.set(row, [one])
  }
  eachElement(bytes, path, ['mergeCell'], (_, xml) => {
    const area = areaOf(xmlAttribute(xml, 'ref') ?? '')
    if (area && area.toRow > area.fromRow) add(downwards, area.fromRow, { column: area.fromColumn, until: area.toRow })
    if (area && area.toColumn > area.fromColumn) add(across, area.fromRow, { column: area.fromColumn, until: area.toColumn })
  })
  return { downwards, across }
}

/** Null: nothing stands in it. */
function cellOf({ type, style, value, rich, formula }: StoredCell, { formats, since1904, looks }: WorkbookParts, strings: readonly SharedText[]): SheetCell | null {
  const written = (text: string | undefined): SheetCell | null => (text ? { kind: 'text', text: rich ? looks.asSeen(rich, style, allLines) : looks.signed(allLines(text), style) } : null)
  if (type === 's') {
    const given = value === undefined ? '' : (strings[Number(value)] ?? '')
    const text = typeof given === 'string' ? given : given(style)
    return text === '' ? null : { kind: 'text', text }
  }
  if (value === undefined || value === '') return formula && type !== 'str' ? { kind: 'not_calculated' } : null
  if (type === 'b') return { kind: 'boolean', is: isOn(value) }
  if (type === 'e') return { kind: 'error', name: /^#[A-Z0-9_/!?]{1,20}$/.test(value) ? value : '#ERROR' }
  if (type === 'd') {
    const [, day, time = '00:00:00'] = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}:\d{2}))?/.exec(value) ?? []
    return day === undefined ? written(value) : { kind: 'number', shown: time === '00:00:00' ? day : `${day} ${time}`, exact: value, day, time }
  }
  const number = Number(value)
  if (type !== 'n' || !Number.isFinite(number)) return written(value)
  const { text, isDate } = shownNumber(number, formats[style], since1904)
  const exact = plainNumber(number)
  const clock = isDate && dayAndTimeOf(number, since1904)
  // a time alone, or a length of time, is on no day, although days counted from 1904 begin with 0
  if (clock && /^\d+:/.test(text)) clock.day = null
  // a format can hide a number, and it is there all the same
  return { kind: 'number', shown: text.endsWith(' (hidden)') ? exact : /\d/.test(text) ? text : looks.signed(text, style), exact, ...clock }
}
