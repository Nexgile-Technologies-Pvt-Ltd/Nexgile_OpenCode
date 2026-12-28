/**
 * Writes the query of a question for one database (DAT-5, docs/agents/questions.md), from the tree that `checkQuestion` of `@nexgile/agent-spec/asked` gives.
 * No word of the model stands in it: the tables and columns are those of the map, texts go beside the query, and days and numbers are put together from
 * their digits.
 *
 * It has two parts, one in the other. The inner one takes the rows that the person may see and that the question asks for, and works out what each of
 * them has. The outer one makes the lines of the answer. So no text has two places, and every database groups by a column with a name.
 */
import { FIRST_MONDAY, type CheckedColumn, type CheckedKey, type CheckedQuestion, type DayPart } from '@nexgile/agent-spec/asked'
import { parseDay, writeDay, type Expr } from '@nexgile/agent-spec/expr'
import { columnsIn } from '@nexgile/agent-spec/meanings'
import { daysLeft } from './days-left.ts'
import { by, exactOf, minus, plus, times, written, writtenWith, type Exact } from './exact.ts'
import type { QuestionSql } from './sql.ts'
import { NotWritten, RowsWriter, type AskedRows, type Asking } from './write.ts'

export interface QuestionTable extends AskedRows {
  /** Which rows the person sees, with the names of the table alone. Null: every row. */
  seen: Expr | null
}

export interface WrittenQuestion {
  /** Texts of the query, and between them the number of a value, counted from 0. */
  parts: Array<string | number>
  values: string[]
  /** The names of the columns that come back. */
  names: string[]
  /** A line of the answer, one value for each column of the question. Null: there is none. */
  read(cells: ReadonlyArray<string | null>): Array<string | null>
}

const MARK = '\u0001'
const FIRST = parseDay(FIRST_MONDAY)!
const pad = (value: number, digits = 2): string => String(value).padStart(digits, '0')

export function writeQuestion(sql: QuestionSql, question: CheckedQuestion, tables: ReadonlyMap<string, QuestionTable>, asking: Asking): WrittenQuestion {
  // where a value stands is only known when the whole query is there
  const marked: QuestionSql = { ...sql, place: (at) => `${MARK}${at - 1}${MARK}` }
  const values: string[] = []
  const rows = new RowsWriter(marked, tables, { ...asking, daysOf: (path) => daysLeft(question.where, path) }, values)
  const names = new Names()

  const keys = question.keys.map((key) => names.add(nameOf(key)))
  const inner = question.keys.map((key, at) => `${keyOf(rows, key)} as ${sql.quoted(keys[at]!)}`)
  const functions = new Functions(marked, rows, names, inner)

  const seen = (as: string): string[] => {
    const table = tables.get(as)!
    return table.seen === null ? [] : [new RowsWriter(marked, table, asking, values).condition(table.seen)]
  }
  const asks = question.columns.map((column) => ('key' in column.from ? null : functions.formula(column.from.formula)))
  const having = question.having === null ? null : functions.condition(question.having, true)
  const order = question.order.map(({ by: what, isDescending }) => ({ ...('key' in what ? { sql: `r.${sql.quoted(keys[what.key]!)}`, mayBeEmpty: true } : functions.written(what.formula)), isDescending }))
  if (inner.length === 0) inner.push(`1 as ${sql.quoted(names.add('line'))}`)

  const from = question.tables.map(({ as, isOptional, on }) => {
    if (on === null) return `from ${rows.from(as)}`
    const conditions = [...on.pairs.map(([own, other]) => rows.joined(own, other)), ...(on.only ? [rows.condition(on.only)] : []), ...seen(as)]
    return `${isOptional ? 'left join' : 'join'} ${rows.from(as)} on ${conditions.join(' and ')}`
  })
  const conditions = [...seen(question.tables[0]!.as), ...(question.where ? [rows.condition(question.where)] : [])]

  // each column of the answer, and those of a formula that is worked out here
  const outer: string[] = []
  const back: string[] = []
  const place = (text: string, name: string): number => { const own = back.length; outer.push(`${text} as ${sql.quoted(name)}`); back.push(name); return own }
  const placed = new Map<number, number>()
  const readers = question.columns.map((column, at) => {
    const { from: source } = column
    if ('key' in source) {
      const key = question.keys[source.key]!
      const value = `r.${sql.quoted(keys[source.key]!)}`
      const own = placed.get(source.key) ?? place(isNumber(key, column) ? sql.written(value) : value, keys[source.key]!)
      placed.set(source.key, own)
      return (cells: ReadonlyArray<string | null>) => keyRead(key, column, cells[own] ?? null)
    }
    const { uses, read } = asks[at]!
    return (cells: ReadonlyArray<string | null>) => numberRead(column, read((value) => cells[functionPlaces.get(value)!] ?? null), uses.isDivided)
  })
  const functionPlaces = new Map<number, number>()
  for (const { uses } of asks.filter((one) => one !== null)) for (const at of uses.functions) if (!functionPlaces.has(at)) functionPlaces.set(at, place(sql.written(functions.all[at]!.sql), functions.all[at]!.name))

  const lines = [
    `select ${outer.join(', ')}`,
    'from (',
    `  select ${inner.join(', ')}`,
    ...from.map((line) => `  ${line}`),
    ...(conditions.length > 0 ? [`  where ${conditions.join('\n    and ')}`] : []),
    ') r',
    ...(question.isGrouped && keys.length > 0 ? [`group by ${keys.map((name) => `r.${sql.quoted(name)}`).join(', ')}`] : []),
    ...(having === null ? [] : [`having ${having}`]),
  ]
  // one line has no order
  const isMany = !question.isGrouped || keys.length > 0
  const ordered = [...order, ...(isMany && question.isGrouped ? keys.map((name) => ({ sql: `r.${sql.quoted(name)}`, mayBeEmpty: true, isDescending: false })) : [])].filter((one, at, all) => all.findIndex((other) => other.sql === one.sql) === at)
  if (isMany) {
    if (ordered.length > 0) lines.push(`order by ${ordered.map((one) => `${one.mayBeEmpty ? `case when ${one.sql} is null then 1 else 0 end, ` : ''}${one.sql}${one.isDescending ? ' desc' : ''}`).join(', ')}`)
    // one more, so that somebody notices that there are others
    lines.push(sql.limited(ordered.length > 0 ? '' : sql.anyOrder, question.limit + 1).trim())
  }
  const parts = lines.join('\n').split(MARK).map((part, at) => (at % 2 === 0 ? part : Number(part)))
  return { parts, values, names: back, read: (cells) => readers.map((read) => read(cells)) }
}

