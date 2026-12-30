/**
 * The answer to a question about the tables of a company (docs/agents/questions.md) as a page shows it: how each value is written, the table as a file, and
 * whether a chart says something, and which one. Nothing is worked out here. What a chart does not show stands in the table beside it.
 */

export interface AnswerColumn {
  title: string
  /** `text`, `number`, `whole`, `flag`, `time`, or a part of a date such as `month`. */
  kind: string
  /** `EUR`, `%`, `days` */
  unit?: string | undefined
  /** The number with one meaning that stands here. */
  number?: string | undefined
  /** `sum`, `average`, `count`, … */
  how?: string | undefined
}
export type AnswerCell = string | null
export interface TableAnswer {
  columns: AnswerColumn[]
  rows: AnswerCell[][]
  /** There were more lines than these. */
  more?: boolean | undefined
  /** What a program has worked out from the lines. */
  facts?: string[] | undefined
}

/** What the words of a cell need of a language. */
export interface CellWords {
  /** `de`, `en`. Numbers and months are written as it is usual there. */
  language: string
  yes: string
  no: string
  /** A field without a value. */
  nothing: string
  week(week: number, year: number): string
  quarter(quarter: number): string
  /** A text of a database or of a model, so that no sign in it can hide or turn the others around. */
  text(value: string): string
}

