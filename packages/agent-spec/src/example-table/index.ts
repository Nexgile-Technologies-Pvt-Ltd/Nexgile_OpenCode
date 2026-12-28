/**
 * What a table in an example file looks like, so that a page can propose how its rows are taken (FIL-3): which row has the headings, and what
 * stands in each column. A person decides, and may be shown a wrong guess. A run guesses nothing: it takes the columns as the package says them.
 */
import { lettersOf, MOST_FILE_ROWS, ROWS_ABOVE, type FileCell, type FileRow } from '../data-step/rows.ts'
import { fieldNameFrom } from '../edit/steps.ts'
import { parseDay } from '../expr/dates.ts'
import { fromLanguage, LANGUAGE_NAMES } from '../expr/languages.ts'
import { parseExact } from '../expr/number.ts'
import type { ColumnType, FileTable, TableColumn } from '../schema/workflows.ts'

/** Hands the rows of a sheet on, from the first one on. It is asked twice. */
export type EachRow = (take: (row: FileRow) => void) => void

export interface ProposedColumn {
  field: string
  /** Null: nothing stands above it, or the same as above another one. Then only its letter names it. */
  heading: string | null
  column: string
  type: ColumnType
  optional: boolean
}
export interface ProposedTable {
  /** The row in which the headings stand. Null: there is none. */
  head: number | null
  /** True: a run would not find this row by itself. */
  saysHead: boolean
  /** How the numbers are written that stand there as a text. */
  language?: string
  columns: ProposedColumn[]
  /** How many rows it has below the headings. */
  rows: number
}

/** What the format allows for one heading. */
const LONGEST_HEADING = 255
/** The languages that are tried first for a number that is written as a text. */
const LANGUAGES = [...new Set(['de', 'en', ...LANGUAGE_NAMES])]

const spaces = (text: string): string => text.replace(/\s+/g, ' ').trim()
const isEmpty = (cell: FileCell | undefined): boolean => cell === undefined || (cell.kind === 'text' && cell.text.trim() === '')

