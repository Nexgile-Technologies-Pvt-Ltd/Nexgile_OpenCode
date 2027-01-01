/**
 * The numbers of a chart or a table, taken out of what the run has read (docs/agents/sheets.md#where-the-numbers-come-from). The agent says which fields it
 * wants, and a program takes them: no model writes a number down. Sums and averages are exact, and a missing value stays a missing one.
 */
import { startOf } from '../cut/index.ts'
import { csvRows, SEPARATORS } from '../expr/csv-text.ts'
import { dayIn, parseDay, parseMoment, writeDay } from '../expr/dates.ts'
import { add, compare, divide, type Exact, parseExact, round, TooLarge, wholeNumber, writeExact } from '../expr/number.ts'
import { type Cell, type ColumnKind, keysOf, SHEET_LIMITS, type SheetColumn, type SheetData, type WayOfCounting } from './contents.ts'
import { amountsOf, textOfNumber } from './numbers.ts'

export const PERIODS = ['day', 'week', 'month', 'quarter', 'year'] as const
export type Period = (typeof PERIODS)[number]

export interface ColumnOrder {
  title: string
  /** The name of the field in an entry of the source, `amount` or `customer.name`. For `count` it may be missing. */
  field?: string | undefined
  /** The days or moments of the field, put together by their month and so on. */
  by?: Period | undefined
  /** What is worked out of all entries that have the same in the other columns. */
  how?: WayOfCounting | undefined
  unit?: string | undefined
}
export interface DataOrder {
  /** The way to the list in the source, `result.items`. Without it, the only list that is there. */
  rows?: string | undefined
  columns: readonly ColumnOrder[]
  /** Each value of this field gets a column of its own: one line of a chart for each product. */
  split?: string | undefined
  /** Only entries where the field has one of these values. */
  only?: ReadonlyArray<{ field: string; is: readonly string[] }> | undefined
  sort?: { column: string; down?: boolean | undefined } | undefined
  first?: number | undefined
}

export type Taken = { ok: true; data: Pick<SheetData, 'columns' | 'rows' | 'leftOut'> } | { ok: false; message: string }
const no = (message: string): { ok: false; message: string } => ({ ok: false, message })

type Entry = Readonly<Record<string, unknown>>
interface Rows {
  path: string
  entries: readonly Entry[]
  /** What a source that knows its columns says about them. */
  about?: ReadonlyMap<string, Pick<SheetColumn, 'kind' | 'unit'>>
}

const isGroup = (value: unknown): value is Entry => typeof value === 'object' && value !== null && !Array.isArray(value)
const DEEPEST = 6

/** A table that names its columns apart from its lines, as the answer to a question about tables does. */
function tableIn(value: Entry, path: string): Rows | null {
  const { columns, rows } = value
  if (!Array.isArray(columns) || !Array.isArray(rows) || columns.length === 0) return null
  const titles = columns.map((one) => (typeof one === 'string' ? one : isGroup(one) ? (one.title ?? one.name) : null))
  if (!titles.every((title): title is string => typeof title === 'string') || !rows.every((row) => Array.isArray(row) && row.length === titles.length)) return null
  const about = new Map(columns.flatMap((one, at) => (isGroup(one) && typeof one.kind === 'string' ? [[titles[at]!, { kind: kindOf(one.kind), ...(typeof one.unit === 'string' && { unit: one.unit }) }] as const] : [])))
  return { path, entries: rows.map((row: unknown[]) => Object.fromEntries(titles.map((title, at) => [title, row[at]]))), ...(about.size > 0 && { about }) }
}
/** The kinds of docs/agents/questions.md as those of a sheet. */
const kindOf = (kind: string): ColumnKind => (kind === 'whole' ? 'number' : (['number', 'flag', 'time', ...PERIODS] as string[]).includes(kind) ? (kind as ColumnKind) : 'text')