/** Names that every database takes, each of them once. */
class Names {
  private readonly taken = new Set<string>()

  add(wanted: string): string {
    const base = wanted.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[_0-9]+/, '').slice(0, 30) || 'value'
    let name = base
    for (let at = 2; this.taken.has(name); at++) name = `${base}_${at}`
    this.taken.add(name)
    return name
  }
}
const lastOf = (path: string): string => path.slice(path.indexOf('.') + 1)
const nameOf = (key: CheckedKey): string => (key.kind === 'field' ? lastOf(key.field) : key.kind === 'part' ? (key.part === 'day' ? lastOf(key.field) : key.part) : key.kind === 'choice' ? 'choice' : 'value')

function keyOf(rows: RowsWriter, key: CheckedKey): string {
  switch (key.kind) {
    case 'field': return rows.isTime(key.field) ? rows.minutes(key.field) : rows.shown(key.field)
    case 'part': return rows.part(key.field, key.part)
    case 'number': return rows.number(key.expr)
    // only the number of the group: its name is a text that the model wrote
    default: return `case ${key.cases.map(({ when }, at) => `when ${rows.condition(when)} then ${at}`).join(' ')} else ${key.cases.length} end`
  }
}

/** A number goes as a text with all its digits: some drivers would make one with fifteen of them. */
const isNumber = (key: CheckedKey, { kind }: CheckedColumn): boolean => key.kind !== 'field' || kind !== 'text'

type Read = (value: (at: number) => string | null) => Exact | null
interface Uses {
  functions: Set<number>
  isDivided: boolean
}
interface Outer {
  sql: string
  mayBeEmpty: boolean
}

/** The functions of the formulas, each of them once, with what it takes of each row. */
class Functions {
  readonly all: Array<{ sql: string; name: string; mayBeEmpty: boolean }> = []
  private readonly known = new Map<string, number>()
  private readonly sql: QuestionSql
  private readonly rows: RowsWriter
  private readonly names: Names
  private readonly inner: string[]
  private readonly taken = new Map<string, string>()

  constructor(sql: QuestionSql, rows: RowsWriter, names: Names, inner: string[]) {
    this.sql = sql
    this.rows = rows
    this.names = names
    this.inner = inner
  }

