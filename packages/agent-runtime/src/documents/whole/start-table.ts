/**
 * The sheets of a file for a person who wants a run for each of its lines (#2215; docs/agents/start-lists.md): the headings, and under them each line with the
 * number that the program counts in which the person opens the file. Which field of a workflow a column fills, nobody knows here. It runs only in the process
 * of `child.ts`.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { lettersOf } from '@nexgile/agent-spec/data-step'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import { isOldOfficeType, OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import { FileLocked } from '@nexgile/file-readers/locked'
import { readableFile } from '@nexgile/file-readers/read-file'
import { eachRowOfText, rowsOfWorkbook, type SheetCell, type SheetRow, TooManyTexts } from '@nexgile/file-readers/table-rows'
import { openWorkbook } from '@nexgile/file-readers/xlsx-workbook'

/** `is`: of a number or a day of a spreadsheet, which the file has beside what it shows: `1234.5` beside `1.234,50 €`, and `2026-12-31` beside `31.12.`. */
export type StartCell = string | { shown: string; is: string }
export interface StartLine {
  line: number
  /** One for each column. */
  cells: StartCell[]
  /** Nobody sees it in the program with which the file was made, because of a filter for example. */
  isHidden?: true
  /** Of a text: something stands behind the last heading. Most often a sign between cells is within one of them without quotes, and then every cell behind it is in the wrong column. */
  isTooLong?: true
}
export interface StartSheet {
  /** Null: the file is a text, which has one table and no name for it. */
  name: string | null
  columns: string[]
  lines: StartLine[]
  /** So many further lines are there, which nobody has read. */
  more: number
}
export interface StartTableOrder {
  /** So many lines of one sheet. */
  most: number
  /** False: it has no headings, and its first line is one like the others. */
  hasHead: boolean
}
export type StartTableRead = { ok: true; sheets: StartSheet[] } | { ok: false; why: 'damaged' | 'too_much' | 'password' | 'old_office' | 'no_table' }

const MOST_SHEETS = 20
export const MOST_COLUMNS = 200
/** Of all cells together. What is read goes to the browser, and comes back from it. */
const MOST_CHARS = 2_000_000
/** Above a table stand a title, a date and an address, and no more. */
const ROWS_ABOVE = 100
const LONGEST_NAME = 200

export async function readStartTable(file: FileBytes, type: string, order: StartTableOrder): Promise<StartTableRead> {
  try {
    const { bytes, contentType } = await readableFile(file, type)
    const left = { chars: MOST_CHARS }
    const sheets: StartSheet[] = []
    if (contentType === TYPES.xlsx) {
      const names = openWorkbook(bytes).sheets.filter(({ hidden }) => !hidden).slice(0, MOST_SHEETS)
      const each = rowsOfWorkbook(bytes)
      for (const [at, { name }] of names.entries()) sheets.push(...tableOf(name, order, left, (take) => each(at + 1, take)))
    } else sheets.push(...tableOf(null, order, left, (take) => void eachRowOfText(bytes, take)))
    return sheets.length === 0 ? { ok: false, why: 'no_table' } : { ok: true, sheets }
  } catch (error) {
    if (error instanceof TooMuch || error instanceof TooManyTexts) return { ok: false, why: 'too_much' }
    if (error instanceof FileLocked) return { ok: false, why: 'password' }
    if (isOldOfficeType(type) && Bun.which(OFFICE_COMMAND, { PATH: process.env.PATH ?? '' }) === null) return { ok: false, why: 'old_office' }
    return { ok: false, why: 'damaged' }
  }
}

class TooMuch extends Error {}

/** None when nothing stands under its headings. */
function tableOf(name: string | null, { most, hasHead }: StartTableOrder, left: { chars: number }, each: (take: (row: SheetRow) => void) => void): StartSheet[] {
  /** Until the headings are found: a report begins with its title. */
  const above: SheetRow[] = []
  let head: SheetRow | null = null
  const rows: SheetRow[] = []
  let more = 0
  const keep = (row: SheetRow): void => {
    if (rows.length === most) more++
    else {
      for (const cell of row.cells.values()) left.chars -= textOf(cell).length
      if (left.chars < 0) throw new TooMuch()
      rows.push(row)
    }
  }
  each((row) => {
    if (row.cells.size === 0) return
    if (!hasHead || head !== null) return keep(row)
    if (row.cells.size > 1) head = row
    else if (above.push(row) > ROWS_ABOVE) {
      // no row has two cells: a table with one column, and its heading is the first one
      head = above.shift()!
      for (const one of above.splice(0)) keep(one)
    }
  })
  if (hasHead && head === null && above.length > 0) {
    head = above.shift()!
    for (const one of above) keep(one)
  }
  if (rows.length === 0) return []
  const used = new Set(rows.flatMap(({ cells }) => [...cells.keys()]))
  for (const column of (head as SheetRow | null)?.cells.keys() ?? []) used.add(column)
  const places = [...used].sort((a, b) => a - b)
  if (places.length > MOST_COLUMNS) throw new TooMuch()
  const headed = (head as SheetRow | null)?.width ?? null
  return [{
    name, more,
    columns: namesOf(places.map((column) => nameOfHead((head as SheetRow | null)?.cells.get(column)) || lettersOf(column))),
    lines: rows.map(({ number, cells, isHidden, width }) => ({
      line: number, cells: places.map((column) => cellOf(cells.get(column))), ...(isHidden && { isHidden }), ...(headed !== null && (width ?? 0) > headed && { isTooLong: true as const }),
    })),
  }]
}

const nameOfHead = (cell: SheetCell | undefined): string => (cell ? startOf(textOf(cell).toWellFormed().replace(/\s+/g, ' ').trim(), LONGEST_NAME) : '')
/** Each has a name of its own: the second `Name` is `Name (2)`. */
function namesOf(names: readonly string[]): string[] {
  const seen = new Set<string>()
  return names.map((name) => {
    let own = name
    for (let n = 2; seen.has(own.toLowerCase()); n++) own = `${name} (${n})`
    seen.add(own.toLowerCase())
    return own
  })
}

function textOf(cell: SheetCell): string {
  switch (cell.kind) {
    case 'text': return cell.text
    case 'number': return cell.shown
    case 'boolean': return cell.is ? 'TRUE' : 'FALSE'
    case 'error': return cell.name
    // as a cell that shows its formula and not what comes of it
    case 'not_calculated': return '=…'
  }
}

function cellOf(cell: SheetCell | undefined): StartCell {
  if (cell === undefined) return ''
  const shown = textOf(cell).toWellFormed()
  if (cell.kind !== 'number') return shown
  // Excel has days that nobody has, such as the 29th of February 1900, and a time alone is on no day
  if (cell.day === null) return cell.time === undefined ? shown : { shown, is: cell.time }
  const is = cell.day === undefined ? cell.exact : cell.time === undefined || cell.time === '00:00:00' ? cell.day : `${cell.day}T${cell.time}`
  // `1.234` is two numbers, and a whole one is the same for everybody
  return is === shown && /^-?\d+$/.test(is) ? shown : { shown, is }
}
