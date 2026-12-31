/**
 * All tables of one file, for questions in plain language (DAT-6): each sheet with its columns, what is in them, and its rows in one form. Nobody has said
 * before what the file holds, so this finds it out. It runs only in the process of `child.ts`.
 */
import { WHY_UNREADABLE } from '@nexgile/agent-spec/documents'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { type FoundColumn, type FoundTable, linkUp, noteWords, problemWords, readJsonTable, type TableRead, tableIn, tablesOfJson, writeTable } from '@nexgile/agent-spec/own-tables'
import { decodeText } from '@nexgile/file-readers/encoding'
import { isOldOfficeType, OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import { FileLocked } from '@nexgile/file-readers/locked'
import { readableFile } from '@nexgile/file-readers/read-file'
import { eachRowOfText, eachRowOfWorkbook, type SheetRow, TooManyTexts } from '@nexgile/file-readers/table-rows'
import { openWorkbook } from '@nexgile/file-readers/xlsx-workbook'
import { namedSheets } from './table.ts'

export interface TablesOrder {
  /** By whose clock a day with a time is meant. */
  timeZone: string
  /** Somebody made up its text for a try: a line such as "## Prices" begins a sheet there. */
  isMadeUp?: true
  /** Its name, for JSON (KNW-6): so it says itself that it is some, and a column can be called by it. */
  json?: string
}
export interface FoundSheet {
  /** Null: the file is a text, which has one table and no name for it. Of JSON it is the place of the list, `orders.lines`. */
  sheet: string | null
  /** Each row belongs to one of another sheet, by its place: `column` has the value here that `of` has there. */
  within?: { sheet: number; column: string; of: string }
  columns: FoundColumn[]
  /** The columns, by their names, in which no value stands twice and none is missing. */
  unique: string[]
  count: number
  /** Sentences about how the file was read. */
  notes: string[]
  /** Its rows as a table of a package has them (`readTable`). */
  csv: string
}
export type SheetRead = ({ ok: true } & FoundSheet) | { ok: false; sheet: string | null; why: string }
/** `more`: how many further sheets there are, which nobody has read. */
export type TablesOfFile = { ok: true; sheets: SheetRead[]; more: number } | { ok: false; why: string }

/** So many sheets of one file are tables. */
export const MOST_SHEETS = 30

export async function readTables(file: Uint8Array, type: string, { timeZone, isMadeUp, json }: TablesOrder): Promise<TablesOfFile> {
  try {
    if (json !== undefined) return ofJson(file, json, timeZone)
    if (isMadeUp) {
      const all = namedSheets(new TextDecoder().decode(file))
      return { ok: true, sheets: all.slice(0, MOST_SHEETS).flatMap(({ name, text }) => ofText(name, new TextEncoder().encode(text), type, timeZone)), more: Math.max(0, all.length - MOST_SHEETS) }
    }
    const { bytes, contentType } = await readableFile(file, type)
    if (type === TYPES.text && /^\s*[[{]/.test(new TextDecoder().decode(bytes.subarray(0, 100)))) {
      // a text that is JSON and is not called so, and else it is a letter
      const found = ofJson(bytes, '', timeZone)
      if (found.ok && found.sheets.some(({ ok }) => ok)) return found
    }
    if (contentType !== TYPES.xlsx) return { ok: true, sheets: ofText(null, bytes, type, timeZone), more: 0 }
    const all = openWorkbook(bytes).sheets.filter(({ hidden }) => !hidden)
    const sheets = all.slice(0, MOST_SHEETS).map(({ name }, index) => found(name, null, timeZone, (take) => eachRowOfWorkbook(bytes, index + 1, take)))
    return { ok: true, sheets, more: all.length - sheets.length }
  } catch (error) {
    if (error instanceof TooManyTexts) return { ok: false, why: WHY_UNREADABLE.too_much }
    if (error instanceof FileLocked) return { ok: false, why: WHY_UNREADABLE.password }
    if (isOldOfficeType(type) && Bun.which(OFFICE_COMMAND, { PATH: process.env.PATH ?? '' }) === null) return { ok: false, why: WHY_UNREADABLE.old_office }
    return { ok: false, why: WHY_UNREADABLE.damaged }
  }
}

function ofText(sheet: string | null, bytes: Uint8Array, type: string, zone: string): SheetRead[] {
  // the sign between the cells is known only behind the last row, and says how numbers are written
  const rows: SheetRow[] = []
  const separator = eachRowOfText(bytes, (row) => rows.push(row))
  // a letter, and no table
  if (type === TYPES.text && separator === null) return []
  return [found(sheet, separator, zone, (take) => { for (const row of rows) take(row) })]
}

/** Each list of the file, with the rows to which its own belong. */
function ofJson(bytes: Uint8Array, name: string, zone: string): TablesOfFile {
  const file = tablesOfJson(decodeText(bytes).text, name)
  if (!file.ok) return { ok: false, why: problemWords(file.problem) }
  const read = new Map<number, FoundTable>()
  const sheets = file.tables.slice(0, MOST_SHEETS).map((table, index): SheetRead => {
    const own = readJsonTable(table, { zone, whenOdd: 'text' })
    if (own.ok) read.set(index, own.table)
    const above = table.within && read.get(table.within.table)
    const link = own.ok && above ? linkUp(table, own.table, above) : null
    return said(table.path, own, link && { sheet: table.within!.table + 1, ...link })
  })
  return { ok: true, sheets, more: file.tables.length - sheets.length }
}

const found = (sheet: string | null, separator: string | null, zone: string, each: (take: (row: SheetRow) => void) => void): SheetRead =>
  // nobody is asked here how a column is meant, so one with odd values holds texts
  said(sheet, tableIn(each, { zone, separator, whenOdd: 'text' }))

function said(sheet: string | null, read: TableRead, within: FoundSheet['within'] | null = null): SheetRead {
  if (!read.ok) return { ok: false, sheet, why: problemWords(read.problem) }
  const { columns, rows, notes } = read.table
  const unique = columns.filter(({ hasGaps }, at) => !hasGaps && new Set(rows.map((row) => row[at])).size === rows.length).map(({ name }) => name)
  return { ok: true, sheet, ...(within && { within }), columns, unique, count: rows.length, notes: notes.map(noteWords), csv: writeTable(columns.map(({ name }) => name), rows, Number.POSITIVE_INFINITY)[0]! }
}
