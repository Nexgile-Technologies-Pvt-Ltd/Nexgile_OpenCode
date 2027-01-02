/**
 * What the places of a company do with an amount before they add it up (#2519). An old system keeps whole cents in the currency of each customer with a rate beside them, and a credit note with the
 * same sign as an invoice. The sum of that column looks like a turnover and is none. So a number that a model reads out of the tables has to do with an amount what a view does with it.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { isExchangeRate } from './names.ts'
import { everyPart } from './parts.ts'

/** One part of what is added up: `net * kurs` of the credit notes. */
export interface Term<Name> {
  columns: Name[]
  /** What one unit of its currency is worth, and whether the amount is taken times it or by it. */
  rates: { name: Name; op: '*' | '/' }[]
  isLess: boolean
  /** The columns that say which rows are in it. */
  by: Name[]
}
interface Reading<Name> { nameIn(expr: Expr): Name | null; columnOf(name: Name): string; /** The map says that it is a rate, whatever its name is. */ isRate?(name: Name): boolean }

const ADDS: ReadonlySet<string> = new Set(['sum', 'average', 'median', 'percentile'])

export function termsIn<Name>(formula: Expr, read: Reading<Name>): Term<Name>[] {
  const columnsIn = (expr: Expr): Name[] => [...everyPart(expr)].flatMap((part) => read.nameIn(part) ?? [])
  const outside = (expr: Expr, isLess: boolean): Term<Name>[] => {
    if (expr.kind === 'minus') return outside(expr.of, !isLess)
    if (expr.kind === 'math') return [...outside(expr.left, isLess), ...outside(expr.right, expr.op === '-' ? !isLess : isLess)]
    return expr.kind === 'call' && ADDS.has(expr.name) && expr.args[0] ? inside(expr.args[0], { isLess, by: expr.args.slice(1).flatMap(columnsIn) }) : []
  }
  const inside = (expr: Expr, at: Pick<Term<Name>, 'isLess' | 'by'>): Term<Name>[] => {
    if (expr.kind === 'minus') return inside(expr.of, { ...at, isLess: !at.isLess })
    if (expr.kind === 'math' && (expr.op === '+' || expr.op === '-')) return [...inside(expr.left, at), ...inside(expr.right, expr.op === '-' ? { ...at, isLess: !at.isLess } : at)]
    const factors = factorsIn(expr)
    const names = factors.map(({ expr: one }) => read.nameIn(one))
    const isRate = (index: number): boolean => factors.length > 1 && names[index] !== null && (read.isRate?.(names[index]!) === true || isExchangeRate(read.columnOf(names[index]!), names.flatMap((name, other) => (name !== null && other !== index ? [read.columnOf(name)] : []))))
    return [{ ...at, columns: factors.flatMap(({ expr: one }, index) => (isRate(index) ? [] : columnsIn(one))), rates: factors.flatMap(({ op }, index) => (isRate(index) ? [{ name: names[index]!, op }] : [])) }]
  }
  return outside(formula, false)
}
/** `a * b / 100` is made of a, b, and of 100 below the line. */
function factorsIn(expr: Expr, op: '*' | '/' = '*'): { expr: Expr; op: '*' | '/' }[] {
  if (expr.kind !== 'math' || (expr.op !== '*' && expr.op !== '/')) return [{ expr, op }]
  return [...factorsIn(expr.left, op), ...factorsIn(expr.right, expr.op === op ? '*' : '/')]
}

/** The columns by which one amount is taken off for some rows and added for others, as a view does with credit notes. Empty: each row counts the same way. */
export function signedBy<Name>(terms: readonly Term<Name>[], isAmount: (name: Name) => boolean, isSame: (one: Name, other: Name) => boolean): Name[] {
  return terms.flatMap(({ columns }) => columns.filter(isAmount)).flatMap((amount) => {
    const own = terms.filter(({ columns }) => columns.some((one) => isSame(one, amount)))
    return own.some(({ isLess }) => isLess) && own.some(({ isLess }) => !isLess) ? own.flatMap(({ by }) => by) : []
  })
}