const DAY = /^\d{4}-\d{2}-\d{2}$/
const DAY_AND_TIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/
const isDay = (text: string) => DAY.test(text) && parseDay(text) !== null
/** A number, a day or a yes is no name of a column. */
const isValue = (text: string) => /^[-+]?[\d.,'’\s]*\d$/.test(text) || DAY.test(text.slice(0, 10)) || /^(true|false)$/i.test(text)

class Enough extends Error {}

/** The row with the most names that are there once. */
function headOf(each: EachRow, wanted: number | undefined): FileRow | null {
  let [best, most, widest, seen] = [null as FileRow | null, 0, 0, 0]
  try {
    each((row) => {
      if (wanted !== undefined) {
        if (row.number === wanted) best = row
        if (row.number >= wanted) throw new Enough()
        return
      }
      const cells = [...row.cells.values()].filter((cell) => !isEmpty(cell))
      if (cells.length === 0) return
      widest = Math.max(widest, cells.length)
      const names = cells.map((cell) => (cell.kind === 'text' ? spaces(cell.text) : ''))
      const count = names.some((name) => name === '' || isValue(name)) ? 0 : new Set(names.map((name) => name.toLowerCase())).size
      if (count > most) [best, most] = [row, count]
      if (++seen === ROWS_ABOVE) throw new Enough()
    })
  } catch (error) {
    if (!(error instanceof Enough)) throw error
  }
  // a title above a table of numbers names no columns
  return wanted === undefined && most * 2 < widest ? null : best
}

/** What was seen in the cells of one column. */
class Seen {
  filled = 0
  private readonly could = { text: 0, whole: 0, decimal: 0, day: 0, dayAsText: 0, time: 0, boolean: 0 }
  /** Numbers that are written as a text, in none, one or several ways. */
  private written = 0
  private plain = 0
  private readonly inLanguage = new Map<string, number>()
  private wholeWritten = 0
  private readonly isText: boolean
  /** `isText`: of a file in which every cell is a text, so the text says what it is. In a workbook somebody has said it. */
  constructor(isText: boolean) {
    this.isText = isText
  }

  take(cell: FileCell): void {
    this.filled++
    const { could } = this
    if (cell.kind === 'boolean') could.boolean++
    else if (cell.kind === 'number') {
      if (cell.day !== undefined || cell.time !== undefined) could[cell.day == null ? 'text' : (cell.time ?? '00:00:00') === '00:00:00' ? 'day' : 'time']++
      // somebody has given it zeros in front, so it is a name and no amount
      else could[/^0\d/.test(cell.shown) ? 'text' : /^-?\d+$/.test(cell.exact) && Number.isSafeInteger(Number(cell.exact)) ? 'whole' : 'decimal']++
    } else if (cell.kind === 'text') this.takeText(cell.text.trim())
    // an error, or a formula without its result: the other cells say what it should be
    else this.filled--
  }

  private takeText(text: string): void {
    if (isDay(text)) this.could.dayAsText++
    else if (DAY_AND_TIME.test(text) && isDay(text.slice(0, 10))) this.could.time++
    else if (/^(true|false)$/i.test(text)) this.could.boolean++
    else if (/^0\d/.test(text) || !/^[-+\u2212]?\d/.test(text)) this.could.text++
    else {
      this.written++
      if (parseExact(text)) this.plain++
      if (/^-?\d+$/.test(text)) this.wholeWritten++
      for (const language of LANGUAGES) if (fromLanguage(text, language) !== null) this.inLanguage.set(language, (this.inLanguage.get(language) ?? 0) + 1)
    }
  }

  /** The kind of its cells, and in which languages its numbers can be read. Null: they need none. */
  kind(): { type: ColumnType; languages: readonly string[] | null } {
    const { text, whole, decimal, day, dayAsText, time, boolean } = this.could
    const all = (...counts: number[]) => this.filled > 0 && counts.reduce((sum, one) => sum + one, 0) === this.filled
    if (all(boolean)) return { type: 'boolean', languages: null }
    if (all(day, dayAsText)) return { type: 'date', languages: null }
    // a text without a time of the day does not say which moment is meant
    if (all(day, time)) return { type: 'time', languages: null }
    // in a workbook, a column of nothing but texts was meant as one, also when they look like numbers
    if (text > 0 || !all(whole, decimal, this.written) || (!this.isText && whole + decimal === 0)) return { type: 'text', languages: null }
    if (this.written === this.plain) return { type: decimal > 0 || this.wholeWritten < this.written ? 'decimal' : 'whole', languages: this.written === 0 ? null : LANGUAGES.filter((one) => this.inLanguage.get(one) === this.written) }
    const languages = LANGUAGES.filter((one) => this.inLanguage.get(one) === this.written)
    return languages.length === 0 ? { type: 'text', languages: null } : { type: 'decimal', languages }
  }

  get needsLanguage(): boolean { return this.written > this.plain }
}

/** `header`: the person says in which row the headings stand. */
export function proposeTable(each: EachRow, { isText, header }: { isText: boolean; header?: number }): ProposedTable {
  const head = headOf(each, header)
  const names = new Map([...(head?.cells ?? [])].flatMap(([column, cell]) => {
    const text = cell.kind === 'text' ? spaces(cell.text) : cell.kind === 'number' ? cell.shown : ''
    return text === '' || text.length > LONGEST_HEADING ? [] : [[column, text]]
  }))
  const times = new Map<string, number>()
  for (const name of names.values()) times.set(name.toLowerCase(), (times.get(name.toLowerCase()) ?? 0) + 1)

  const columns = new Map<number, Seen>([...names.keys()].map((column) => [column, new Seen(isText)]))
  let rows = 0
  each((row) => {
    if (head !== null && row.number <= head.number) return
    const cells = [...row.cells].filter(([, cell]) => !isEmpty(cell))
    if (cells.length === 0) return
    rows++
    for (const [column, cell] of cells) {
      let seen = columns.get(column)
      if (!seen) columns.set(column, (seen = new Seen(isText)))
      seen.take(cell)
    }
  })

  const kinds = new Map([...columns].map(([column, seen]) => [column, seen.kind()]))
  const needing = [...columns].filter(([column, seen]) => seen.needsLanguage && kinds.get(column)!.languages !== null).map(([column]) => kinds.get(column)!.languages!)
  // one language holds for the whole table: that in which most of the columns can be read
  const language = needing.length === 0 ? undefined : LANGUAGES.map((one) => ({ one, count: needing.filter((languages) => languages.includes(one)).length })).reduce((a, b) => (b.count > a.count ? b : a)).one
  const taken = new Set<string>()
  const proposed = [...columns.keys()].sort((a, b) => a - b).map((column): ProposedColumn => {
    const name = names.get(column)
    const { type, languages } = kinds.get(column)!
    const field = fieldNameFrom(name ?? `column ${lettersOf(column)}`, taken)
    taken.add(field)
    return {
      field, heading: name === undefined || times.get(name.toLowerCase())! > 1 ? null : name, column: lettersOf(column),
      type: languages !== null && language !== undefined && !languages.includes(language) ? 'text' : type,
      optional: columns.get(column)!.filled < rows,
    }
  })
  return { head: head?.number ?? null, saysHead: head !== null && proposed.every(({ heading }) => heading === null), ...(language !== undefined && { language }), columns: proposed, rows: Math.min(rows, MOST_FILE_ROWS + 1) }
}

/** How a column of the example stands in the package. */
export const columnAsWritten = ({ field, heading, column, type, optional }: ProposedColumn): [field: string, column: TableColumn] => [
  field, { ...(heading === null ? { column } : { heading }), ...(type !== 'text' && { type }), ...(optional && { optional: true as const }) },
]

/** The whole table, as a person would take it who changes nothing of the proposal. */
export function tableAsWritten({ head, saysHead, language, columns }: ProposedTable, sheet?: string | number): FileTable {
  return { ...(sheet !== undefined && { sheet }), ...(saysHead && { header: head! }), ...(language !== undefined && { language }), columns: Object.fromEntries(columns.map(columnAsWritten)) }
}
