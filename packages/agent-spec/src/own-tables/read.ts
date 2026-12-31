/**
 * What the rows of a file are as a table: which row has the headings, what each column holds, and each value in one form, whatever the file writes
 * (DAT-6, docs/agents/questions.md, "Tables from files"). The file itself is read elsewhere, cell by cell, so that Studio and the Runtime say the same.
 *
 * A file gives a whole table or none. A line that is broken, and a value that fits none of the others in its column, are named with their line.
 */
import { MOST_FILE_ROWS, ROWS_ABOVE, lettersOf, type FileCell, type FileRow } from '../data-step/rows.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import type { ColumnType } from '../schema/workflows.ts'
import { withoutStrange } from '../signs/index.ts'
import { dayIn, writtenDay, writtenMoment, type DayOrder, type WrittenDay } from './days.ts'
import type { JsonProblem } from './json.ts'
import { fieldNames } from './names.ts'
import { asExcelKeeps, exactWith, isCode, numberIn, type Point, type WrittenNumber } from './numbers.ts'

/** The longest text in one cell. A longer one in a text with commas is mostly a quotation mark that nobody has closed. */
export const LONGEST_TEXT = 4_000

export interface TableReading {
  /** By which clock a day with a time is meant. A file says nothing about it. */
  zone: string
  /** What a person said about a column, by its letter. */
  types?: Readonly<Record<string, ColumnType>>
  /** How a person said that the file writes numbers and days, where it does not say it itself. */
  point?: Point
  order?: DayOrder
  /** The sign between the cells of a text. With semicolons, the comma is mostly the point of a number. */
  separator?: string | null
  /** What stands above each column, where the file says it with each value (JSON). Then every row is one of the table, and a column has no letter there. */
  headings?: readonly string[]
  /** A value that does not fit the others: `refuse` the file, or take its column as `text`. */
  whenOdd: 'refuse' | 'text'
}

/** One value that does not fit, with the line as the program counts it in which a person opens the file. */
export interface OddCell {
  line: number
  /** Null: the file has no letters for its columns. */
  letter: string | null
  heading: string | null
  /** What stands there, at most 40 characters of it. */
  shown: string
  /** What the others in the column are. */
  others: Exclude<ColumnType, 'text'>
}

export interface FoundColumn {
  /** The name of the field. */
  name: string
  /** As it stands in the file. Null: nothing stands above this column. */
  heading: string | null
  letter: string
  type: ColumnType
  /** At least one cell is empty. */
  hasGaps: boolean
  /** What stands beside each of its numbers: `EUR`, `€`, `%`. A percentage is the part of one: `5%` is 0.05. */
  unit: string | null
  /** Different values, the most frequent ones first. Null: there are more of them than anybody lists. */
  values: string[] | null
}

/** What a person should know about how the file was read. Each has the places, and an example where one helps. */
export type TableNote =
  | { code: 'odd'; cells: OddCell[]; count: number }
  | { code: 'guessed_point'; heading: string; written: string; read: string }
  | { code: 'guessed_order'; heading: string; written: string; read: string }
  | { code: 'errors'; count: number; line: number; letter: string; error: string }
  /** Amounts in different currencies, which nobody can add up. */
  | { code: 'mixed_units'; heading: string; units: string[] }
  | { code: 'no_headings' }
  | { code: 'total_left_out'; line: number; text: string }
  | { code: 'words_left_out'; from: number; to: number }
  /** Texts longer than a cell can hold: a letter, a page, a picture in letters. */
  | { code: 'long_left_out'; headings: string[]; most: number }

export interface FoundTable {
  columns: FoundColumn[]
  /** One text for each column, or null. A number has a point and nothing else, a day is `2026-03-14`, a time has its offset, and a flag is `true` or `false`. */
  rows: Array<Array<string | null>>
  /** The line of each row in the file. */
  lines: number[]
  notes: TableNote[]
}

export type TableProblem =
  | { code: 'empty' }
  | { code: 'too_many_rows'; most: number }
  | { code: 'too_many_columns'; most: number }
  /** A line has more cells than there are headings: mostly a value with the separator in it, without quotes. */
  | { code: 'broken_line'; line: number; cells: number; columns: number }
  | { code: 'long_text'; line: number; letter: string; most: number }
  | { code: 'not_calculated'; line: number; letter: string }
  | { code: 'odd'; cells: OddCell[]; count: number }
  | JsonProblem