/** What a cell holds stands under the name of its kind, as the actions for Excel give it. */
const HELD = ['number', 'date', 'moment', 'time', 'percent', 'yesNo', 'text', 'error'] as const
const PLACE = /^([A-Z]{1,3})\d+$/
/** "Column 3" for the third one, of which nobody has said a name. */
const nameless = (at: number): string => `Column ${at + 1}`
const isWord = (value: string): boolean => dayOf(value) === null && parseMoment(value) === null && amountsOf([value]).kind !== 'amounts'
const isPeriod = (value: string): boolean => /^(?:19|20)\d{2}$/.test(value) || dayOf(value) !== null
/** Words, or words beside years and days as in "Product, 2025, 2026". A row out of the middle of a table has something else in it, too, and gives nobody a name. */
function areNames(cells: readonly unknown[]): cells is string[] {
  if (!cells.every((one) => typeof one === 'string' && one.trim() !== '') || new Set(cells.map((one) => String(one).trim())).size < cells.length) return false
  const others = (cells as string[]).filter((one) => !isWord(one))
  return others.length === 0 || (others.length > 1 && others.length < cells.length && others.every(isPeriod))
}

/**
 * Rows of Excel and of Google Sheets (`read-rows`, `read-cells`, `find-row`): a row has a list of its cells, and the first row has the names of the columns. So "Amount"
 * is a field here as in every other source. Without such a first row, a column is called by its letter or its number.
 */
function sheetRows(entries: readonly Entry[]): readonly Entry[] | null {
  const lines: Array<{ row: unknown; cells: Map<string, unknown>; isNamed: boolean }> = []
  for (const entry of entries) {
    const { row, values, cells, sheet, table: _, ...others } = entry
    if (typeof row !== 'number' || Object.keys(others).length > 0 || sheet !== entries[0]!.sheet) return null
    if (Array.isArray(values) && cells === undefined && !values.some((one) => typeof one === 'object' && one !== null)) {
      lines.push({ row, cells: new Map(values.map((one, at) => [nameless(at), one])), isNamed: false })
    } else if (Array.isArray(cells) && values === undefined && cells.every(isGroup)) {
      const own = new Map<string, unknown>()
      for (const cell of cells) {
        const name = typeof cell.column === 'string' ? cell.column : PLACE.exec(String(cell.cell))?.[1]
        if (name === undefined) return null
        own.set(name, cell[HELD.find((kind) => cell[kind] !== undefined) ?? 'text'])
      }
      lines.push({ row, cells: own, isNamed: cells.every(({ column }) => typeof column === 'string') })
    } else return null
  }
  const [head, ...rest] = lines
  const names = head!.isNamed || rest.length === 0 ? [] : [...head!.cells].filter(([, name]) => name !== '' && name !== null)
  const isHead = names.length > 0 && areNames(names.map(([, name]) => name))
  const named = new Map(isHead ? names.map(([place, name]) => [place, String(name).trim()]) : [])
  return (isHead ? rest : lines).map(({ row, cells }) => ({ row, ...Object.fromEntries([...cells].map(([place, value]) => [named.get(place) ?? place, value])) }))
}

