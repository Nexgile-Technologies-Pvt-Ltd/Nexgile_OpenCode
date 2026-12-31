/**
 * The rows of a table in a file as items of a list: which row has the headings, which cell belongs to which field, and what stands in it. The
 * file itself is read elsewhere, cell by cell; this file knows nothing of Excel, so that the Runtime and the form of Studio say the same.
 *
 * Nothing is passed over without a word: a cell that is not of its kind ends the reading, and the message says where it is. It never says
 * what stands there, because a message is kept in the record.
 */
import { MAX_DAY, MIN_DAY, parseDay, parseMoment } from '../expr/dates.ts'
import { fromLanguage } from '../expr/languages.ts'
import { keyOf } from '../expr/list-functions.ts'
import { parseExact } from '../expr/number.ts'
import { sizeOf } from '../expr/size.ts'
import type { Json } from '../expr/values.ts'
import { momentOf, writeMoment } from '../expr/zones.ts'
import { VALUE_LIMIT } from '../schema/limits.ts'
import type { ColumnType, FileTable, TableColumn } from '../schema/workflows.ts'

/** A list that is made of a file has at most so many items. */
export const MOST_FILE_ROWS = 200_000
/** So many filled rows are looked through for the one with the headings. Above a table stand a title, a date and an address, and no more. */
export const ROWS_ABOVE = 100

/** What stands in a cell. An empty cell is none. */
export type FileCell =
  | { kind: 'text'; text: string }
  /** `shown`: as the person sees it. `exact`: with all digits that Excel keeps. `day` and `time`, such as `14:30:00`: of a cell that shows them. */
  | { kind: 'number'; shown: string; exact: string; day?: string | null; time?: string }
  | { kind: 'boolean'; is: boolean }
  /** `#N/A` */
  | { kind: 'error'; name: string }
  /** A formula whose result is not in the file. */
  | { kind: 'not_calculated' }

export interface FileRow {
  /** As the program counts it in which a person opens the file. */
  number: number
  /** By column, 0 is A. */
  cells: ReadonlyMap<number, FileCell>
  /** How many columns the row has, where a row can have more than its headings: in a text with a sign between the cells. */
  width?: number
  /** Cells of a workbook that somebody has made one, over several columns: only the first of them has the value. */
  across?: ReadonlyArray<{ column: number; until: number }>
}

/** The names of the sheets are words of the file, so none of them is told. */
export const noSheet = (sheet: string | number, there: number): RowsRead => ({
  ok: false, code: 'wrong_value',
  message: `The file has no sheet ${typeof sheet === 'number' ? `number ${sheet}` : `"${sheet}"`}.${there > 0 ? ` It shows ${there} ${there === 1 ? 'sheet' : 'sheets'}.` : ''}`,
})

/** Only the rows in which each of these fields has one of these values. */
export type OnlyRows = Readonly<Record<string, readonly Json[]>>

/** What makes a cell and a value the same, as "==" sees it: 5 and "5.00" are one number, and a moment is one in every time zone. */
function sameBy(type: ColumnType, value: Json): string {
  const text = String(value)
  switch (type) {
    case 'text': return keyOf({ kind: 'text', text })
    case 'whole':
    case 'decimal': {
      const number = parseExact(text)
      return number ? keyOf({ kind: 'number', number }) : text
    }
    case 'time': return String(parseMoment(text))
    case 'date':
    case 'boolean': return text
  }
}

/** For whoever has rows already that were read without it. */
export function rowsOnly(rows: readonly Json[], { columns }: Pick<FileTable, 'columns'>, only: OnlyRows): Json[] {
  const wanted = Object.entries(only).map(([field, values]) => ({ field, type: columns[field]?.type ?? 'text', values: new Set(values.map((value) => sameBy(columns[field]?.type ?? 'text', value))) }))
  return rows.filter((row) => wanted.every(({ field, type, values }) => {
    const value = (row as Record<string, Json>)[field]
    return value !== undefined && values.has(sameBy(type, value))
  }))
}