export type TableRead = { ok: true; table: FoundTable } | { ok: false; problem: TableProblem }

class Refused extends Error {
  readonly problem: TableProblem
  constructor(problem: TableProblem) {
    super(problem.code)
    this.problem = problem
  }
}

/** What programs write where nothing is. In a column of texts these are texts. */
const NOTHING = /^(?:-{1,3}|–|—|n\/?a|n\.a\.|null|nil|none|k\.\s?a\.|\?)$/i
const FLAG = /^(?:true|false|wahr|falsch)$/i
const IS_TRUE = /^(?:true|wahr)$/i
const TOTAL = /^(?:grand\s+)?(?:total|sum|summe|gesamt(?:summe)?|insgesamt|subtotal|zwischensumme)\b\s*:?$/i
/** One value in a hundred can be a slip, and more of them are another kind of column. */
const ODD_PART = 0.01
const LEAST_FOR_ODD = 10
const MOST_ODD_TOLD = 5
const MOST_VALUES = 50
const MOST_SAFE = 15

const spaces = (text: string): string => text.replace(/[\s\u00a0\u202f]+/g, ' ').trim()
const short = (text: string): string => { const all = [...spaces(text)]; return all.length <= 40 ? all.join('') : `${all.slice(0, 39).join('')}…` }

/** What a cell can be. */
type Reading =
  | { is: 'nothing' }
  | { is: 'text' }
  | { is: 'code' }
  | { is: 'flag'; value: boolean }
  | { is: 'number'; written: WrittenNumber }
  | { is: 'exact'; value: string; unit: string | null }
  | { is: 'day'; written: WrittenDay }
  | { is: 'moment'; day: string; time: string | null }

function readingOf(cell: FileCell): Reading {
  switch (cell.kind) {
    case 'boolean': return { is: 'flag', value: cell.is }
    case 'error':
    case 'not_calculated': return { is: 'nothing' }
    case 'number': {
      if (cell.day) return { is: 'moment', day: cell.day, time: cell.time && cell.time !== '00:00:00' ? cell.time : null }
      // a length of time, and a day that no calendar has
      if (cell.day !== undefined || cell.time !== undefined) return { is: 'text' }
      if (isCode(cell.shown)) return { is: 'code' }
      const exact = asExcelKeeps(cell.exact)
      return { is: 'exact', value: exact, unit: numberIn(cell.shown)?.unit ?? null }
    }
    case 'text': {
      const text = spaces(cell.text)
      if (text === '' || NOTHING.test(text)) return { is: 'nothing' }
      if (FLAG.test(text)) return { is: 'flag', value: IS_TRUE.test(text) }
      if (/\d/.test(text) && text.length <= 60) {
        const day = dayIn(text)
        if (day) return { is: 'day', written: day }
        if (isCode(text)) return { is: 'code' }
        const number = numberIn(text)
        // more digits than a program can count with: the number of a card or of an account
        if (number) return number.body.replace(/\D/g, '').length > MOST_SAFE && !/[.,]/.test(number.body) ? { is: 'code' } : { is: 'number', written: number }
      }
      return { is: 'text' }
    }
  }
}

/** What is in one column of a file, as far as its cells say it. */
class Column {
  heading: string | null = null
  numbers = 0
  days = 0
  timed = 0
  flags = 0
  texts = 0
  codes = 0
  gaps = 0
  readonly points = { '.': 0, ',': 0 }
  readonly orders = { day_first: 0, month_first: 0 }
  unsurePoint: string | null = null
  unsureOrder: string | null = null
  readonly units = new Map<string | null, number>()

  readonly index: number
  constructor(index: number) {
    this.index = index
  }

  get filled(): number {
    return this.numbers + this.days + this.flags + this.texts + this.codes
  }