/** Every list of entries in an answer, with the way to it. */
export function listsIn(answer: unknown): Rows[] {
  const found: Rows[] = []
  const look = (value: unknown, path: string, depth: number): void => {
    if (Array.isArray(value)) {
      if (value.length > 0 && value.every(isGroup)) found.push({ path, entries: sheetRows(value) ?? value })
      return
    }
    if (!isGroup(value) || depth > DEEPEST) return
    const table = tableIn(value, path)
    if (table) return void found.push(table)
    for (const [name, one] of Object.entries(value)) look(one, path === '' ? name : `${path}.${name}`, depth + 1)
  }
  look(typeof answer === 'string' ? (parsed(answer) ?? answer) : answer, '', 0)
  if (found.length > 0) return found
  // what a program has printed, and a file of a table
  const text = typeof answer === 'string' ? answer : isGroup(answer) ? [answer.output, answer.text, answer.content].find((one) => typeof one === 'string') : null
  if (typeof text !== 'string') return []
  if (answer !== text) look(parsed(text), '', 0)
  const lines = found.length > 0 ? null : csvEntries(text)
  return lines ? [{ path: '', entries: lines }] : found
}
function parsed(text: string): unknown {
  if (!/^\s*[[{]/.test(text)) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
function csvEntries(text: string): Entry[] | null {
  const head = text.slice(0, text.search(/[\r\n]|$/))
  const separator = SEPARATORS.map((one) => [one, head.split(one).length] as const).sort((a, b) => b[1] - a[1])[0]!
  if (separator[1] < 2) return null
  const rows: string[][] = []
  const reading = csvRows(text, separator[0])
  for (let next = reading.next(); ; next = reading.next()) {
    if (next.done) { if (next.value !== null) return null; break }
    rows.push(next.value.cells)
    if (rows.length > SHEET_LIMITS.rows * 10) return null
  }
  const [names, ...lines] = rows
  return names && lines.length > 0 && new Set(names).size === names.length && lines.every((line) => line.length === names.length) ? lines.map((line) => Object.fromEntries(names.map((name, at) => [name.trim(), line[at] === '' ? null : line[at]]))) : null
}

const FOR_MODEL = 12
const named = (names: readonly string[]): string => names.slice(0, 40).map((name) => `"${name}"`).join(', ') || 'nothing'
/** The fields of the first entries, also those inside a group: `customer.name`. */
export function fieldsOf(entries: readonly Entry[]): string[] {
  const names = new Set<string>()
  const add = (entry: Entry, before: string, depth: number): void => {
    for (const [name, value] of Object.entries(entry)) {
      if (isGroup(value) && depth < 3 && !isMoney(value)) add(value, `${before}${name}.`, depth + 1)
      else if (!Array.isArray(value)) names.add(`${before}${name}`)
    }
  }
  for (const entry of entries.slice(0, 50)) add(entry, '', 0)
  return [...names]
}

function valueAt(entry: Entry, field: string): unknown {
  if (Object.hasOwn(entry, field)) return entry[field]
  let at: unknown = entry
  for (const part of field.split('.')) {
    if (!isGroup(at) || !Object.hasOwn(at, part)) return undefined
    at = at[part]
  }
  return at
}
/** `{ amount: "12.00", currency: "EUR" }` */
function isMoney(value: unknown): value is { currency: string; amount?: unknown; value?: unknown } {
  return isGroup(value) && typeof value.currency === 'string' && ('amount' in value || 'value' in value) && Object.keys(value).length === 2
}

interface Read {
  cells: Cell[]
  kind: ColumnKind
  unit: string | null
}
type ReadOrNot = ({ ok: true } & Read) | { ok: false; message: string }

/** The values of one field over all entries, as one kind. */
function readField(entries: readonly Entry[], field: string, about: Pick<SheetColumn, 'kind' | 'unit'> | undefined): ReadOrNot {
  const units = new Set<string>()
  const cells: Cell[] = []
  let [isNumber, isFlag] = [true, true]
  for (const entry of entries) {
    let value = valueAt(entry, field)
    if (isMoney(value)) {
      units.add(value.currency)
      value = value.amount ?? value.value
    }
    if (value === null || value === undefined || value === '') { cells.push(null); continue }
    if (typeof value === 'number') {
      const text = textOfNumber(value)
      if (text === null) return no(`The field "${field}" has a number that is too large to be shown.`)
      cells.push(text)
      isFlag = false
    } else if (typeof value === 'boolean') {
      cells.push(String(value))
      isNumber = false
    } else if (typeof value === 'string') {
      cells.push(value.length > SHEET_LIMITS.cell ? `${startOf(value, SHEET_LIMITS.cell - 1)}…` : value)
      ;[isNumber, isFlag] = [isNumber && /\d/.test(value), false]
    } else return no(`The field "${field}" is ${Array.isArray(value) ? 'a list' : 'a group of fields'}. Name a field with one value in it, such as "${field}.${isGroup(value) ? (Object.keys(value)[0] ?? 'name') : 'name'}".`)
  }
  if (units.size > 1) return no(`The field "${field}" has amounts in ${[...units].join(' and ')}. They cannot stand in one column: take one of them with "only", or split by the currency.`)
  const [unit = null] = units
  if (cells.every((cell) => cell === null)) return { ok: true, cells, kind: about?.kind ?? 'text', unit: about?.unit ?? unit }
  if (isFlag) return { ok: true, cells, kind: 'flag', unit: null }
  if (about && about.kind !== 'text' && about.kind !== 'number') return { ok: true, cells, kind: about.kind, unit: null }
  const time = timeOf(cells)
  if (time) return { ok: true, ...time, unit: null }
  if (isNumber && about?.kind !== 'text') {
    const amounts = amountsOf(cells)
    if (amounts.kind === 'unclear') return no(`The field "${field}" cannot be read as numbers: ${amounts.message}`)
    if (amounts.kind === 'amounts') return { ok: true, cells: amounts.cells, kind: 'number', unit: unit ?? about?.unit ?? amounts.unit }
  }
  return { ok: true, cells, kind: 'text', unit: null }
}

const FORMS: ReadonlyArray<readonly [ColumnKind, RegExp]> = [['month', /^\d{4}-(?:0[1-9]|1[0-2])$/], ['quarter', /^\d{4}-Q[1-4]$/], ['week', /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/]]
const GERMAN_DAY = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/
const dayOf = (text: string): number | null => {
  const [, day, month, year] = GERMAN_DAY.exec(text) ?? []
  return parseDay(year === undefined ? text : `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`)
}
function timeOf(cells: readonly Cell[]): Pick<Read, 'cells' | 'kind'> | null {
  const [first] = cells.filter((cell) => cell !== null)
  if (first === undefined || !/^\d{1,4}[-.]/.test(first)) return null
  const all = (test: (cell: string) => boolean): boolean => cells.every((cell) => cell === null || test(cell))
  for (const [kind, form] of FORMS) if (all((cell) => form.test(cell))) return { cells: [...cells], kind }
  if (all((cell) => dayOf(cell) !== null)) return { cells: cells.map((cell) => (cell === null ? null : writeDay(dayOf(cell)!))), kind: 'day' }
  return all((cell) => parseMoment(cell) !== null) ? { cells: [...cells], kind: 'time' } : null
}

/** `2026-Q1` for the 31st of January 2026. */
function periodOf(cell: string, period: Period, timeZone: string): string | null {
  const moment = parseMoment(cell)
  const day = moment === null ? dayOf(cell) : dayIn(moment, timeZone)
  if (day === null) {
    if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(cell)) return period === 'month' ? cell : period === 'quarter' ? quarterOf(cell) : period === 'year' ? cell.slice(0, 4) : null
    return period === 'year' && /^\d{4}(?:-Q[1-4])?$/.test(cell) ? cell.slice(0, 4) : period === 'quarter' && /^\d{4}-Q[1-4]$/.test(cell) ? cell : null
  }
  const text = writeDay(day)
  if (period === 'day') return text
  if (period === 'month') return text.slice(0, 7)
  if (period === 'year') return text.slice(0, 4)
  if (period === 'quarter') return quarterOf(text)
  // the week belongs to the year in which its Thursday lies; 1970-01-01 was one
  const thursday = day - ((day + 3) % 7 + 7) % 7 + 3
  const year = writeDay(thursday).slice(0, 4)
  return `${year}-W${String(Math.floor((thursday - parseDay(`${year}-01-01`)!) / 7) + 1).padStart(2, '0')}`
}
const quarterOf = (text: string): string => `${text.slice(0, 4)}-Q${Math.ceil(Number(text.slice(5, 7)) / 3)}`

/** More digits than that an average does not need. */
const DIGITS_OF_AVERAGE = 4
function workOut(how: WayOfCounting, cells: readonly Cell[]): Cell {
  const amounts = cells.filter((cell) => cell !== null)
  if (how === 'count') return String(amounts.length)
  if (amounts.length === 0) return null
  const exact = amounts.map((cell) => parseExact(cell)!)
  if (how === 'least' || how === 'most') return amounts[exact.reduce((best, one, at) => ((how === 'least' ? compare(one, exact[best]!) < 0 : compare(one, exact[best]!) > 0) ? at : best), 0)]!
  const sum = exact.reduce(add)
  return textOf(how === 'sum' ? sum : averageOf(sum, exact.length))
}
function averageOf(sum: Exact, of: number): Exact {
  const average = divide(sum, wholeNumber(of))
  return 'text' in writeExact(average) && textOf(average).length <= textOf(sum).length + DIGITS_OF_AVERAGE ? average : round(average, Math.max(sum.digits, DIGITS_OF_AVERAGE))
}
const textOf = (exact: Exact): string => { const written = writeExact(exact); if (!('text' in written)) throw new TooLarge(); return written.text }

const TIMES: ReadonlySet<ColumnKind> = new Set(['day', 'week', 'month', 'quarter', 'year', 'time'])
export const isOfTime = ({ kind }: Pick<SheetColumn, 'kind'>): boolean => TIMES.has(kind)

/** The lines and columns that an order asks for, out of the answer of a read, a program or a question. */
export function takeData(answer: unknown, order: DataOrder, { timeZone }: { timeZone: string }): Taken {
  try {
    return taken(answer, order, timeZone)
  } catch (error) {
    if (error instanceof TooLarge) return no('A sum of these numbers has more digits than can be shown.')
    throw error
  }
}

function taken(answer: unknown, order: DataOrder, timeZone: string): Taken {
  const lists = listsIn(answer)
  if (lists.length === 0) return no('This source has no list of entries, so there is nothing to draw a table or a chart from.')
  const list = order.rows === undefined ? (lists.length === 1 ? lists[0] : undefined) : lists.find(({ path }) => path === order.rows)
  if (!list) return no(order.rows === undefined ? `This source has several lists. Say in "rows" which one: ${named(lists.map(({ path }) => path))}.` : `This source has no list at "${order.rows}". It has: ${named(lists.map(({ path }) => path))}.`)
  const { columns } = order
  if (columns.length === 0 || columns.length > SHEET_LIMITS.columns) return no(`Name one to ${SHEET_LIMITS.columns} columns.`)
  const titles = columns.map(({ title }) => title.trim())
  const twice = titles.find((title, at) => titles.indexOf(title) !== at)
  if (twice !== undefined) return no(`Two columns have the title "${twice}". Give each one its own.`)

  const missing = [...columns.flatMap(({ field }) => (field === undefined ? [] : [field])), ...(order.split === undefined ? [] : [order.split]), ...(order.only ?? []).map(({ field }) => field)].find((field) => list.entries.every((entry) => valueAt(entry, field) === undefined))
  if (missing !== undefined) return no(`No entry${list.path === '' ? '' : ` of "${list.path}"`} has a field "${missing}". The fields are: ${named(fieldsOf(list.entries))}.`)

  let { entries } = list
  for (const { field, is } of order.only ?? []) {
    const wanted = new Set(is)
    entries = entries.filter((entry) => { const value = valueAt(entry, field); return wanted.has(typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value)) })
    if (entries.length === 0) return no(`No entry has ${named(is)} in "${field}". There is: ${named([...new Set(list.entries.map((entry) => String(valueAt(entry, field) ?? '')))].slice(0, FOR_MODEL))}.`)
  }

  const read: Array<Read & { order: ColumnOrder; title: string }> = []
  for (const [at, one] of columns.entries()) {
    const title = titles[at]!
    if (title === '' || title.length > SHEET_LIMITS.title) return no(`The title of a column has 1 to ${SHEET_LIMITS.title} letters.`)
    if (one.field === undefined) {
      if (one.how !== 'count') return no(`Say in "field" what stands in the column "${title}". Only a column with "how": "count" needs none.`)
      read.push({ order: one, title, cells: entries.map(() => '1'), kind: 'number', unit: null })
      continue
    }
    const found = readField(entries, one.field, list.about?.get(one.field))
    if (!found.ok) return found
    if (one.by !== undefined) {
      const cells = found.cells.map((cell) => (cell === null ? null : periodOf(cell, one.by!, timeZone)))
      const wrong = cells.findIndex((cell, line) => cell === null && found.cells[line] !== null)
      if (wrong >= 0) return no(`"${found.cells[wrong]}" in the field "${one.field}" has no ${one.by}. Leave out "by", or take a field with days.`)
      read.push({ order: one, title, cells, kind: one.by, unit: null })
      continue
    }
    if (one.how !== undefined && one.how !== 'count' && found.kind !== 'number') return no(`The field "${one.field}" has no numbers, such as "${found.cells.find((cell) => cell !== null) ?? ''}", so there is no ${one.how} of it.`)
    read.push({ order: one, title, cells: found.cells, kind: one.how === 'count' ? 'number' : found.kind, unit: one.how === 'count' ? null : found.unit })
  }
  const made = order.split === undefined && !columns.some(({ how }) => how !== undefined) ? asTheyAre(read, entries.length) : grouped(read, entries, order.split)
  if (!('rows' in made)) return made
  return cut(sorted(made, order.sort, columns.some(({ how }) => how !== undefined) || order.split !== undefined), order)
}

type Table = Pick<SheetData, 'columns' | 'rows'>
const columnOf = ({ order: { unit, how }, title, kind, unit: found }: Pick<Read, 'kind' | 'unit'> & { order: ColumnOrder; title: string }): SheetColumn => {
  const own = unit?.trim() || found
  return { title, kind, ...(kind === 'number' && own && { unit: startOf(own, 40) }), ...(how && { how }) }
}
const asTheyAre = (read: ReadonlyArray<Read & { order: ColumnOrder; title: string }>, length: number): Table => ({ columns: read.map(columnOf), rows: Array.from({ length }, (_, line) => read.map(({ cells }) => cells[line]!)) })

/** One line for all entries that have the same in the columns that are not worked out, in the order in which they come. */
function grouped(read: ReadonlyArray<Read & { order: ColumnOrder; title: string }>, entries: readonly Entry[], split: string | undefined): Table | { ok: false; message: string } {
  const [keys, amounts] = [read.filter(({ order }) => order.how === undefined), read.filter(({ order }) => order.how !== undefined)]
  if (amounts.length === 0) return no('A table that is split needs a column with "how", such as "sum": what stands in the columns that come out of it.')
  let names: Cell[] | null = null
  let nameOf: readonly Cell[] = []
  if (split !== undefined) {
    const found = readField(entries, split, undefined)
    if (!found.ok) return found
    nameOf = found.cells
    names = [...new Set(found.cells)]
    if (names.length * amounts.length > SHEET_LIMITS.columns - keys.length) return no(`"${split}" has ${names.length} different values, and a sheet has at most ${SHEET_LIMITS.columns} columns. Take some of them with "only".`)
  }
  const groups = new Map<string, { row: Cell[]; lines: number[] }>()
  for (let line = 0; line < entries.length; line++) {
    const row = keys.map(({ cells }) => cells[line]!)
    const key = JSON.stringify(row)
    const group = groups.get(key)
    if (group) group.lines.push(line)
    else groups.set(key, { row, lines: [line] })
  }
  const taken = new Set(keys.map(({ title }) => title))
  const columns = names === null
    ? amounts.map((one) => ({ one, name: null as Cell, isSplit: false, title: one.title }))
    : names.flatMap((name) => amounts.map((one) => ({ one, name, isSplit: true, title: unlike(taken, amounts.length === 1 ? (name ?? '–') : `${name ?? '–'}, ${one.title}`) })))
  return {
    columns: [...keys.map(columnOf), ...columns.map(({ one, title }) => columnOf({ ...one, title }))],
    rows: [...groups.values()].map(({ row, lines }) => {
      const byName = names === null ? null : Map.groupBy<Cell, number>(lines, (line) => nameOf[line]!)
      return [...row, ...columns.map(({ one, name, isSplit }) => {
        const own = isSplit ? byName!.get(name) : lines
        return own === undefined ? null : workOut(one.order.how!, own.map((line) => one.cells[line]!))
      })]
    }),
  }
}
/** A title that no other column has. */
function unlike(taken: Set<string>, wanted: string): string {
  let title = startOf(wanted, SHEET_LIMITS.title - 8).trim() || '–'
  for (let number = 2; taken.has(title); number++) title = `${startOf(wanted, SHEET_LIMITS.title - 8).trim() || '–'} (${number})`
  taken.add(title)
  return title
}

/** Below zero when `a` comes first. A missing value is always the last one. */
export function compareCells(a: Cell, b: Cell, { kind }: Pick<SheetColumn, 'kind'>, isDown = false): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  let by: number
  if (kind === 'number') by = compare(parseExact(a) ?? wholeNumber(0), parseExact(b) ?? wholeNumber(0))
  else if (kind === 'time') { const [one, other] = [parseMoment(a) ?? 0n, parseMoment(b) ?? 0n]; by = one < other ? -1 : one > other ? 1 : 0 }
  else by = kind === 'text' ? WORDS.compare(a, b) : a < b ? -1 : a > b ? 1 : 0
  return isDown ? -by : by
}
const WORDS = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