/** An answer of the record, which any version of a package may have written. Null: it is no table. */
export function readAnswer(value: unknown): TableAnswer | null {
  if (!isFields(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return null
  const columns = value.columns.flatMap((one): AnswerColumn[] => (isFields(one) && typeof one.title === 'string' && typeof one.kind === 'string' ? [{ title: one.title, kind: one.kind, ...texts(one, 'unit', 'number', 'how') }] : []))
  const width = columns.length
  if (width === 0 || width !== value.columns.length) return null
  if (!value.rows.every((row): row is AnswerCell[] => Array.isArray(row) && row.length === width && row.every((cell) => cell === null || typeof cell === 'string'))) return null
  return { columns, rows: value.rows as AnswerCell[][], ...(value.more === true && { more: true }), ...(Array.isArray(value.facts) && { facts: value.facts.filter((one): one is string => typeof one === 'string') }) }
}
const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const texts = (from: Record<string, unknown>, ...names: Array<'unit' | 'number' | 'how'>): Partial<AnswerColumn> => Object.fromEntries(names.flatMap((name) => (typeof from[name] === 'string' ? [[name, from[name]]] : [])))

const AMOUNTS: ReadonlySet<string> = new Set(['number', 'whole'])
export const isAmount = ({ kind }: AnswerColumn): boolean => AMOUNTS.has(kind)
/** A name that a model gave to a column, such as `open_amount`, as people write it. */
export const titleOf = ({ title }: Pick<AnswerColumn, 'title'>): string => (/^[a-z][a-z0-9_]*$/.test(title) ? `${title[0]!.toUpperCase()}${title.slice(1).replaceAll('_', ' ')}`.trimEnd() : title)
/** `Turnover (EUR)` */
export const headOf = (column: Pick<AnswerColumn, 'title' | 'unit'>): string => (column.unit === undefined ? titleOf(column) : `${titleOf(column)} (${column.unit})`)

const TIMES: Readonly<Record<string, RegExp>> = { year: /^\d{4}$/, quarter: /^\d{4}-Q[1-4]$/, month: /^\d{4}-\d{2}$/, week: /^\d{4}-W\d{2}$/, day: /^\d{4}-\d{2}-\d{2}$/ }
export const isOfTime = ({ kind }: AnswerColumn): boolean => kind === 'time' || Object.hasOwn(TIMES, kind)
const utc = (year: number, month: number, day = 1): Date => { const made = new Date(Date.UTC(2000, month, day)); made.setUTCFullYear(year); return made }

const kept = new Map<string, Intl.DateTimeFormat | Intl.NumberFormat>()
function format<T extends Intl.DateTimeFormat | Intl.NumberFormat>(key: string, make: () => T): T {
  const known = (kept.get(key) as T | undefined) ?? make()
  kept.set(key, known)
  return known
}
const dates = (language: string, name: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => format(`${language} ${name}`, () => new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' }))

/** A number with the signs of the language and with every digit that it came with: `1,200.50`. */
export function amountText(value: string, language: string): string {
  const [, sign, whole, digits = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value) ?? []
  if (whole === undefined) return value
  const parts = format(`${language} number`, () => new Intl.NumberFormat(language, { minimumFractionDigits: 1 }))
  // no format takes more digits than a number of JavaScript holds, so the groups are put together here
  const point = parts.formatToParts(1.5).find(({ type }) => type === 'decimal')!.value
  return `${sign}${parts.formatToParts(BigInt(whole)).filter(({ type }) => type === 'integer' || type === 'group').map((part) => part.value).join('')}${digits && `${point}${digits}`}`
}

/** `1.1 MB`: how much a database has read. */
export function sizeText(bytes: number, language: string): string {
  const [unit, size] = bytes >= 1e12 ? ['terabyte', 1e12] : bytes >= 1e9 ? ['gigabyte', 1e9] : bytes >= 1e6 ? ['megabyte', 1e6] : ['kilobyte', 1e3]
  return format(`${language} ${unit}`, () => new Intl.NumberFormat(language, { style: 'unit', unit, maximumFractionDigits: 1 })).format(bytes / size)
}

export interface CellOptions {
  /** As short as it is still clear, for the axis of a chart. */
  isShort?: boolean
}

/** So many digits behind the point a sum of this currency has. Null: it is the name of none. */
const currencies = new Map<string, number | null>()
function digitsOf(unit: string): number | null {
  if (!currencies.has(unit)) currencies.set(unit, Intl.supportedValuesOf('currency').includes(unit) ? new Intl.NumberFormat('en', { style: 'currency', currency: unit }).resolvedOptions().maximumFractionDigits! : null)
  return currencies.get(unit)!
}

/** What a page shows of a number: a sum of money as people write it, and at most four digits of an average. The file has every digit. */
function shownAmount(cell: string, unit: string | undefined): string | null {
  const [, sign, whole, digits = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(cell) ?? []
  if (whole === undefined) return null
  const ofMoney = unit === undefined ? null : digitsOf(unit)
  const least = ofMoney ?? 0
  const most = ofMoney !== null && Number(whole) !== 0 ? ofMoney : Math.max(least, MOST_DIGITS)
  if (digits.length <= most) return `${sign}${whole}${digits.length + least === 0 ? '' : `.${digits.padEnd(least, '0')}`}`
  const all = BigInt(whole + digits.slice(0, most)) + (digits[most]! >= '5' ? 1n : 0n)
  // a price of a hundredth of a cent is not nothing
  if (all === 0n) return cell
  const text = String(all).padStart(most + 1, '0')
  const behind = text.slice(text.length - most).replace(ofMoney === null ? /0+$/ : /$/, '')
  return `${sign}${text.slice(0, text.length - most)}${most === 0 || behind === '' ? '' : `.${behind}`}`
}
const MOST_DIGITS = 4

export function cellText(cell: AnswerCell, { kind, unit }: Pick<AnswerColumn, 'kind' | 'unit'>, words: CellWords, { isShort = false }: CellOptions = {}): string {
  if (cell === null) return words.nothing
  const { language } = words
  const asCame = words.text(cell)
  if (AMOUNTS.has(kind)) { const amount = shownAmount(cell, unit); return amount === null ? asCame : amountText(amount, language) }
  if (kind === 'flag') return cell === 'true' ? words.yes : cell === 'false' ? words.no : asCame
  if (Object.hasOwn(TIMES, kind) && TIMES[kind]!.test(cell)) {
    const year = Number(cell.slice(0, 4))
    if (kind === 'quarter') return `${words.quarter(Number(cell.slice(6)))} ${year}`
    if (kind === 'week') return words.week(Number(cell.slice(6)), year)
    if (kind === 'month') return dates(language, 'month', { month: 'short', year: 'numeric' }).format(utc(year, Number(cell.slice(5)) - 1))
    if (kind === 'day') return isShort ? dates(language, 'short day', { day: 'numeric', month: 'short' }).format(dayOf(cell)) : dates(language, 'day', { dateStyle: 'medium' }).format(dayOf(cell))
    return cell
  }
  if (kind === 'time') {
    // without a zone it is the time by the clock of the table
    const [, isLocal] = /^\d{4}-\d{2}-\d{2}(?:( \d{2}:\d{2}(?::\d{2})?)|T.+Z)$/.exec(cell) ?? [null, null]
    const at = new Date(isLocal ? `${cell.replace(' ', 'T')}Z` : cell)
    return isLocal === null || Number.isNaN(at.getTime()) ? asCame : `${dates(language, 'time', { dateStyle: 'medium', timeStyle: 'short' }).format(at)}${isLocal ? '' : ' UTC'}`
  }
  const number = Number(cell)
  if (kind === 'month_of_year' && number >= 1 && number <= 12) return dates(language, isShort ? 'short month' : 'long month', { month: isShort ? 'short' : 'long' }).format(utc(2000, number - 1))
  // the first of January 2001 was a Monday, and a week begins with it
  if (kind === 'weekday' && number >= 1 && number <= 7) return dates(language, isShort ? 'short weekday' : 'weekday', { weekday: isShort ? 'short' : 'long' }).format(utc(2001, 0, number))
  if (kind === 'quarter_of_year' && number >= 1 && number <= 4) return words.quarter(number)
  return asCame
}
const dayOf = (cell: string): Date => utc(Number(cell.slice(0, 4)), Number(cell.slice(5, 7)) - 1, Number(cell.slice(8, 10)))

/**
 * A spreadsheet would run it: also with the full-width signs, and after spaces. A number such as -12.5 is none. The same as `spreadsheetText` of
 * `@nexgile/shared/audit/csv`, which the Console may not have; a test holds the two against each other.
 */
export const isFormula = (text: string): boolean => /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(text) && !/^[+-]?(?:\d[\d.,]*|\.\d+)(?:e[+-]?\d+)?\s*%?$/i.test(text)

/**
 * What stands between two cells of a file, and in its numbers: a comma and a point, a semicolon and a comma, or a semicolon and a point (Switzerland).
 * A spreadsheet takes the one of the region of the computer, and puts a line with the wrong one into one single cell.
 */
export type FileSeparator = 'comma' | 'semicolon' | 'semicolon_point'

/** The table as a file that a spreadsheet opens. A text that would run as a formula does not. */
export function csvOf({ columns, rows }: Pick<TableAnswer, 'columns' | 'rows'>, separator: FileSeparator = 'comma'): string {
  const between = separator === 'comma' ? ',' : ';'
  const field = (text: string): string => { const safe = isFormula(text) ? `'${text}` : text; return /["\r\n]/.test(safe) || safe.includes(between) ? `"${safe.replaceAll('"', '""')}"` : safe }
  const written = (cell: AnswerCell, at: number): string => (separator === 'semicolon' && cell !== null && isAmount(columns[at]!) ? cell.replace(/^(-?\d+)\.(\d+)$/, '$1,$2') : (cell ?? ''))
  // the mark at the beginning says that it is UTF-8. Without it Excel shows every letter beyond A to Z as another one
  return `\uFEFF${[columns.map(headOf), ...rows.map((row) => row.map(written))].map((line) => line.map(field).join(between)).join('\r\n')}\r\n`
}

// which chart

export interface ChartLine {
  /** Null: there is only one. */
  name: string | null
  values: Array<number | null>
  /** The values as the answer has them. */
  cells: AnswerCell[]
  /** `now` and `before`: one time beside another one. */
  role: 'one' | 'now' | 'before' | 'other'
}
export interface AnswerChart {
  /** Columns that stand beside each other over time, a line over a long time, or bars that lie under each other for names. */
  form: 'columns' | 'line' | 'bars'
  /** What is counted. */
  column: AnswerColumn
  /** Under or beside each place, short and in full. */
  labels: Array<{ short: string; whole: string }>
  lines: ChartLine[]
  /** So many lines of the answer are not in it. */
  leftOut: number
}

/** More columns than that are a line. */
const MOST_COLUMNS = 24
const MOST_POINTS = 400
const MOST_BARS = 20
/** So many colours are told apart. */
const MOST_LINES = 6
const MOST_YEARS = 3
const CYCLES: Readonly<Record<string, number>> = { quarter_of_year: 4, month_of_year: 12, weekday: 7, day_of_month: 31 }

/** Null: a chart says nothing that the lines do not, such as for a single line, or it would say something wrong. */
export function chartFor(answer: TableAnswer, words: CellWords): AnswerChart | null {
  const { columns, rows, more } = answer
  const amounts = columns.flatMap((column, at) => (isAmount(column) && isWorkedOut(column) ? [{ column, at }] : []))
  const keys = columns.flatMap((column, at) => (amounts.some((one) => one.at === at) ? [] : [{ column, at }]))
  const [first] = amounts
  // of a part of the lines nobody can see what is missing
  if (!first || rows.length < 2 || more || keys.length === 0 || keys.length > 2) return null
  const placed = new Set(rows.map((row) => JSON.stringify(keys.map(({ at }) => row[at]))))
  if (placed.size < rows.length || rows.every((row) => row[first.at] === null)) return null
  const amount = (row: readonly AnswerCell[] | undefined, at = first.at): { value: number | null; cell: AnswerCell } => { const cell = row?.[at] ?? null; return { cell, value: cell === null ? null : Number(cell) } }
  const lineOf = (name: string | null, role: ChartLine['role'], found: Array<ReturnType<typeof amount>>): ChartLine => ({ name, role, values: found.map(({ value }) => value), cells: found.map(({ cell }) => cell) })
  const labelOf = (cell: AnswerCell, column: Pick<AnswerColumn, 'kind'>) => ({ short: cellText(cell, column, words, { isShort: true }), whole: cellText(cell, column, words) })
  const drawn = (made: Omit<AnswerChart, 'column' | 'leftOut'> | null, leftOut = 0): AnswerChart | null => (made && made.lines.some(({ values }) => values.some((value) => value !== null && !Number.isFinite(value))) ? null : made && { ...made, column: first.column, leftOut })

  const [one, two] = keys as [(typeof keys)[number], (typeof keys)[number] | undefined]
  const byYear = two ? yearAndPart(one, two) : null
  if (byYear) {
    const found = rows.map((row) => ({ year: row[byYear.year.at]!, part: row[byYear.part.at]!, row }))
    return found.some(({ year, part }) => year === null || part === null) ? null : drawn(years(found, byYear.part.column.kind))
  }
  if (!two) {
    const { column: { kind }, at } = one
    if (Object.hasOwn(TIMES, kind)) {
      // a group without a day has no place on a line of time
      if (rows.some((row) => row[at] === null || !TIMES[kind]!.test(row[at]!))) return null
      if (kind === 'month' || kind === 'quarter') {
        const compared = years(rows.map((row) => ({ year: row[at]!.slice(0, 4), part: String(Number(row[at]!.slice(kind === 'month' ? 5 : 6))), row })), kind === 'month' ? 'month_of_year' : 'quarter_of_year')
        if (compared) return drawn(compared)
      }
      return drawn(overTime(kind, at, [{ name: null, rows }]))
    }
    if (Object.hasOwn(CYCLES, kind)) {
      const sorted = rows.filter((row) => row[at] !== null).sort((a, b) => Number(a[at]) - Number(b[at]))
      return drawn({ form: 'columns', labels: sorted.map((row) => labelOf(row[at]!, one.column)), lines: beside(sorted) }, rows.length - sorted.length)
    }
    if (kind === 'time') return null
    const shown = rows.slice(0, MOST_BARS)
    return drawn({ form: 'bars', labels: shown.map((row) => labelOf(row[at]!, one.column)), lines: [lineOf(null, 'one', shown.map((row) => amount(row)))] }, rows.length - shown.length)
  }
  const [time, name] = Object.hasOwn(TIMES, one.column.kind) ? [one, two] : Object.hasOwn(TIMES, two.column.kind) ? [two, one] : []
  if (!time || !name || Object.hasOwn(TIMES, name.column.kind) || rows.some((row) => row[time.at] === null)) return null
  const groups = Map.groupBy(rows, (row) => row[name.at]!)
  if (groups.size > MOST_LINES) return null
  return drawn(overTime(time.column.kind, time.at, [...groups].map(([cell, own]) => ({ name: cellText(cell, name.column, words), rows: own }))))

  /** Several amounts of one kind for the same places, such as the turnover of this year and that of the last one. */
  function beside(sorted: AnswerCell[][]): ChartLine[] {
    const alike = amounts.filter(({ column }) => column.unit === first!.column.unit && column.kind === first!.column.kind)
    if (alike.length < 2 || alike.length > MOST_YEARS || alike.length < amounts.length) return [lineOf(null, 'one', sorted.map((row) => amount(row)))]
    return alike.map(({ column, at }) => lineOf(words.text(titleOf(column)), 'other', sorted.map((row) => amount(row, at))))
  }

  function overTime(kind: string, at: number, groups: Array<{ name: string | null; rows: AnswerCell[][] }>): Omit<AnswerChart, 'column' | 'leftOut'> | null {
    const places = groups.flatMap((group) => group.rows.map((row) => stepOf(kind, row[at]!)))
    const [from, to] = [Math.min(...places), Math.max(...places)]
    // a time without a line in the answer keeps its place, so that no gap is hidden
    if (to - from >= MOST_POINTS) return null
    const steps = Array.from({ length: to - from + 1 }, (_, index) => from + index)
    const byStep = groups.map((group) => ({ ...group, at: new Map(group.rows.map((row) => [stepOf(kind, row[at]!), row])) }))
    const isLine = steps.length > MOST_COLUMNS || (groups.length > 1 && steps.length > 2)
    const alone = groups.length === 1 ? beside(steps.map((step) => byStep[0]!.at.get(step) ?? columns.map(() => null))) : null
    return { form: isLine ? 'line' : 'columns', labels: steps.map((step) => labelOf(cellOfStep(kind, step), { kind })), lines: alone ?? byStep.map((group) => lineOf(group.name, 'other', steps.map((step) => amount(group.at.get(step))))) }
  }

  /** The same months of several years beside each other, when most of the newest year is in the ones before it too. */
  function years(found: Array<{ year: string; part: string; row: AnswerCell[] }>, kind: string): Omit<AnswerChart, 'column' | 'leftOut'> | null {
    const byYear = new Map([...Map.groupBy(found, ({ year }) => year)].sort(([a], [b]) => Number(b) - Number(a)))
    const [newest, ...others] = [...byYear.values()].map((all) => new Map(all.map(({ part, row }) => [Number(part), row])))
    if (!newest || others.length === 0 || byYear.size > MOST_YEARS || newest.size < 2 && others.every((other) => other.size > 1)) return null
    if (others.some((other) => [...newest.keys()].filter((part) => other.has(part)).length * 2 <= newest.size)) return null
    const parts = [...new Set([newest, ...others].flatMap((all) => [...all.keys()]))]
    const [from, to] = [Math.min(...parts), Math.max(...parts)]
    const places = Array.from({ length: to - from + 1 }, (_, index) => from + index)
    // the older year stands on the left, as on every calendar
    const lines = [...byYear.keys()].map((year, index) => lineOf(year, index === 0 ? 'now' : index === 1 ? 'before' : 'other', places.map((part) => amount([newest, ...others][index]!.get(part))))).reverse()
    return { form: 'columns', labels: places.map((part) => labelOf(String(part), { kind })), lines }
  }
}

/** A number of the map, or one that was worked out over many rows. Any other number is a value of a row, such as the size of an order, and a name for its group. */
const isWorkedOut = ({ unit, number, how }: AnswerColumn): boolean => unit !== undefined || number !== undefined || how !== undefined

type Key = { column: AnswerColumn; at: number }
function yearAndPart(one: Key, two: Key): { year: Key; part: Key } | null {
  const isPart = ({ column }: Key) => column.kind === 'month_of_year' || column.kind === 'quarter_of_year'
  return one.column.kind === 'year' && isPart(two) ? { year: one, part: two } : two.column.kind === 'year' && isPart(one) ? { year: two, part: one } : null
}

const DAY = 86_400_000
/** 1970-01-01 was a Thursday, so the weeks from Monday on begin four days later. */
const FIRST_MONDAY = 4
/** Times of one kind as numbers that follow each other without a gap. */
function stepOf(kind: string, cell: string): number {
  const year = Number(cell.slice(0, 4))
  if (kind === 'year') return year
  if (kind === 'quarter') return year * 4 + Number(cell.slice(6)) - 1
  if (kind === 'month') return year * 12 + Number(cell.slice(5)) - 1
  if (kind === 'day') return dayOf(cell).getTime() / DAY
  // the week with the 4th of January is the first one
  const fourth = utc(year, 0, 4).getTime() / DAY
  return Math.floor((fourth - FIRST_MONDAY) / 7) + Number(cell.slice(6)) - 1
}
const pad = (value: number, length: number): string => String(value).padStart(length, '0')
function cellOfStep(kind: string, step: number): string {
  if (kind === 'year') return pad(step, 4)
  if (kind === 'quarter') return `${pad(Math.floor(step / 4), 4)}-Q${(step % 4) + 1}`
  if (kind === 'month') return `${pad(Math.floor(step / 12), 4)}-${pad((step % 12) + 1, 2)}`
  if (kind === 'day') return new Date(step * DAY).toISOString().slice(0, 10)
  // its Thursday lies in the year that the week belongs to
  const thursday = new Date((step * 7 + FIRST_MONDAY + 3) * DAY)
  const first = utc(thursday.getUTCFullYear(), 0, 4).getTime() / DAY
  return `${pad(thursday.getUTCFullYear(), 4)}-W${pad(step - Math.floor((first - FIRST_MONDAY) / 7) + 1, 2)}`
}