export type RowsRead = { ok: true; rows: Json[] } | { ok: false; code: 'wrong_value' | 'too_large'; message: string }

class Refused extends Error {
  readonly code: 'wrong_value' | 'too_large'
  constructor(message: string, code: 'wrong_value' | 'too_large' = 'wrong_value') {
    super(message)
    this.code = code
  }
}

const spaces = (text: string): string => text.replace(/\s+/g, ' ').trim()
const KIND: Readonly<Record<ColumnType, string>> = { text: 'a text', whole: 'a whole number', decimal: 'a number', date: 'a day', time: 'a day with a time', boolean: 'TRUE or FALSE' }

/** `AB` is 27. */
export const columnOf = (letters: string): number => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1
export function lettersOf(column: number): string {
  const rest = column % 26
  return `${column < 26 ? '' : lettersOf((column - rest) / 26 - 1)}${String.fromCharCode(65 + rest)}`
}

interface Wanted {
  field: string
  /** Null: it is found by its letter. */
  heading: string | null
  column: number
  type: ColumnType
  mayBeEmpty: boolean
  /** Null: every value will do. */
  only: ReadonlySet<string> | null
}

/** Takes the rows of a sheet one after the other, from the first one on. */
export class RowsOfFile {
  private readonly wanted: Wanted[]
  private readonly rows: Json[] = []
  private readonly header: number | undefined
  private readonly language: string | undefined
  /** The number of the row with the headings, as soon as it is found. Null: no column has a heading. */
  private head: number | null | undefined
  private width: number | undefined
  private above = 0
  private left = VALUE_LIMIT
  private readonly isForAll: boolean
  private readonly timeZone: string
  /** Of the row above that has the most headings: those that are not there, and those that are there twice. */
  private nearest: { missing: string[]; twice: string[] } | null = null

  /** `timeZone`: by which clock a day with a time is meant. A file says nothing about it. */
  constructor({ columns, header, language }: FileTable, timeZone: string, only: OnlyRows = {}) {
    this.timeZone = timeZone
    this.wanted = Object.entries(columns).map(([field, { heading, column, type = 'text', optional }]: [string, TableColumn]) => ({
      field, heading: column === undefined ? spaces(heading ?? field) : null, column: column === undefined ? -1 : columnOf(column), type, mayBeEmpty: optional === true,
      only: Object.hasOwn(only, field) ? new Set(only[field]!.map((value) => sameBy(type, value))) : null,
    }))
    this.isForAll = this.wanted.every(({ only: some }) => some === null)
    this.header = header
    this.language = language
    if (header === undefined && this.wanted.every(({ heading }) => heading === null)) this.head = null
  }

  /** Throws when the row is not what the columns say. `end` makes an answer of it. */
  take(row: FileRow): void {
    if (this.head === undefined) return this.lookForHeadings(row)
    if (this.head !== null && row.number <= this.head) return
    if (row.cells.size === 0) return
    if (this.width !== undefined && [...row.cells.keys()].some((column) => column >= this.width!)) throw new Refused(`Row ${row.number} has more cells than there are headings (${this.width}), so nobody knows which cell belongs to which heading. A text that has the sign between the cells in it has to stand in quotes.`)
    const cells = this.wanted.map(({ column }) => {
      const cell = row.cells.get(column)
      return cell?.kind === 'text' && cell.text.trim() === '' ? undefined : cell
    })
    // a line below the table, or a remark beside it: nothing stands in the columns that are wanted
    if (cells.every((cell) => cell === undefined)) return
    if (!this.isForAll && !this.isWanted(cells, row)) return
    const item: Record<string, Json> = {}
    for (const [index, one] of this.wanted.entries()) {
      const cell = cells[index]
      if (cell) item[one.field] = this.valueOf(cell, one, row)
      else if (!one.mayBeEmpty) throw this.isEmpty(one, row)
    }
    if (this.rows.length === MOST_FILE_ROWS) throw new Refused(`This table has more than ${MOST_FILE_ROWS.toLocaleString('en-US')} rows${this.isForAll ? '. Say with "where" which of them are needed, split the file' : ' that fit. Ask for fewer with "where", split the file'}, or let the system behind it be read directly.`, 'too_large')
    this.left -= sizeOf(item, this.left)
    if (this.left < 0) throw new Refused(`The rows would hold more than ${VALUE_LIMIT / 1_000_000} million characters, and no value of a run may be larger. Take only the columns that are needed.`, 'too_large')
    this.rows.push(item)
  }