  look(reading: Reading, cell: FileCell): void {
    switch (reading.is) {
      case 'nothing': this.gaps++; return
      case 'text': this.texts++; return
      case 'code': this.codes++; return
      case 'flag': this.flags++; return
      case 'exact':
        this.numbers++
        this.units.set(reading.unit, (this.units.get(reading.unit) ?? 0) + 1)
        return
      case 'number': {
        const { point, unsure, unit } = reading.written
        this.numbers++
        this.units.set(unit, (this.units.get(unit) ?? 0) + 1)
        if (point) this.points[point]++
        if (unsure && cell.kind === 'text') this.unsurePoint ??= spaces(cell.text)
        return
      }
      case 'moment':
        this.days++
        if (reading.time !== null) this.timed++
        return
      case 'day': {
        const { order, time, numbers: [first, second] } = reading.written
        this.days++
        if (time !== null) this.timed++
        // `04/04/2026` is the same day in both
        if (order === null && first !== second && cell.kind === 'text') this.unsureOrder ??= spaces(cell.text)
        if (order !== null && cell.kind === 'text' && /^\d{1,2}[/-]\d{1,2}[/-]/.test(cell.text.trim())) this.orders[order]++
      }
    }
  }

  /** What most of its cells are, and how many are something else. */
  kind(): { type: 'number' | 'date' | 'boolean' | 'text'; odd: number } {
    const { filled } = this
    if (filled === 0 || this.codes > 0) return { type: 'text', odd: 0 }
    const [count, type] = ([[this.numbers, 'number'], [this.days, 'date'], [this.flags, 'boolean']] as const).toSorted((a, b) => b[0] - a[0])[0]!
    const odd = filled - count
    if (odd === 0) return { type, odd }
    return filled >= LEAST_FOR_ODD && odd <= Math.max(1, filled * ODD_PART) ? { type, odd } : { type: 'text', odd: 0 }
  }
}

/** Takes the rows of a file one after the other. `each` hands them on, from the first one. */
export function tableIn(each: (take: (row: FileRow) => void) => void, reading: TableReading): TableRead {
  try {
    const rows: FileRow[] = []
    each((row) => {
      if (row.cells.size === 0) return
      if (rows.length === MOST_FILE_ROWS + ROWS_ABOVE) throw new Refused({ code: 'too_many_rows', most: MOST_FILE_ROWS })
      rows.push(row)
    })
    return { ok: true, table: made(rows, reading) }
  } catch (error) {
    if (error instanceof Refused) return { ok: false, problem: error.problem }
    throw error
  }
}

const filledIn = ({ cells }: FileRow): Array<[number, FileCell]> => [...cells].filter(([, cell]) => cell.kind !== 'text' || cell.text.trim() !== '')

/** An amount or a day. A year is as good as a word above a column. */
const isValue = (cell: FileCell): boolean => {
  const reading = readingOf(cell)
  if (reading.is === 'moment' || reading.is === 'day') return true
  const text = cell.kind === 'text' ? spaces(cell.text) : cell.kind === 'number' ? cell.shown : ''
  return (reading.is === 'number' || reading.is === 'exact') && !/^(?:19|20)\d\d$/.test(text)
}

/** A report begins with its title, so the headings are the first row with more than one cell. A row with an amount or a day in it is none. */
function headingAt(rows: readonly FileRow[]): number | null {
  const widest = rows.slice(0, ROWS_ABOVE).reduce((most, row) => Math.max(most, filledIn(row).length), 0)
  const first = widest === 1 ? 0 : rows.findIndex((row) => filledIn(row).length > 1)
  const at = widest === 1 ? 0 : belowTitle(rows, first)
  return filledIn(rows[at]!).some(([, cell]) => isValue(cell)) ? null : at
}

/** Rows of a title with several cells that can stand above the headings, and rows that are looked at below them. */
const TITLE_ROWS = 10
const COMPARED = 50
/**
 * A title can have several cells too, such as its day at the right or links to other sheets. Then a row below it is at least twice as full, and
 * most of its words stand above amounts or days. A row above that one belongs to it when it groups its columns.
 */