function sorted(table: Table, sort: DataOrder['sort'], isWorkedOut: boolean): Table | { ok: false; message: string } {
  const { columns, rows } = table
  if (sort) {
    const at = columns.findIndex(({ title }) => title === sort.column.trim())
    if (at < 0) return no(`There is no column "${sort.column}" to sort by. The columns are: ${named(columns.map(({ title }) => title))}.`)
    return { columns, rows: rows.toSorted((a, b) => compareCells(a[at]!, b[at]!, columns[at]!, sort.down === true)) }
  }
  // months stand in the order of the calendar, whatever the source does
  const time = isWorkedOut ? columns.findIndex(isOfTime) : -1
  return time < 0 ? table : { columns, rows: rows.toSorted((a, b) => compareCells(a[time]!, b[time]!, columns[time]!)) }
}
function cut(table: Table | { ok: false; message: string }, { first }: DataOrder): Taken {
  if (!('rows' in table)) return table
  const most = Math.min(first ?? SHEET_LIMITS.rows, SHEET_LIMITS.rows)
  if (first === undefined && table.rows.length > most) return no(`These are ${table.rows.length} lines, and a sheet has at most ${SHEET_LIMITS.rows}. Put them together with "by" and "how", or take the first ones with "sort" and "first".`)
  const leftOut = Math.max(0, table.rows.length - most)
  return { ok: true, data: { columns: table.columns, rows: table.rows.slice(0, most), ...(leftOut > 0 && { leftOut }) } }
}