  /** A cell that has to be looked at says what is wrong with it. One without a value is like no value. */
  private isWanted(cells: ReadonlyArray<FileCell | undefined>, row: FileRow): boolean {
    return this.wanted.every((one, index) => {
      if (one.only === null) return true
      const cell = cells[index]
      if (!cell && !one.mayBeEmpty) throw this.isEmpty(one, row)
      return cell !== undefined && one.only.has(sameBy(one.type, this.valueOf(cell, one, row)))
    })
  }
  private isEmpty(one: Wanted, row: FileRow): Refused {
    return new Refused(`${this.place(one, row)} is empty. Say "optional: true" for this column when it may be.`)
  }

  /** After the last row. */
  end(): RowsRead {
    return this.head === undefined ? refused(this.withoutHeadings()) : { ok: true, rows: this.rows }
  }

  private lookForHeadings(row: FileRow): void {
    if (this.header !== undefined && row.number < this.header) return
    if (this.header !== undefined && row.number > this.header) throw this.withoutHeadings()
    const there = [...row.cells].map(([column, cell]) => ({ column, text: cell.kind === 'text' ? spaces(cell.text) : cell.kind === 'number' ? cell.shown : '' }))
    const missing: string[] = []
    const twice: string[] = []
    const found = new Map<Wanted, number>()
    for (const one of this.wanted) {
      if (one.heading === null) continue
      const same = there.filter(({ text }) => text === one.heading)
      const like = same.length > 0 ? same : there.filter(({ text }) => text.toLowerCase() === one.heading!.toLowerCase())
      if (like.length === 1) found.set(one, like[0]!.column)
      else (like.length === 0 ? missing : twice).push(one.heading)
    }
    if (missing.length + twice.length === 0) {
      for (const [one, column] of found) one.column = column
      this.head = row.number
      this.width = row.width
      return
    }
    const isNearer = this.nearest === null || missing.length < this.nearest.missing.length
    if (isNearer) this.nearest = { missing, twice }
    if (this.header !== undefined || (row.cells.size > 0 && ++this.above === ROWS_ABOVE)) throw this.withoutHeadings()
  }

  private withoutHeadings(): Refused {
    const where = this.header === undefined ? (this.above < ROWS_ABOVE ? 'this table' : `the first ${ROWS_ABOVE} rows of this table`) : `row ${this.header} of this table`
    if (this.nearest === null) return new Refused(this.header === undefined ? 'This table is empty.' : `Row ${this.header} of this table is empty, and the headings should stand there.`)
    const { missing, twice } = this.nearest
    const named = (all: string[]) => all.map((one) => `"${one}"`).join(', ')
    if (missing.length === 0) return new Refused(`${twice.length === 1 ? 'The heading' : 'The headings'} ${named(twice)} ${twice.length === 1 ? 'is' : 'are'} there more than once in ${where}. Say the letter of the column instead: "column: C".`)
    const none = this.wanted.every(({ heading }) => heading === null || missing.includes(heading))
    return new Refused(none ? `No row of ${where} has the headings of the columns. ${missing.length === 1 ? 'It is' : 'They are'} ${named(missing)}.` : `${missing.length === 1 ? 'The heading' : 'The headings'} ${named(missing)} ${missing.length === 1 ? 'is' : 'are'} not in ${where}, where others of them stand.`)
  }

  /** The words of the package, and where the cell is. */
  private place({ field, heading, column }: Wanted, { number }: FileRow): string {
    return `In row ${number} the cell of "${heading ?? field}" (${lettersOf(column)}${number})`
  }