  /** What one of them takes of each row, as a column of the inner query. */
  private value(name: string, key: unknown, write: () => string): string {
    const same = bare([name, key])
    const known = this.taken.get(same)
    if (known !== undefined) return known
    const own = this.names.add(name)
    this.inner.push(`${write()} as ${this.sql.quoted(own)}`)
    const made = `r.${this.sql.quoted(own)}`
    this.taken.set(same, made)
    return made
  }

  private add(kind: 'sum' | 'min' | 'max' | 'count' | 'count_different', of: Expr | undefined, when: Expr | undefined): number {
    const same = bare([kind, of, when])
    const before = this.known.get(same)
    if (before !== undefined) return before
    const name = of ? lastOf(columnsIn(of)[0] ?? 'value') : 'line'
    const only = (write: () => string): string => (when ? `case when ${this.rows.condition(when)} then ${write()} end` : write())
    const [text, mayBeEmpty] = ((): [string, boolean] => {
      if (kind === 'count') return [this.sql.count(of || when ? this.value(name, [of, when], () => only(() => (of ? this.rows.number(of) : '1'))) : '*'), false]
      if (kind === 'count_different') return [this.sql.count(`distinct ${this.value(`different_${name}`, [of, when], () => only(() => this.rows.counted(columnsIn(of!)[0]!)))}`), false]
      const value = this.value(name, [of, when], () => only(() => this.rows.number(of!)))
      return kind === 'sum' ? [`coalesce(sum(${value}), 0)`, false] : [`${kind}(${value})`, true]
    })()
    const at = this.all.push({ sql: text, name: this.names.add(kind === 'count' || kind === 'count_different' ? 'count' : `${kind}_${name}`), mayBeEmpty }) - 1
    this.known.set(same, at)
    return at
  }

  /** The functions of a formula, and what stands between them, worked out with fractions so that each database gives the same number. */
  formula(expr: Expr): { uses: Uses; read: Read } {
    const uses: Uses = { functions: new Set(), isDivided: false }
    const work = { '+': plus, '-': minus, '*': times, '/': by }
    const one = (at: number): Read => { uses.functions.add(at); return (value) => { const text = value(at); return text === null ? null : exactOf(text) } }
    const both = (left: Read, right: Read, how: (a: Exact, b: Exact) => Exact | null): Read => (value) => { const [a, b] = [left(value), right(value)]; return a && b && how(a, b) }
    const read = (of: Expr): Read => {
      switch (of.kind) {
        case 'literal': { const number = exactOf(String(of.value)); return () => number }
        case 'minus': { const inside = read(of.of); return (value) => { const found = inside(value); return found && { ...found, over: -found.over } } }
        case 'math': if (of.op === '/') uses.isDivided = true; return both(read(of.left), read(of.right), work[of.op])
        case 'call': {
          const { kind, value, when } = partsOf(of)
          if (kind !== 'average') return one(this.add(kind, value, when))
          uses.isDivided = true
          return both(one(this.add('sum', value, when)), one(this.add('count', value, when)), by)
        }
        default: throw new NotWritten('A formula is made of functions and numbers.')
      }
    }
    return { uses, read: read(expr) }
  }

  /** The same in the words of the database, for an order and for HAVING. */
  written(expr: Expr): Outer {
    switch (expr.kind) {
      case 'literal': {
        if (!/^-?\d{1,30}(?:\.\d{1,30})?$/.test(String(expr.value))) throw new NotWritten('This is no number.')
        return { sql: String(expr.value).startsWith('-') ? `(${String(expr.value)})` : String(expr.value), mayBeEmpty: false }
      }
      case 'minus': { const of = this.written(expr.of); return { ...of, sql: `(-(${of.sql}))` } }
      case 'math': {
        const [left, right] = [this.written(expr.left), this.written(expr.right)]
        return { sql: expr.op === '/' ? `(${this.sql.divided(`(${left.sql})`, `(${right.sql})`)})` : `(${left.sql} ${expr.op} ${right.sql})`, mayBeEmpty: expr.op === '/' || left.mayBeEmpty || right.mayBeEmpty }
      }
      case 'call': {
        const { kind, value, when } = partsOf(expr)
        if (kind !== 'average') return this.all[this.add(kind, value, when)]!
        return { sql: `(${this.sql.divided(this.all[this.add('sum', value, when)]!.sql, this.all[this.add('count', value, when)]!.sql)})`, mayBeEmpty: true }
      }
      default: throw new NotWritten('A formula is made of functions and numbers.')
    }
  }