export interface TypedTable {
  columns: ReadonlyArray<{ title: string; unit?: string | undefined }>
  rows: ReadonlyArray<ReadonlyArray<string | number | null>>
}
/** Lines that the agent has typed, because the numbers stand in a text. Whether each number was read, whoever calls this has to look. */
export function typedData({ columns, rows }: TypedTable): Taken {
  const wrong = rows.findIndex((row) => row.length !== columns.length)
  if (wrong >= 0) return no(`Line ${wrong + 1} has ${rows[wrong]!.length} cells, and there are ${columns.length} columns.`)
  const names = columns.map((_, at) => String(at))
  return takeData(rows.map((row) => Object.fromEntries(names.map((name, at) => [name, row[at]]))), { columns: columns.map(({ title, unit }, at) => ({ title, field: names[at], ...(unit !== undefined && { unit }) })) }, { timeZone: 'UTC' })
}

/**
 * Two tables as one. With the same columns, the lines of the second go under those of the first, and one with the same names takes its place. With other
 * columns, those of the second stand beside the first, in the lines with the same names.
 */
export function together(before: Table, after: Table): Taken {
  const [names, others] = [before.columns.filter(({ kind }) => kind !== 'number'), after.columns.filter(({ kind }) => kind !== 'number')]
  const isSame = (a: readonly SheetColumn[], b: readonly SheetColumn[]): boolean => a.length === b.length && a.every(({ title }) => b.some((one) => one.title === title))
  if (!isSame(names, others)) return no(`These lines do not fit together: one part has the names ${named(names.map(({ title }) => title))}, the other ${named(others.map(({ title }) => title))}.`)
  const changed = [...before.columns, ...after.columns].find(({ title, kind, unit }) => [...before.columns, ...after.columns].some((one) => one.title === title && (one.kind !== kind || one.unit !== unit)))
  // a column without a value has no kind yet
  if (changed && ![before, after].some((table) => { const at = table.columns.findIndex(({ title }) => title === changed.title); return at >= 0 && table.rows.every((row) => row[at] === null) })) return no(`The column "${changed.title}" has another unit or another kind of value in the two parts.`)
  const columns = [...before.columns, ...after.columns.filter(({ title }) => !before.columns.some((one) => one.title === title))]
  if (columns.length > SHEET_LIMITS.columns) return no(`Together these are ${columns.length} columns, and a sheet has at most ${SHEET_LIMITS.columns}.`)
  const placed = (table: Table): Table => {
    const at = columns.map(({ title }) => table.columns.findIndex((one) => one.title === title))
    return { columns, rows: table.rows.map((row) => at.map((from) => (from < 0 ? null : row[from]!))) }
  }
  const [first, second] = [placed(before), placed(after)]
  const own = new Set(after.columns.map(({ title }) => title))
  const rows = first.rows.map((row) => [...row])
  const lineOf = new Map(keysOf(first).map((key, line) => [key, line]))
  for (const [line, key] of keysOf(second).entries()) {
    const known = lineOf.get(key)
    if (known === undefined) rows.push([...second.rows[line]!])
    else rows[known] = rows[known]!.map((cell, at) => (own.has(columns[at]!.title) ? second.rows[line]![at]! : cell))
  }
  if (rows.length > SHEET_LIMITS.rows) return no(`Together these are ${rows.length} lines, and a sheet has at most ${SHEET_LIMITS.rows}.`)
  const time = columns.findIndex(isOfTime)
  return { ok: true, data: { columns, rows: time < 0 ? rows : rows.toSorted((a, b) => compareCells(a[time]!, b[time]!, columns[time]!)) } }
}
