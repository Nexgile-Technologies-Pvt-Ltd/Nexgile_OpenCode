/** The numbers that a query gives, each with its formula, the rows that count and the day by which they count. */
import type { Expr } from '@nexgile/agent-spec/expr'
import { withWhere } from '../from-models/formula.ts'
import { laterBy, type Unit } from '../from-models/days.ts'
import { isDayKind, type Columns } from '../from-models/scope.ts'
import { all, bare, columnName, columnsOf, isYes, math, minus, partsOf, type ColumnName } from '../from-models/tree.ts'
import { Untold, type Note, type Why } from '../from-models/why.ts'
import type { Engine } from '../from-models/sql/rows.ts'
import { groupedBy, isSameColumn, type DayShown } from './days.ts'
import { isFixedDay, Level, Together, type NumberOut, type Out, type RatesFound, type Tables } from './level.ts'
import type { Query } from './read.ts'

/** Days that stand in the query itself: "in November 2026". They say when somebody asked, and are no part of the number. */
export interface Period { from?: string; to?: string }

export interface FoundNumber {
  formula: Expr
  where: Expr | null
  /** Every table whose columns are in it. */
  tables: string[]
  day: { column: ColumnName; unit: Unit | null; shown: DayShown | null } | null
  period: Period | null
  rates: RatesFound | null
  notes: Note[]
  /** Its parts add up to the whole: a sum or a count. */
  isSum: boolean
  /** Other columns by which the answer is grouped. */
  by: string[]
}
export type QueryColumn = { name: string } & ({ is: 'number'; number: FoundNumber } | { is: 'group' } | { is: 'row' } | { is: 'left'; why: Why })
export interface QueryReading {
  /** Why nothing of it can be read. */
  refused: Why | null
  columns: QueryColumn[]
}

const addsUp = (expr: Expr): boolean => expr.kind === 'literal' || (expr.kind === 'call' ? expr.name === 'sum' || expr.name === 'count' : expr.kind === 'minus' ? addsUp(expr.of) : expr.kind === 'math' && addsUp(expr.left) && addsUp(expr.right) && (expr.op === '+' || expr.op === '-' || expr.right.kind === 'literal' || (expr.op === '*' && expr.left.kind === 'literal')))

/** Everything that a query gives. */
export function numbersIn(query: Query, tables: Tables, engine: Engine | null = null): QueryReading {
  const together = new Together(engine)
  try {
    const level = new Level(query, tables, together)
    // "'Germany' as country" stands in every row and makes no groups
    const groups = level.outs.filter((out) => out.is === 'group').filter(({ tree }) => !['number', 'text', 'yes', 'nothing', 'day'].includes(tree.is))
    return { refused: null, columns: level.outs.map((out) => columnOf(out, groups, together)) }
  } catch (error) {
    if (error instanceof Untold) return { refused: error.why, columns: [] }
    throw error
  }
}

function columnOf(out: Out, groups: readonly (Out & { is: 'group' })[], columns: Columns): QueryColumn {
  const { name } = out
  if (out.is === 'left') return { name, is: 'left', why: out.why.why }
  if (out.is !== 'number') return { name, is: out.is }
  try { return { name, is: 'number', number: numberFrom(out.number, groups, columns) } } catch (error) { if (error instanceof Untold) return { name, is: 'left', why: error.why }; throw error }
}

function numberFrom(out: NumberOut, groups: readonly (Out & { is: 'group' })[], columns: Columns): FoundNumber {
  const { formula, where } = underWhere(out)
  if (formula.kind === 'literal') throw new Untold('not_readable', 'it is the same in every row')
  const conditions = isAlways(where) ? [] : partsOf(where)
  const shown = groupedBy(groups.map(({ name, day }) => ({ name, day })))
  const fixed = conditions.filter(isFixedDay)
  const own = out.day?.column ?? dayAlone(fixed)
  // "the last 24 months" in a query that counts by month says what it shows, and nothing about the number
  const times = own ? [...fixed, ...(out.day ? conditions.filter(isLately) : [])].filter((part) => columnsOf(part).every((name) => isSameColumn(name, own))) : []
  const given = periodOf(times)
  const period = Object.keys(given).length > 0 ? given : null
  const rest = all(...conditions.filter((part) => !times.includes(part)))
  const inTime = shown && out.day ? shown.shown : null
  return {
    formula, where: isAlways(rest) ? null : rest,
    tables: [...out.tables].toSorted((left, right) => Number(right === own?.table) - Number(left === own?.table)),
    day: own && isDayKind(columns.kindOf(own)) ? { column: own, unit: out.day?.unit ?? null, shown: inTime } : null,
    period, rates: out.rates, notes: out.notes.all, isSum: addsUp(formula),
    by: groups.filter(({ day, name }) => day === null || !inTime || !('in' in inTime ? inTime.in === name || day.is === 'day' : true)).map(({ name }) => name),
  }
}

const isAlways = (expr: Expr): boolean => isYes(expr, true)
/** What all functions have in common stands beside the formula, and nothing of it stands in it once more. */
function underWhere({ formula: whole, when }: NumberOut): { formula: Expr; where: Expr } {
  const { formula, where: common } = withWhere(whole)
  const where = common ? all(when, common) : when
  if (isYes(where, false)) throw new Untold('not_readable', 'no row can ever count')
  const said = new Set(partsOf(where).map(bare))
  const shorter = (expr: Expr): Expr => {
    if (expr.kind === 'minus') return minus(shorter(expr.of))
    if (expr.kind === 'math') return math(expr.op, shorter(expr.left), shorter(expr.right))
    const at = expr.kind === 'call' ? (expr.name === 'count' ? 0 : 1) : -1
    const condition = expr.kind === 'call' ? expr.args[at] : undefined
    if (expr.kind !== 'call' || !condition) return expr
    const rest = all(...partsOf(all(where, condition)).filter((part) => !said.has(bare(part))))
    return { ...expr, args: [...expr.args.slice(0, at), ...(isAlways(rest) ? [] : [rest])] }
  }
  return { formula: shorter(formula), where }
}

/** It compares a day with the one of the question, and nothing else. */
const isLately = (expr: Expr): boolean => expr.kind === 'compare' && expr.op !== '!=' && expr.right.kind === 'literal' && expr.left.kind === 'call' && expr.left.name === 'days_between' && expr.left.args.some((arg) => arg.kind === 'call' && arg.name === 'today') && columnsOf(expr).length === 1

/** The day that the fixed ones are about, when there is only one. */
function dayAlone(fixed: readonly Expr[]): ColumnName | null {
  const [first, ...others] = columnsOf(...fixed)
  return first && others.length === 0 ? first : null
}

function periodOf(parts: readonly Expr[]): Period {
  const period: Period = {}
  const later = (left: string | undefined, right: string): string => (left === undefined || right > left ? right : left)
  const earlier = (left: string | undefined, right: string): string => (left === undefined || right < left ? right : left)
  for (const part of parts) {
    if (part.kind !== 'compare' || part.right.kind !== 'literal' || columnName(part.left) === null) continue
    const day = String(part.right.value)
    if (part.op === '>=' || part.op === '==') period.from = later(period.from, day)
    if (part.op === '>') period.from = later(period.from, laterBy(day, 1))
    if (part.op === '<=' || part.op === '==') period.to = earlier(period.to, day)
    if (part.op === '<') period.to = earlier(period.to, laterBy(day, -1))
  }
  return period
}
