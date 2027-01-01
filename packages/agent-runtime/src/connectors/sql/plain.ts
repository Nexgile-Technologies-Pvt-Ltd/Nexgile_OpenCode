/**
 * The SQL of a read for every system that takes one statement with its values beside it. What the systems write in another way stands in the
 * `Dialect` of each one: how a name is quoted, how a value gets its type, how two texts are compared. What a condition means stands here
 * alone, so that the same read gives the same rows wherever it runs. PostgreSQL and SQL Server were there before and have texts of their own.
 */
import { isAlwaysThere, type Column, type Condition, type Question, type Scalar } from './driver.ts'
import { fitting } from './fit.ts'
import { SqlFailure } from './failure.ts'
import { numberText, type SimpleKind } from './values.ts'

/** A column of a table as the database describes it. */
export interface TableColumn extends Column {
  /** Its name in the database, whose capitals can differ from what the package writes. */
  name: string
  kind: SimpleKind
  /** The type in the words of the database, without its length: `varchar`, `NUMBER`. */
  type: string
  canBeEmpty: boolean
  /** Digits behind the seconds that a time of this column can have. */
  fraction?: number
  /** So many digits behind the point has each number of it, for a system that leaves out the zeros at the end. */
  digits?: number
  /** The signs in which it is kept, where that is not Unicode for sure. */
  charset?: string
  /** The order of letters, where it is not the one that looks at each letter. */
  collation?: string
}

/** A value beside the text. `as`: the type of the driver for it, when the usual one does not fit. */
export interface Value {
  text: string | null
  as?: string
}
/** Gives a value its place in the text. Each call is a place of its own, because most drivers count the places and not the names. */
export type Place = (text: string | null, as?: string) => string

export interface Dialect {
  /** A name as it stands in a query. */
  quoted(name: string): string
  /** The place of a value, counted from 1: `?`, `:1`. */
  place(at: number): string
  /** What a column gives in the answer. `name` is the column as it is written there. */
  given(column: TableColumn, name: string): string
  /** The value, which `fitting` made, in the type of the column. For everything but texts. */
  typed(column: TableColumn, text: string, place: Place): string
  /** A value of a query that a person wrote: a number, or yes and no. */
  number(text: string, place: Place): string
  flag(value: boolean, place: Place): string
  /** Compares a text column with a text. `=` is what the database takes as equal, as long as the letters are the same ones: with an accent or without, it is another word. Capital letters are left to the database. */
  compared(column: TableColumn, name: string, sign: '=' | '<' | '<=' | '>' | '>=', text: string, place: Place): string
  beginsWith(column: TableColumn, name: string, text: string, place: Place): string
  /** True for no value at all, and for a text without a letter. Never unknown. */
  isEmpty(column: TableColumn, name: string): string
  /** Sorts with the empty ones at the end, in both directions. */
  sorted(column: TableColumn, name: string, isDown: boolean): string
  /** The statement with no more than so many rows. */
  limited(text: string, rows: number): string
  /** How many digits a number can have, when that is not 38. */
  digits?: number
  /** What stands in a query in the place of no value, for a system that takes none beside the text. */
  nothing?: string
  /** A place counts for every use of the same parameter, so that the database learns its type from any of them. */
  shares?: true
  /** A list of a query that a person wrote, for a system that has lists. Without it, a list is JSON. */
  list?(items: readonly Scalar[], place: Place): string
}

export interface Made {
  text: string
  values: Value[]
  /** The text is one that a person wrote, with names in the way that the database reads them by itself. */
  isWritten?: true
}

const SIGNS = { less: '<', at_most: '<=', more: '>', at_least: '>=' } as const
type TableQuestion = Extract<Question, { kind: 'table' }>

/** Every column that a question names: what it gives, and what it compares and sorts with. */
export const columnsOf = ({ columns, where, order }: TableQuestion): string[] => [...new Set([...columns.map(([, column]) => column), ...where.map(({ column }) => column), ...order.map(({ column }) => column)])]

