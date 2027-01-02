/**
 * ACR-5 (#2460): only the rows that whoever asks may see. Our program writes the condition into the list that stands in the place of the table (check.ts), below
 * everything that the statement says, so no "or", no "union" and no question inside comes to a row beside it.
 *
 * Nothing outside of the list touches one of the other rows, not even by the error that a value in it would make ("divided by zero" says that there is a zero):
 *
 * - PostgreSQL works out a list with an `offset` before it looks at what stands around it, and SQL Server one with a `top`;
 * - for the others each column of another row is NULL already in the list, whatever the warehouse looks at first. Salesforce, SAP, ServiceNow and Dynamics are asked for the rows
 *   of the person alone, where they can find them by the column.
 *
 * That makes a list slow where the statement itself wants few rows, because the warehouse cannot use its condition to find them. So the plain conditions of the
 * statement (a column beside values that are written there) stand in the list once more (`copiesOf`). They can only leave out rows that the statement leaves out.
 */
import { writtenType } from '@nexgile/agent-ontology/from-sql'
import { isDataApp } from '@nexgile/platform-client'
import { wide, type SystemKind, type Writing } from './systems.ts'

export interface OnlyRows {
  /** The column that says whose row it is, and the values of it that whoever asks gets. Null: the database itself leaves the other rows out. */
  column: { name: string; type: string; values: readonly string[]; /** An address is the same in capitals. */ anyCase: boolean } | null
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Part = { [key: string]: Json }
const isPart = (value: Json | undefined): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value)
const low = (name: string): string => name.toLowerCase()

/** How the table is called in its own list. With it in front, a column that is not there any more is never taken from a table around the list. */
export const ROWS = 'nx_rows'

// --- what a column holds ---

export type Family = 'text' | 'number' | 'time' | 'other'
const TEXT = /^(?:text|string|varchar|nvarchar|char|nchar|bpchar|character|character varying|name|citext)$/
const NUMBER = /^(?:int|integer|int[248]|int64|bigint|smallint|tinyint|byteint|number|numeric|bignumeric|decimal|dec|float|float[48]|float64|real|double|double precision|money|smallmoney|long|short|byte)$/
const TIME = /^(?:date|datetime2?|smalldatetime|datetimeoffset|timestamp(?:_?ntz|_?ltz|_?tz)?|timestamp(?: with(?:out)? time zone)?)$/
/** Holds several values or none that can be written down, so it says of no row whose it is. */
const MANY = /json|variant|object|array|struct|map|record|super|geo|bytea|binary|bytes|varbyte|image|blob|xml|vector|sketch|\[\]|<|row\b/

const plainType = (type: string): string => low(type).replace(/\([^()]*\)/g, '').replace(/\s+/g, ' ').trim()
/** ACR-8: by what the field of such a system holds, whatever it is called there. */
const FAMILIES: Readonly<Record<string, Family>> = { text: 'text', integer: 'number', decimal: 'number', date: 'time', moment: 'time' }
export function familyOf(system: SystemKind, type: string): Family {
  if (isDataApp(system)) return FAMILIES[writtenType(type, system).kind] ?? 'other'
  const plain = plainType(type)
  // these two cannot be compared there
  if (system === 'sqlserver' && /^n?text$/.test(plain)) return 'other'
  return TEXT.test(plain) ? 'text' : NUMBER.test(plain) ? 'number' : TIME.test(plain) ? 'time' : 'other'
}
/** Whether a column with this type can say whose row it is. */
export const canSayWhose = (type: string): boolean => /^enum\((?:.|\s)*\)$/i.test(type) || !MANY.test(low(type))

// --- the condition ---

/** An address is the same in capitals. Only the plain letters: one that merely looks like another is another one. */
export const sameAddress = (address: string): string => address.replace(/[A-Z]/g, low)

/** `literal`: how a text stands in the statement. Null: every row that the database gives. */
function conditionOf({ column }: OnlyRows, system: SystemKind, writing: Writing, literal: (text: string) => string): string | null {
  if (!column) return null
  const values = [...new Set(column.values.map((value) => (column.anyCase ? sameAddress(value) : value)))].sort()
  if (values.length === 0) return '1 = 0'
  const name = `${ROWS}.${writing.quoted(column.name)}`
  const isText = familyOf(system, column.type) === 'text' && plainType(column.type) !== 'citext'
  const text = isText ? name : writing.asText(name)
  // without the N, letters that are not in the code page of the database become other ones
  const isWide = system === 'sqlserver' && (!isText || low(column.type).startsWith('n') || values.some((value) => /[^\x20-\x7e]/.test(value)))
  const list = `(${values.map((value) => (isWide ? wide(literal(value)) : literal(value))).join(', ')})`
  if (system !== 'sqlserver') return `${column.anyCase ? `lower(${text})` : text} IN ${list}`
  // there "north" and "North" are the same to most databases, and to us they are not. The first half can use an index
  const exactly = (of: string): string => `${of} COLLATE Latin1_General_100_BIN2 IN ${list}`
  return column.anyCase ? exactly(`lower(${text})`) : `${text} IN ${list} AND ${exactly(text)}`
}

