/**
 * Works out a number with one meaning. The database gives the value of each function of the formula, and what stands between them is worked out
 * here with fractions, so that the same formula gives the same number for every database.
 */
import { type Expr, parseExact } from '@nexgile/agent-spec/expr'
import { type CheckedNumber, hasPlace } from '@nexgile/agent-spec/meanings'
import { by, exactOf, minus, plus, times, type Exact } from './exact.ts'
import { refusedForNumber } from './hidden.ts'
import type { QuestionSql } from './sql.ts'
import { NotWritten, RowsWriter, type AskedRows, type Asking } from './write.ts'

/** One value for each function of a formula, or null where there is none: the average of no rows. */
export type FormulaValues = readonly (string | null)[]

export interface WrittenFormula {
  /** The expressions that the query has to give, in this order. */
  columns: string[]
  /** What its functions take of each row, when a place among all of them is wanted. Its expressions are about these then, and `withPlaces` puts the query around them. */
  inner: InnerRows | null
  /** What the formula makes of their values. Null: there is no number, as when something is divided by zero. */
  read(values: FormulaValues): Exact | null
}

type Read = (values: FormulaValues) => Exact | null

/** `taken`: what the rows give, by its name. `places`: of which of them the places are needed. */
interface InnerRows { taken: Array<{ name: string; sql: string }>; places: string[] }
/** The rows with the place that each value has among the others, and how many there are. What is empty has none, and comes behind them. */
function withPlaces(sql: QuestionSql, { taken, places }: InnerRows, rows: string): string {
  const columns = places.flatMap((name) => { const value = `a.${sql.quoted(name)}`; return [`row_number() over (order by case when ${value} is null then 1 else 0 end, ${value}) as ${sql.quoted(placeOf(name))}`, `${sql.count(value)} over () as ${sql.quoted(allOf(name))}`] })
  return `(select a.*, ${columns.join(', ')} from (select ${taken.map(({ name, sql: text }) => `${text} as ${sql.quoted(name)}`).join(', ')} ${rows}) a) b`
}
const placeOf = (name: string): string => `${name}_place`
const allOf = (name: string): string => `${name}_all`

/**
 * Writes the functions of a formula. They stand in the query in the order in which they come here. The one in the middle is found by the places of the rows: no function of a database for it is asked,
 * because one of them has none, and two of them round.
 */