function belowTitle(rows: readonly FileRow[], first: number): number {
  let most = filledIn(rows[first]!).length
  for (let at = first + 1; at < Math.min(first + TITLE_ROWS, rows.length - 1); at++) {
    const cells = filledIn(rows[at]!)
    if (cells.length >= Math.max(3, most * 2) && !cells.some(([, cell]) => isValue(cell))) {
      const below = rows.slice(at + 1, at + 1 + COMPARED)
      const isOverValues = ([index]: (typeof cells)[number]): boolean => {
        const under = below.flatMap(({ cells: own }) => own.get(index) ?? [])
        return under.length > 0 && under.filter(isValue).length * 2 > under.length
      }
      if (cells.filter(isOverValues).length * 2 >= cells.length) return isGroupsOf(rows[at - 1]!, rows[at]!) ? at - 1 : at
    }
    most = Math.max(most, cells.length)
  }
  return first
}
/** It leaves the first column free, and at least one of its cells lies over several others. */
const isGroupsOf = (above: FileRow, headings: FileRow): boolean =>
  (above.across?.length ?? 0) > 0 && Math.min(...filledIn(above).map(([index]) => index)) > Math.min(...filledIn(headings).map(([index]) => index)) && headingUnder(above, headings) !== null

/** `2026` over four columns, and `Q1` to `Q4` below it: such headings are `2026 Q1` to `2026 Q4`. Null: the next row is one of the table. */
function headingUnder(head: FileRow, next: FileRow | undefined): FileRow | null {
  if (!next || !head.across?.length) return null
  const above = (index: number): FileCell | undefined => head.cells.get(index) ?? head.cells.get(head.across!.find(({ column, until }) => column <= index && index <= until)?.column ?? -1)
  const words = (cell: FileCell | undefined): string => (cell?.kind === 'text' ? spaces(cell.text) : cell?.kind === 'number' ? cell.shown : '')
  const cells = filledIn(next)
  const isHeading = cells.length > 1 && cells.every(([, cell]) => cell.kind === 'text' ? !['number', 'day'].includes(readingOf(cell).is) || /^(?:19|20)\d\d$/.test(words(cell)) : /^(?:19|20)\d\d$/.test(words(cell)))
  if (!isHeading) return null
  const all = new Set([...head.cells.keys(), ...cells.map(([index]) => index)])
  return { number: next.number, cells: new Map([...all].toSorted((a, b) => a - b).map((index) => [index, { kind: 'text', text: [...new Set([words(above(index)), words(next.cells.get(index))])].filter((word) => word !== '').join(' ') }])) }
}

const headOf = (headings: readonly string[]): FileRow => ({ number: 0, cells: new Map(headings.map((text, index) => [index, { kind: 'text', text }])) })
/** The headings, and the rows below them. */
function partedAt(all: FileRow[], notes: TableNote[]): { head: FileRow | null; below: FileRow[] } {
  const at = headingAt(all)
  if (at === null) {
    notes.push({ code: 'no_headings' })
    return { head: null, below: all.slice(Math.max(0, all.findIndex((row) => filledIn(row).length > 1))) }
  }
  const under = headingUnder(all[at]!, all[at + 1])
  return { head: under ?? all[at]!, below: all.slice(at + (under ? 2 : 1)) }
}