/** One column of the list: how it is worked out from the table, and its name. */
export interface Listed { by: string; as: string | null }

/** The list of the rows. `copies`: conditions of the statement that stand in it once more. */
export function listOfRows(from: string, listed: readonly Listed[], rows: OnlyRows, system: SystemKind, writing: Writing, literal: (text: string) => string, copies: readonly string[]): string {
  const condition = conditionOf(rows, system, writing, literal)
  const isEach = condition !== null && system !== 'postgresql' && system !== 'sqlserver'
  const columns = listed.map(({ by, as }) => (isEach && as !== null ? `CASE WHEN ${condition} THEN ${by} END AS ${as}` : as === null || by === `${ROWS}.${as}` ? by : `${by} AS ${as}`))
  const where = [condition, ...copies].filter((one) => one !== null).map((one) => `(${one})`).join(' AND ')
  return `SELECT ${system === 'sqlserver' ? 'TOP (9223372036854775807) ' : ''}${columns.join(', ')} FROM ${from} AS ${ROWS}${where === '' ? '' : ` WHERE ${where}`}${system === 'postgresql' ? ' OFFSET 0' : ''}`
}

// --- the conditions of the statement ---

/** A table as its columns are known: of those in `hidden` the statement sees something else than what stands there. */
export interface Columns {
  columns: readonly string[]
  hidden: ReadonlyMap<string, unknown>
  types?: ReadonlyMap<string, string>
}

const COMPARES: Readonly<Record<string, string>> = { Eq: '=', Lt: '<', Gt: '>', LtEq: '<=', GtEq: '>=' }
const TURNED: Readonly<Record<string, string>> = { Eq: '=', Lt: '>', Gt: '<', LtEq: '>=', GtEq: '<=' }

/** A value that is written there, and the kind of columns that it can stand beside without an error. */
function literalIn(part: Json | undefined): { sql: string; families: readonly Family[] } | null {
  if (!isPart(part)) return null
  if (isPart(part.UnaryOp) && part.UnaryOp.op === 'Minus') {
    const of = literalIn(part.UnaryOp.expr)
    return of && /^\d/.test(of.sql) ? { ...of, sql: `-${of.sql}` } : null
  }
  const mark = (value: Json | undefined): string | null => {
    const said = isPart(value) && isPart(value.value) ? value.value.SingleQuotedString : undefined
    return typeof said === 'string' && /^nx_text_\d+$/.test(said) ? `'${said}'` : null
  }
  if (isPart(part.TypedString) && typeof part.TypedString.data_type === 'string' && part.TypedString.data_type === 'Date' && part.TypedString.uses_odbc_syntax !== true) {
    const text = mark(part.TypedString.value)
    return text === null ? null : { sql: `DATE ${text}`, families: ['time'] }
  }
  if (!isPart(part.Value) || !isPart(part.Value.value)) return null
  const { Number: number } = part.Value.value
  if (Array.isArray(number)) return typeof number[0] === 'string' && /^\d+(?:\.\d+)?$/.test(number[0]) && number[1] === false ? { sql: number[0], families: ['number'] } : null
  const text = mark(part.Value as Json)
  return text === null ? null : { sql: text, families: ['text', 'time'] }
}

/** The parts of a condition that all have to hold. */
function allOf(part: Json): Json[] {
  if (isPart(part) && isPart(part.BinaryOp) && part.BinaryOp.op === 'And') return [...allOf(part.BinaryOp.left!), ...allOf(part.BinaryOp.right!)]
  return isPart(part) && isPart(part.Nested) ? allOf(part.Nested) : [part]
}

/**
 * What of the condition of a statement can stand in the list of a table too. `as`: how the statement calls the table. `isAlone`: it reads no other one, so a column without
 * a table in front is of this one.
 */