  /** A comparison of formulas. As in the rows, what is empty fits nothing but "not". */
  condition(expr: Expr, wanted: boolean): string {
    switch (expr.kind) {
      case 'not': return this.condition(expr.of, !wanted)
      case 'logic': return `(${this.condition(expr.left, wanted)} ${(expr.op === 'and') === wanted ? 'and' : 'or'} ${this.condition(expr.right, wanted)})`
      case 'compare': {
        if (expr.op === '!=') return this.condition({ ...expr, op: '==' }, !wanted)
        const [left, right] = [this.written(expr.left), this.written(expr.right)]
        const text = `${left.sql} ${expr.op === '==' ? '=' : expr.op} ${right.sql}`
        return wanted ? text : `(${[...[left, right].filter(({ mayBeEmpty }) => mayBeEmpty).map(({ sql }) => `${sql} is null`), `not (${text})`].join(' or ')})`
      }
      default: throw new NotWritten('HAVING needs a comparison.')
    }
  }
}

function partsOf({ name, args }: Extract<Expr, { kind: 'call' }>): { kind: 'sum' | 'average' | 'min' | 'max' | 'count' | 'count_different'; value: Expr | undefined; when: Expr | undefined } {
  if (name === 'count') return { kind: name, value: undefined, when: args[0] }
  if (name === 'sum' || name === 'average' || name === 'min' || name === 'max' || name === 'count_different') return { kind: name, value: args[0], when: args[1] }
  throw new NotWritten(`"${name}" is no function of a formula.`)
}
const bare = (value: unknown): string => JSON.stringify(value, (key, inside: unknown) => (key === 'from' || key === 'to' ? undefined : inside))

// what comes back

function wholeIn(cell: string): number {
  const exact = exactOf(cell)
  if (!exact || exact.over % exact.under !== 0n) throw new NotWritten('The database gave no whole number where one was asked for.')
  return Number(exact.over / exact.under)
}

/** The word of a day or of a part of it: `2026-03`, `2026-Q1`, `2026-W05`. */
export function partRead(part: DayPart, number: number): string {
  switch (part) {
    case 'year': return pad(number, 4)
    case 'quarter': return `${pad(Math.floor(number / 4), 4)}-Q${(number % 4) + 1}`
    case 'month': return `${pad(Math.floor(number / 12), 4)}-${pad((number % 12) + 1)}`
    case 'week': {
      const monday = FIRST + number * 7
      // the year of a week is that of its Thursday
      const year = Number(writeDay(monday + 3).slice(0, 4))
      const first = parseDay(`${pad(year, 4)}-01-04`)!
      return `${pad(year, 4)}-W${pad(Math.floor((monday - (first - ((((first - FIRST) % 7) + 7) % 7))) / 7) + 1)}`
    }
    case 'day': return writeDay(FIRST + number)
    default: return String(number)
  }
}

function keyRead(key: CheckedKey, column: CheckedColumn, cell: string | null): string | null {
  if (cell === null) return null
  switch (key.kind) {
    case 'part': return partRead(key.part, wholeIn(cell))
    case 'choice': return key.cases[wholeIn(cell)]?.then ?? key.otherwise
    case 'number': return numberRead(column, exactOf(cell), column.kind !== 'whole')
    default: {
      if (column.kind === 'text') return cell === '' ? null : cell
      if (column.kind === 'flag') return wholeIn(cell) === 0 ? 'false' : 'true'
      if (column.kind === 'time') { const minutes = wholeIn(cell); const day = Math.floor(minutes / 1440); return `${writeDay(FIRST + day)} ${pad(Math.floor((minutes - day * 1440) / 60))}:${pad((minutes - day * 1440) % 60)}` }
      return numberRead(column, exactOf(cell), false)
    }
  }
}

/** More digits than somebody reads come from a division alone. */
function numberRead({ digits, kind, unit }: CheckedColumn, value: Exact | null, isDivided: boolean): string | null {
  if (value === null) return null
  if (kind === 'day') return writeDay(FIRST + Number(value.over / value.under))
  if (digits !== null) return writtenWith(value, digits)
  return isDivided ? writtenWith(value, /^[A-Z]{3}$/.test(unit ?? '') ? 2 : 4).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : written(value, 10)
}