function made(all: FileRow[], reading: TableReading): FoundTable {
  if (all.length === 0) throw new Refused({ code: 'empty' })
  const notes: TableNote[] = []
  const { head, below } = reading.headings ? { head: headOf(reading.headings), below: all } : partedAt(all, notes)
  const width = widthOf(head, below)
  if (width > PACKAGE_LIMITS.fields) throw new Refused({ code: 'too_many_columns', most: PACKAGE_LIMITS.fields })
  const rows = reading.headings ? below : withoutEnd(below, width, notes)
  if (rows.length === 0) throw new Refused({ code: 'empty' })
  if (rows.length > MOST_FILE_ROWS) throw new Refused({ code: 'too_many_rows', most: MOST_FILE_ROWS })

  const every = Array.from({ length: width }, (_, index) => new Column(index))
  let errors: Extract<TableNote, { code: 'errors' }> | null = null
  for (const row of rows) {
    for (const [index, cell] of row.cells) {
      if (index >= width) {
        if (row.width === undefined || cell.kind === 'text' && cell.text.trim() === '') continue
        throw new Refused({ code: 'broken_line', line: row.number, cells: row.width, columns: width })
      }
      if (cell.kind === 'not_calculated') throw new Refused({ code: 'not_calculated', line: row.number, letter: lettersOf(index) })
      if (cell.kind === 'text' && cell.text.length > LONGEST_TEXT) throw new Refused({ code: 'long_text', line: row.number, letter: lettersOf(index), most: LONGEST_TEXT })
      if (cell.kind === 'error') {
        errors ??= { code: 'errors', count: 0, line: row.number, letter: lettersOf(index), error: cell.name }
        errors.count++
      }
      every[index]!.look(readingOf(cell), cell)
    }
  }
  if (errors) notes.push(errors)
  for (const column of every) {
    const cell = head?.cells.get(column.index)
    const text = cell ? spaces(cell.kind === 'text' ? cell.text : cell.kind === 'number' ? cell.shown : cell.kind === 'boolean' ? (cell.is ? 'TRUE' : 'FALSE') : '') : ''
    column.heading = text === '' ? null : [...text.toWellFormed()].slice(0, PACKAGE_LIMITS.title).join('')
  }
  // nothing above it and nothing in it: a gap between two tables, or a cell that somebody has coloured
  const columns = every.filter((column) => column.heading !== null || column.filled > 0)
  const names = namesOf(columns)
  const way = wayOf(columns, reading)

  const told: Extract<TableNote, { code: 'odd' }>[] = []
  const found = columns.map((column, index): { column: FoundColumn; write: (cell: FileCell | undefined) => string | null } => {
    const letter = lettersOf(column.index)
    const said = reading.types?.[letter]
    const { type: most } = column.kind()
    const type = said ?? (most === 'number' ? 'decimal' : most === 'date' ? (column.timed > 0 ? 'time' : 'date') : most)
    const read = type === 'text' ? null : cellsOf(column, rows, type, way, reading, said !== undefined)
    if (read && read.count > 0) {
      const odd: Extract<TableNote, { code: 'odd' }> = { code: 'odd', cells: read.odd.map((one) => ({ ...one, letter: reading.headings ? null : letter, heading: column.heading, others: read.type })), count: read.count }
      if (reading.whenOdd === 'refuse' || said !== undefined) throw new Refused(odd)
      told.push(odd)
    }
    const isText = read === null || read.count > 0
    const units = [...column.units]
    return {
      column: {
        name: names[index]!, heading: column.heading, letter, type: isText ? 'text' : read.type, hasGaps: false,
        unit: !isText && (read.type === 'decimal' || read.type === 'whole') && units.length === 1 ? units[0]![0] : null, values: null,
      },
      write: isText ? textOf : read.write,
    }
  })
  notes.push(...told, ...way.guesses(found.map(({ column }) => column)))
  for (const [index, { column }] of found.entries()) {
    const units = [...columns[index]!.units.keys()].filter((unit) => unit !== null)
    if (units.length > 1 && column.type !== 'text') notes.push({ code: 'mixed_units', heading: column.heading ?? column.letter, units })
  }

  const texts = rows.map((row) => found.map(({ column, write }, index) => {
    const value = write(row.cells.get(columns[index]!.index))
    if (value === null) column.hasGaps = true
    return value
  }))
  for (const [index, { column }] of found.entries()) column.values = valuesOf(texts, index)
  return { columns: found.map(({ column }) => column), rows: texts, lines: rows.map(({ number }) => number), notes }
}

/** The cells of a line, as far as the headings go. Without a heading above them, a column counts when at least half of the lines have it. */
function widthOf(head: FileRow | null, rows: readonly FileRow[]): number {
  const own = head === null ? 0 : Math.max(-1, ...filledIn(head).map(([index]) => index)) + 1
  const further = new Map<number, number>()
  let isText = false
  for (const row of rows) {
    if (row.width !== undefined) isText = true
    for (const [index] of filledIn(row)) if (index >= own) further.set(index, (further.get(index) ?? 0) + 1)
  }
  // in a workbook a remark can stand beside the table, and it is a column like the others there
  const most = Math.max(-1, ...[...further].flatMap(([index, count]) => (!isText || count * 2 >= rows.length ? [index] : [])))
  return Math.max(own, most + 1)
}

/** So many lines of words stand below a table at the most. More of them are rows whose other cells are empty. */
const MOST_WORDS_BELOW = 20

