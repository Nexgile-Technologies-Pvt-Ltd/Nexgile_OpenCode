/**
 * "2,486,077 orders" for the turnover of these orders. A model that finds no currency writes as the unit what the rows are. That is right beside a count, and beside an amount that was added up it makes
 * a number of something else out of it.
 */
import type { Expr } from '../expr/index.ts'
import { partsOf } from '../meanings/index.ts'
import { isFormOf, wordsOf } from './words.ts'

const OVER_COLUMN: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max'])
/** Whether it adds up what stands in a column and counts nothing beside it. "Orders for each customer" and "orders this day, on average" count. */
export function isOfColumn(formula: Expr): boolean {
  const calls = [...partsOf(formula)].flatMap((part) => (part.kind === 'call' ? [part] : []))
  return calls.every(({ name }) => name !== 'count' && name !== 'count_different') && calls.some(({ name, args }) => OVER_COLUMN.has(name) && args[0] !== undefined && [...partsOf(args[0])].some(({ kind }) => kind === 'reference'))
}
/** Whether both are the same word in any form: "orders" and "Order". */
export function isSameName(one: string, other: string): boolean {
  const [these, those] = [wordsOf(one), wordsOf(other)]
  return these.length > 0 && these.length === those.length && these.every((word, at) => word === those[at] || isFormOf(word, those[at]!))
}
/** `rows`: what the rows are called over which the formula goes. */
export const namesRows = (unit: string, formula: Expr, rows: readonly string[]): boolean => isOfColumn(formula) && rows.some((name) => isSameName(unit, name))