export function writeFormula(sql: QuestionSql, writer: RowsWriter, formula: Expr): WrittenFormula {
  const columns: string[] = []
  const inner: InnerRows | null = hasPlace(formula) ? { taken: [], places: [] } : null
  const known = new Map<string, string>()
  /** What a function takes of each row: in its place, or as a column of the rows inside, where each of them stands once. */
  const taken = (key: unknown, write: () => string): string => (inner === null ? write() : `b.${sql.quoted(nameOf(inner, key, write))}`)
  const nameOf = (rows: InnerRows, key: unknown, write: () => string): string => {
    const shape = JSON.stringify(key, (name, one: unknown) => (name === 'from' || name === 'to' ? undefined : one))
    const before = known.get(shape)
    if (before !== undefined) return before
    const name = `v${rows.taken.length}`
    rows.taken.push({ name, sql: write() })
    known.set(shape, name)
    return name
  }
  const value = (text: string): Read => {
    const at = columns.push(sql.written(text)) - 1
    return (values) => { const found = values[at]; return found === null || found === undefined ? null : exactOf(found) }
  }
  const both = (left: Read, right: Read, work: (a: Exact, b: Exact) => Exact | null): Read => (values) => {
    const [a, b] = [left(values), right(values)]
    return a && b && work(a, b)
  }
  const work = { '+': plus, '-': minus, '*': times, '/': by }

  const outside = (expr: Expr): Read => {
    switch (expr.kind) {
      case 'literal': { const number = exactOf(String(expr.value)); return () => number }
      case 'minus': { const of = outside(expr.of); return (values) => { const found = of(values); return found && { ...found, over: -found.over } } }
      case 'math': { const [left, right] = [outside(expr.left), outside(expr.right)]; return both(left, right, work[expr.op]) }
      case 'call': return called(expr)
      default: throw new NotWritten('A formula is made of functions and numbers.')
    }
  }
  const called = ({ name, args, share }: Extract<Expr, { kind: 'call' }>): Read => {
    const condition = name === 'count' ? args[0] : args[1]
    // only the rows that fit have a value then
    const only = (write: () => string): string => {
      if (!condition) return write()
      const when = writer.condition(condition)
      return `case when ${when} then ${write()} end`
    }
    const ofNumber = [[args[0], condition], () => only(() => writer.number(args[0]!))] as const
    const number = (): string => taken(...ofNumber)
    switch (name) {
      case 'count': return value(condition ? sql.count(taken(['count', condition], () => only(() => '1'))) : sql.count('*'))
      case 'sum': return value(`coalesce(sum(${number()}), 0)`)
      case 'min':
      case 'max': return value(`${name}(${number()})`)
      case 'average': {
        const sum = value(`sum(${number()})`)
        return both(sum, value(sql.count(number())), by)
      }
      // between two values it lies as far from the one to the other as the share does, like in `valueAt` of a question. In whole numbers: with a division the databases would not agree on the last digit
      case 'percentile': {
        const at = share && parseExact(share.at)
        if (!at || share.isOne || inner === null) throw new NotWritten('A percentile has lost its share.')
        const own = nameOf(inner, ...ofNumber)
        const of = `b.${sql.quoted(own)}`
        if (!inner.places.includes(own)) inner.places.push(own)
        const [before, place] = [`(b.${sql.quoted(placeOf(own))} - 1) * ${at.den}`, `(b.${sql.quoted(allOf(own))} - 1) * ${at.num}`]
        const [low, high, all] = [value(`max(case when ${of} is not null and ${before} <= ${place} then ${of} end)`), value(`min(case when ${of} is not null and ${before} >= ${place} then ${of} end)`), value(`max(b.${sql.quoted(allOf(own))})`)]
        return (values) => {
          const [one, other, many] = [low(values), high(values), all(values)]
          if (!one || !other || !many) return null
          const rest: Exact = { over: (many.over / many.under - 1n) * at.num % at.den, under: at.den }
          return plus(one, times(minus(other, one), rest))
        }
      }
      case 'count_different': {
        const column = args[0]!
        if (column.kind !== 'reference' || column.reference.root !== 'row') throw new NotWritten('Different values are counted of one column.')
        const { path } = column.reference
        return value(sql.count(`distinct ${taken(['different', path, condition], () => only(() => writer.counted(path[0]!)))}`))
      }
      default: throw new NotWritten(`"${name}" is no function of a formula.`)
    }
  }
  const read = outside(formula)
  return { columns, inner, read }
}

export interface NumberQuery {
  text: string
  /** The texts beside it, in the order of their places. */
  values: string[]
  /** Its columns: `n0`, `n1`, …. */
  columns: string[]
  read: WrittenFormula['read']
}

export interface NumberRows {
  /** Only these days, by the column `day` of the number. */
  days?: { of: string; from: string; to: string }
  /** Only the rows of the known answer. */
  known?: boolean
}

/** The query that gives the values of a number, over the rows that always count for it. `number`: without a mistake. */
export function writeNumber(sql: QuestionSql, rows: AskedRows, number: Pick<CheckedNumber, 'formula' | 'where' | 'knownWhere'>, asking: Asking, { days, known }: NumberRows = {}): NumberQuery {
  if (!number.formula) throw new NotWritten('The formula has a mistake.')
  const refused = refusedForNumber({ formula: number.formula, where: number.where, knownWhere: known ? number.knownWhere : null }, rows, days?.of)
  if (refused !== null) throw new NotWritten(refused)
  const writer = new RowsWriter(sql, rows, asking)
  const { columns, inner, read } = writeFormula(sql, writer, number.formula)
  const conditions = [
    ...(number.where ? [writer.condition(number.where)] : []),
    ...(days ? [writer.between(days.of, days.from, days.to)] : []),
    ...(known && number.knownWhere ? [writer.condition(number.knownWhere)] : []),
  ]
  const names = columns.map((_, index) => `n${index}`)
  const counted = `from ${writer.from()}${conditions.length > 0 ? ` where ${conditions.join(' and ')}` : ''}`
  return {
    text: `select ${columns.map((column, index) => `${column} as ${sql.quoted(names[index]!)}`).join(', ')} ${inner === null ? counted : `from ${withPlaces(sql, inner, counted)}`}`,
    values: writer.values, columns: names, read,
  }
}