/** Below a table stand its sum and words about it. Neither is a row of it, and a sum would be counted twice. */
function withoutEnd(rows: FileRow[], width: number, notes: TableNote[]): FileRow[] {
  const isWords = (row: FileRow): boolean => { const cells = filledIn(row); return cells.length === 1 && cells[0]![0] === 0 && cells[0]![1].kind === 'text' }
  let end = rows.length
  while (width >= 3 && end > 0 && isWords(rows[end - 1]!)) end--
  if (end === 0 || rows.length - end > MOST_WORDS_BELOW) end = rows.length
  if (end < rows.length) notes.push({ code: 'words_left_out', from: rows[end]!.number, to: rows.at(-1)!.number })
  const last = rows[end - 1]
  const first = last && filledIn(last)[0]?.[1]
  if (end > 2 && first?.kind === 'text' && TOTAL.test(spaces(first.text)) && filledIn(last!).some(([, cell]) => ['number', 'exact'].includes(readingOf(cell).is))) {
    notes.push({ code: 'total_left_out', line: last!.number, text: short(first.text) })
    end--
  }
  return end === rows.length ? rows : rows.slice(0, end)
}

/** Each heading once: the second `Betrag` is `Betrag (2)`. */
function namesOf(columns: readonly Column[]): string[] {
  const seen = new Map<string, number>()
  for (const column of columns) {
    if (column.heading === null) continue
    const same = column.heading.normalize('NFC').toLowerCase()
    const count = (seen.get(same) ?? 0) + 1
    seen.set(same, count)
    if (count > 1) column.heading = `${column.heading} (${count})`
  }
  const names = fieldNames(columns.map(({ heading }) => heading))
  // without a heading it has the letter that it has in the file, also behind a column that was left out
  const used = new Set(names)
  return names.map((name, index) => {
    if (columns[index]!.heading !== null) return name
    const own = `column_${lettersOf(columns[index]!.index).toLowerCase()}`
    return own === name || used.has(own) ? name : own
  })
}

interface Way {
  pointOf(column: Column): Point
  orderOf(column: Column): DayOrder
  guesses(columns: readonly FoundColumn[]): TableNote[]
}

/** How the file writes numbers and days: a column says it for itself, then the others say it for it, then the person, then the sign between the cells. */
function wayOf(columns: readonly Column[], { point, order, separator }: TableReading): Way {
  const most = <T extends string>(counts: Readonly<Record<T, number>>, [a, b]: readonly [T, T]): T | null => (counts[a] === counts[b] ? null : counts[a] > counts[b] ? a : b)
  const POINTS = ['.', ','] as const
  const ORDERS = ['day_first', 'month_first'] as const
  const sum = <T extends string>(names: readonly [T, T], of: (column: Column) => Readonly<Record<T, number>>): Record<T, number> =>
    Object.fromEntries(names.map((name) => [name, columns.reduce((all, column) => all + of(column)[name], 0)])) as Record<T, number>
  const points = most(sum(POINTS, (column) => column.points), POINTS)
  const orders = most(sum(ORDERS, (column) => column.orders), ORDERS)
  const usualPoint: Point = separator === ';' ? ',' : '.'
  const pointOf = (column: Column): Point => most(column.points, POINTS) ?? point ?? points ?? usualPoint
  const isEuropean = (points ?? point ?? usualPoint) === ','
  const orderOf = (column: Column): DayOrder => most(column.orders, ORDERS) ?? order ?? orders ?? (isEuropean ? 'day_first' : 'month_first')
  return {
    pointOf,
    orderOf,
    guesses: (found) => columns.flatMap((column, index): TableNote[] => {
      const { type, heading, letter } = found[index]!
      const name = heading ?? letter
      if ((type === 'decimal' || type === 'whole') && column.unsurePoint !== null && point === undefined && most(column.points, POINTS) === null) {
        const read = exactWith(numberIn(column.unsurePoint)!, pointOf(column))
        if (read !== null) return [{ code: 'guessed_point', heading: name, written: column.unsurePoint, read }]
      }
      if ((type === 'date' || type === 'time') && column.unsureOrder !== null && order === undefined && most(column.orders, ORDERS) === null) {
        const read = writtenDay(dayIn(column.unsureOrder)!, orderOf(column))
        if (read !== null) return [{ code: 'guessed_order', heading: name, written: column.unsureOrder, read }]
      }
      return []
    }),
  }
}