  private valueOf(cell: FileCell, column: Wanted, row: FileRow): Json {
    const wrong = (why: string) => new Refused(`${this.place(column, row)} ${why}`)
    if (cell.kind === 'error') throw wrong(`holds the error ${cell.name}. Repair it in the file.`)
    if (cell.kind === 'not_calculated') throw wrong('holds a formula whose result is not in the file. Open the file in Excel, save it and give it again.')
    const value = this.read(cell, column.type)
    if (value !== undefined) return value
    const isWritten = cell.kind === 'text'
    const more = !isWritten ? '' : column.type === 'whole' || column.type === 'decimal'
      ? ` It is a text there${this.language === undefined ? ', and "language" says how its numbers are written' : ` that is not written as in the language "${this.language}"`}.`
      : column.type === 'date' || column.type === 'time' ? ' It is a text there. Take the column as "text", and read it with parse_date.' : ''
    throw wrong(`is not ${KIND[column.type]}.${more}`)
  }

  private read(cell: Exclude<FileCell, { kind: 'error' | 'not_calculated' }>, type: ColumnType): Json | undefined {
    switch (type) {
      case 'text': return cell.kind === 'text' ? cell.text : cell.kind === 'number' ? cell.shown : cell.is ? 'TRUE' : 'FALSE'
      case 'boolean': return cell.kind === 'boolean' ? cell.is : cell.kind === 'text' && /^\s*(true|false)\s*$/i.test(cell.text) ? /true/i.test(cell.text) : undefined
      case 'date': {
        const day = cell.kind === 'text' ? cell.text.trim() : cell.kind === 'number' ? cell.day : null
        return day && parseDay(day) !== null ? day : undefined
      }
      case 'time': return cell.kind === 'boolean' ? undefined : this.momentIn(cell)
      case 'whole':
      case 'decimal': {
        // a day is a number for Excel, and for nobody else
        if (cell.kind === 'boolean' || (cell.kind === 'number' && (cell.day !== undefined || cell.time !== undefined))) return undefined
        const text = cell.kind === 'number' ? cell.exact : spaces(cell.text)
        const number = cell.kind === 'text' && this.language !== undefined ? fromLanguage(text, this.language) : parseExact(text) ? text : null
        if (number === null || type === 'decimal') return number ?? undefined
        return /^-?\d+$/.test(number) && Number.isSafeInteger(Number(number)) ? Number(number) + 0 : undefined
      }
    }
  }

  /** `2027-01-04 14:30`: at this time by the clock of the workflow. */
  private momentIn(cell: Extract<FileCell, { kind: 'text' | 'number' }>): string | undefined {
    const [, date, hour, minute, second = '00'] = (cell.kind === 'text' ? /^\s*(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\s*$/ : /^(\S+) (\d{2}):(\d{2}):(\d{2})$/).exec(cell.kind === 'text' ? cell.text : `${cell.day} ${cell.time ?? '00:00:00'}`) ?? []
    const day = date === undefined ? null : parseDay(date)
    if (day === null || day < MIN_DAY || day > MAX_DAY || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return undefined
    const { moment, isThere } = momentOf({ day, time: BigInt(Number(hour) * 3600 + Number(minute) * 60 + Number(second)) * 1_000_000_000n }, this.timeZone)
    return isThere ? (writeMoment(moment, this.timeZone) ?? undefined) : undefined
  }
}

const refused = ({ message, code }: Refused): RowsRead => ({ ok: false, code, message })

/** Reads with this what `each` hands on, and answers with the rows or with what is wrong. An error of the file itself goes on to the caller. */
export function rowsOfFile(table: FileTable, timeZone: string, each: (take: (row: FileRow) => void) => void, only?: OnlyRows): RowsRead {
  const rows = new RowsOfFile(table, timeZone, only)
  try {
    each((row) => rows.take(row))
    return rows.end()
  } catch (error) {
    if (error instanceof Refused) return refused(error)
    throw error
  }
}