/** `described`: what the database says about the columns, by the names of the question. The answer has the columns `c0`, `c1`, …. */
export function tableText(dialect: Dialect, { table, columns, where, order }: TableQuestion, limit: number, described: ReadonlyMap<string, TableColumn>, zone: string): Made {
  const values: Value[] = []
  const place: Place = (text, as) => dialect.place(values.push({ text, ...(as !== undefined && { as }) }))
  const own = (name: string): { column: TableColumn; name: string } => {
    const column = described.get(name)!
    return { column, name: dialect.quoted(column.name) }
  }
  const isText = ({ kind }: TableColumn) => kind === 'text' || kind === 'padded' || kind === 'json'

  const compare = (condition: string, sign: '=' | '<' | '<=' | '>' | '>=', value: Scalar): string => {
    const { column, name } = own(condition)
    const text = fitting(condition, column.kind, value, zone, dialect.digits)
    if (isText(column)) return dialect.compared(column, name, sign, text, place)
    // a time that is finer than the column can hold would be rounded, and then found
    const finer = column.fraction === undefined ? null : finerThan(text, column.fraction)
    if (finer === null) return `${name} ${sign} ${dialect.typed(column, text, place)}`
    return sign === '=' ? '1 = 0' : `${name} ${sign.startsWith('<') ? '<=' : '>'} ${dialect.typed(column, finer, place)}`
  }
  const conditionOf = (condition: Condition): string => {
    switch (condition.is) {
      case 'is_empty': return emptyOf(condition.column)
      case 'is_not_empty': return `not ${emptyOf(condition.column)}`
      case 'one_of': return condition.values.length === 0 ? '1 = 0' : `(${condition.values.map((value) => compare(condition.column, '=', value)).join(' or ')})`
      case 'equals': return compare(condition.column, '=', condition.value)
      case 'not_equals': return `(${own(condition.column).name} is null or not (${compare(condition.column, '=', condition.value)}))`
      case 'begins_with': {
        const { column, name } = own(condition.column)
        return dialect.beginsWith(column, name, String(condition.value), place)
      }
      default: return compare(condition.column, SIGNS[condition.is], condition.value)
    }
  }
  const emptyOf = (column: string): string => {
    const { column: described, name } = own(column)
    return dialect.isEmpty(described, name)
  }
  // Alone, a name such as "c0" would mean the column of the answer
  const inTable = (column: string): string => `${dialect.quoted(table.at(-1)!)}.${dialect.quoted(described.get(column)!.name)}`

  const text = [
    `select ${columns.map(([, column], index) => `${dialect.given(own(column).column, own(column).name)} as ${dialect.quoted(`c${index}`)}`).join(', ')}`,
    `from ${table.map(dialect.quoted).join('.')}`,
    ...(where.length > 0 ? [`where ${where.map(conditionOf).join(' and ')}`] : []),
    ...(order.length > 0 ? [`order by ${order.map(({ column, down }) => dialect.sorted({ ...described.get(column)!, ...(isAlwaysThere(where, column) && { canBeEmpty: false }) }, inTable(column), down)).join(', ')}`] : []),
  ]
  return { text: dialect.limited(text.join(' '), limit + 1), values }
}

/** The time without the digits that the column cannot hold, or null when none of them says something. */
function finerThan(text: string, digits: number): string | null {
  const [all, fraction = ''] = /\.(\d+)/.exec(text) ?? []
  if (!all || !/[1-9]/.test(fraction.slice(digits))) return null
  return text.replace(all, digits === 0 ? '' : `.${fraction.slice(0, digits)}`)
}

/** The SQL of a query that a person wrote. A number or a yes and no gets its type; a list is JSON, for `json_table(:ids, …)`. */
export function queryText(dialect: Dialect, { parts, values: given }: Extract<Question, { kind: 'query' }>): Made {
  const values: Value[] = []
  const place: Place = (text, as) => dialect.place(values.push({ text, ...(as !== undefined && { as }) }))
  const placeOf = (value: Scalar | Scalar[] | null): string => {
    if (Array.isArray(value)) return dialect.list?.(value, place) ?? place(JSON.stringify(value))
    if (value === null && dialect.nothing !== undefined) return dialect.nothing
    if (typeof value === 'boolean') return dialect.flag(value, place)
    const number = typeof value === 'number' ? numberText(value) : null
    if (number !== null) return dialect.number(number, place)
    return place(value === null ? null : String(value))
  }
  const places = new Map<string, string>()
  const once = (parameter: string): string => {
    const known = dialect.shares ? places.get(parameter) : undefined
    const written = known ?? placeOf(given.get(parameter) ?? null)
    places.set(parameter, written)
    return written
  }
  return { text: parts.map((part) => (typeof part === 'string' ? part : once(part.parameter))).join(''), values, isWritten: true }
}

/** Refuses an answer in which nobody knows which column is which. */
export function checkNames(names: readonly string[]): void {
  if (names.includes('')) throw new SqlFailure('refused', 'bad_query', 'A column of the query has no name. Give it the name of a field of the output with "as".')
  const twice = names.find((name, index) => names.indexOf(name) !== index)
  if (twice !== undefined) throw new SqlFailure('refused', 'bad_query', `Two columns of the query have the name "${twice}".`)
}