/** A text as a file of a package can hold it: without the signs that nobody sees, by which two names look the same and are not. */
function plainOf(text: string): string {
  if (/^[ -~\u00a1-\u024f]*$/.test(text)) return text.trim()
  // eslint-disable-next-line no-control-regex
  return withoutStrange(text.toWellFormed().replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]/g, '')).trim()
}
const textOf = (cell: FileCell | undefined): string | null => {
  if (!cell || cell.kind === 'error' || cell.kind === 'not_calculated') return null
  const text = cell.kind === 'text' ? plainOf(cell.text) : cell.kind === 'number' ? cell.shown : cell.is ? 'TRUE' : 'FALSE'
  return text === '' ? null : text
}

/** How each cell of the column is written, and those that are something else. Whole numbers are found out here: only with the point it is known what is one. */
function cellsOf(column: Column, rows: readonly FileRow[], wanted: Exclude<ColumnType, 'text'>, way: Way, { zone }: TableReading, isSaid: boolean): { type: Exclude<ColumnType, 'text'>; write: (cell: FileCell | undefined) => string | null; odd: Array<Pick<OddCell, 'line' | 'shown'>>; count: number } {
  const point = way.pointOf(column)
  const order = way.orderOf(column)
  const isNumber = wanted === 'decimal' || wanted === 'whole'
  /** Undefined: it is something else. */
  const read = (cell: FileCell): string | null | undefined => {
    const reading = readingOf(cell)
    if (reading.is === 'nothing') return null
    if (wanted === 'boolean') return reading.is === 'flag' ? String(reading.value) : undefined
    if (isNumber) {
      const number = reading.is === 'exact' ? reading.value : reading.is === 'number' ? (exactWith(reading.written, reading.written.point ?? point) ?? undefined) : isSaid && reading.is === 'code' && cell.kind === 'text' ? (exactWith(numberIn(cell.text) ?? { body: '', isNegative: false, unit: null, point: null, unsure: null }, point) || undefined) : undefined
      if (number === undefined) return undefined
      const part = cell.kind === 'text' && reading.is === 'number' && reading.written.unit === '%' ? hundredth(number) : number
      return wanted === 'whole' && !/^-?\d+$/.test(part) ? undefined : part
    }
    const day = reading.is === 'moment' ? reading.day : reading.is === 'day' ? writtenDay(reading.written, order) : null
    if (day === null) return undefined
    const { time, offset } = reading.is === 'moment' ? { time: reading.time, offset: null } : (reading as Extract<Reading, { is: 'day' }>).written
    if (wanted === 'date') return day
    return writtenMoment(day, time, offset, zone) ?? undefined
  }
  const odd: Array<Pick<OddCell, 'line' | 'shown'>> = []
  let count = 0
  let isWhole = true
  for (const row of rows) {
    const cell = row.cells.get(column.index)
    if (!cell) continue
    const value = read(cell)
    if (value === undefined) {
      count++
      if (odd.length < MOST_ODD_TOLD) odd.push({ line: row.number, shown: short(textOf(cell) ?? '') })
    } else if (isNumber && isWhole && value !== null && !/^-?\d{1,15}$/.test(value)) isWhole = false
  }
  const hasMoney = [...column.units.keys()].some((unit) => unit !== null)
  const type = wanted === 'decimal' && !isSaid && isWhole && !hasMoney ? 'whole' : wanted
  return { type, write: (cell) => (cell ? (read(cell) ?? null) : null), odd, count }
}

/** `5` percent is `0.05`, as Excel keeps it. */
function hundredth(number: string): string {
  const [, minus = '', whole = '', behind = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(number) ?? []
  const digits = whole.padStart(3, '0')
  const text = `${digits.slice(0, -2)}.${digits.slice(-2)}${behind}`.replace(/^0+(?=\d)/, '')
  return `${minus}${text.replace(/\.?0+$/, '')}`
}

function valuesOf(rows: ReadonlyArray<ReadonlyArray<string | null>>, index: number): string[] | null {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const value = row[index]!
    if (value === null) continue
    const count = counts.get(value)
    if (count === undefined && counts.size === MOST_VALUES) return null
    counts.set(value, (count ?? 0) + 1)
  }
  return [...counts].toSorted((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([value]) => value)
}