export function copiesOf(condition: Json, { columns, hidden, types }: Columns, as: string, isAlone: boolean, system: SystemKind, writing: Writing): string[] {
  const nameIn = (part: Json | undefined): { sql: string; family: Family } | null => {
    if (!isPart(part)) return null
    const idents = (Array.isArray(part.CompoundIdentifier) ? part.CompoundIdentifier : isAlone && isPart(part.Identifier) ? [part.Identifier] : []) as unknown as Array<{ value: string }>
    if (idents.length === 0 || idents.length > 2 || (idents.length === 2 && low(idents[0]!.value) !== low(as))) return null
    const same = columns.filter((name) => low(name) === low(idents.at(-1)!.value))
    // two names that differ only in capitals: which one it is the warehouse says
    if (same.length !== 1 || hidden.has(same[0]!)) return null
    return { sql: `${ROWS}.${writing.quoted(same[0]!)}`, family: familyOf(system, types?.get(same[0]!) ?? '') }
  }
  const beside = (name: Json | undefined, literals: ReadonlyArray<Json | undefined>, sql: (name: string, literals: string[]) => string): string | null => {
    const column = nameIn(name)
    const said = literals.map(literalIn)
    return column !== null && said.length > 0 && said.every((one) => one !== null && one.families.includes(column.family)) ? sql(column.sql, said.map((one) => one!.sql)) : null
  }
  const copies = allOf(condition).map((part) => {
    if (!isPart(part)) return null
    const { BinaryOp: two, Between: between, In: among } = part
    if (isPart(two) && typeof two.op === 'string' && COMPARES[two.op]) {
      return beside(two.left, [two.right], (name, [value]) => `${name} ${COMPARES[two.op as string]} ${value}`) ?? beside(two.right, [two.left], (name, [value]) => `${name} ${TURNED[two.op as string]} ${value}`)
    }
    if (isPart(between) && between.negated === false) return beside(between.expr, [between.low, between.high], (name, [from, to]) => `${name} BETWEEN ${from} AND ${to}`)
    if (isPart(among) && among.negated === false && isPart(among.target) && Array.isArray(among.target.List)) return beside(among.expr, among.target.List, (name, values) => `${name} IN (${values.join(', ')})`)
    return null
  })
  return [...new Set(copies.filter((one) => one !== null))].slice(0, 20)
}

/** Joins that leave out nothing more when one of their tables has fewer rows, as long as the condition behind them leaves those rows out too. */
const PLAIN_JOINS: ReadonlySet<string> = new Set(['Inner', 'Join', 'Left', 'LeftOuter', 'Right', 'RightOuter', 'FullOuter', 'CrossJoin'])
/** The condition of a statement, where a copy of it is right for each of its tables. */
export function conditionToCopy({ from, selection, connect_by: byItself, lateral_views: views, prewhere }: Part): Json {
  const isPlain = (joins: Json | undefined): boolean => Array.isArray(joins) && joins.every((join) => isPart(join) && PLAIN_JOINS.has(typeof join.join_operator === 'string' ? join.join_operator : Object.keys(join.join_operator as Part)[0]!) && isTable(join.relation))
  const isTable = (relation: Json | undefined): boolean => isPart(relation) && ('Table' in relation || 'Derived' in relation || 'UNNEST' in relation)
  const isEmpty = (part: Json | undefined): boolean => part === undefined || part === null || (Array.isArray(part) && part.length === 0)
  return isPart(selection) && isEmpty(byItself) && isEmpty(views) && isEmpty(prewhere) && (from as Part[]).every((one) => isTable(one.relation) && isPlain(one.joins)) ? selection : null
}

// --- the proof ---

/**
 * A list of rows, read again, without the copies behind its own condition. Each of them has to be a column that is shown beside values that are written there, and has to stand
 * behind an "and"; otherwise the list stays as it is, and is not one of ours.
 */
export function withoutCopies(list: Part, { columns, hidden }: Columns, hasCondition: boolean): Part {
  const select = isPart(list.body) && isPart(list.body.Select) ? list.body.Select : null
  if (!select || !isPart(select.selection)) return list
  const isColumn = (part: Json | undefined): boolean => {
    const idents = isPart(part) && Array.isArray(part.CompoundIdentifier) ? (part.CompoundIdentifier as unknown as Array<{ value: string }>) : []
    return idents.length === 2 && idents[0]!.value === ROWS && columns.includes(idents[1]!.value) && !hidden.has(idents[1]!.value)
  }
  const isValue = (part: Json | undefined): boolean => {
    if (!isPart(part)) return false
    if (isPart(part.UnaryOp)) return part.UnaryOp.op === 'Minus' && isValue(part.UnaryOp.expr)
    if (isPart(part.TypedString)) return true
    return isPart(part.Value)
  }
  const isCopy = (part: Json): boolean => {
    if (!isPart(part) || !isPart(part.Nested)) return false
    const { BinaryOp: two, Between: between, In: among } = part.Nested
    if (isPart(two)) return typeof two.op === 'string' && two.op in COMPARES && isColumn(two.left) && isValue(two.right)
    if (isPart(between)) return between.negated === false && isColumn(between.expr) && isValue(between.low) && isValue(between.high)
    return isPart(among) && among.negated === false && isColumn(among.expr) && isPart(among.target) && Array.isArray(among.target.List) && among.target.List.every(isValue)
  }
  let left: Json = select.selection
  while (isPart(left) && isPart(left.BinaryOp) && left.BinaryOp.op === 'And' && isCopy(left.BinaryOp.right!)) left = left.BinaryOp.left!
  return { ...list, body: { Select: { ...select, selection: !hasCondition && isCopy(left) ? null : left } } }
}
