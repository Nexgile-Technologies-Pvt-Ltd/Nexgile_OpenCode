/**
 * Works out a number with one meaning. The database gives the value of each function of the formula, and what stands between them is worked out
 * here with fractions, so that the same formula gives the same number for every database.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import type { CheckedNumber } from '@nexgile/agent-spec/meanings'
import { by, exactOf, minus, plus, times, type Exact } from './exact.ts'
import { refusedForNumber } from './hidden.ts'
import type { QuestionSql } from './sql.ts'
import { NotWritten, RowsWriter, type AskedRows, type Asking } from './write.ts'

/** One value for each function of a formula, or null where there is none: the average of no rows. */
export type FormulaValues = readonly (string | null)[]

export interface WrittenFormula {
  /** The expressions that the query has to give, in this order. */
  columns: string[]
  /** What the formula makes of their values. Null: there is no number, as when something is divided by zero. */
  read(values: FormulaValues): Exact | null
}

type Read = (values: FormulaValues) => Exact | null

/** Writes the functions of a formula. They stand in the query in the order in which they come here. */
export function writeFormula(sql: QuestionSql, writer: RowsWriter, formula: Expr): WrittenFormula {
  const columns: string[] = []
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
  const called = ({ name, args }: Extract<Expr, { kind: 'call' }>): Read => {
    const condition = name === 'count' ? args[0] : args[1]
    // only the rows that fit have a value then
    const only = (write: () => string): string => {
      if (!condition) return write()
      const when = writer.condition(condition)
      return `case when ${when} then ${write()} end`
    }
    switch (name) {
      case 'count': return value(condition ? sql.count(only(() => '1')) : sql.count('*'))
      case 'sum': return value(`coalesce(sum(${only(() => writer.number(args[0]!))}), 0)`)
      case 'min':
      case 'max': return value(`${name}(${only(() => writer.number(args[0]!))})`)
      case 'average': {
        const sum = value(`sum(${only(() => writer.number(args[0]!))})`)
        return both(sum, value(sql.count(only(() => writer.number(args[0]!)))), by)
      }
      case 'count_different': {
        const column = args[0]!
        if (column.kind !== 'reference' || column.reference.root !== 'row') throw new NotWritten('Different values are counted of one column.')
        const { path } = column.reference
        return value(sql.count(`distinct ${only(() => writer.counted(path[0]!))}`))
      }
      default: throw new NotWritten(`"${name}" is no function of a formula.`)
    }
  }
  return { columns, read: outside(formula) }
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
  const { columns, read } = writeFormula(sql, writer, number.formula)
  const conditions = [
    ...(number.where ? [writer.condition(number.where)] : []),
    ...(days ? [writer.between(days.of, days.from, days.to)] : []),
    ...(known && number.knownWhere ? [writer.condition(number.knownWhere)] : []),
  ]
  const names = columns.map((_, index) => `n${index}`)
  return {
    text: `select ${columns.map((column, index) => `${column} as ${sql.quoted(names[index]!)}`).join(', ')} from ${writer.from()}${conditions.length > 0 ? ` where ${conditions.join(' and ')}` : ''}`,
    values: writer.values, columns: names, read,
  }
}
