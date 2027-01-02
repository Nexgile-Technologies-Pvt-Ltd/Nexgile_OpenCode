/**
 * The average of averages: `avg(orders_on_time)` over the months of a year (#2481). Each line counts the same there, a month with 10 orders as much as one with 10,000, so it is another number than the
 * one of the whole year. For "an average month" it is right, and nobody sees which of the two was worked out. So the answer says it. Pure.
 */
import type { Expr } from '../expr/index.ts'
import { partsOf } from '../meanings/index.ts'
import type { CheckedColumn, CheckedQuestion } from './check.ts'
import type { LineFormula } from './over-lines.ts'

/** What an answer says of it. */
export const SAME_WEIGHT = 'Each line counts the same in this average, and each of them is a share or an average itself. So the number of everything together can be another one.'

/** Divided by something that is another one for each line, and not by 100. */
const isDivided = (expr: Expr): boolean => [...partsOf(expr)].some((part) => part.kind === 'math' && part.op === '/' && [...partsOf(part.right)].some(({ kind }) => kind !== 'literal' && kind !== 'math' && kind !== 'minus'))
/** Whether what stands in the lines of this column is a share or an average, which says nothing of how much is behind it. */
function isRate({ from, unit }: CheckedColumn, { across }: Pick<CheckedQuestion, 'across'>): boolean {
  if (!('formula' in from)) return false
  const isAverage = (expr: Expr): boolean => [...partsOf(expr)].some((part) => part.kind === 'call' && part.name === 'average')
  return unit === '%' || isDivided(from.formula) || isAverage(from.formula) || [...partsOf(from.formula)].some((part) => {
    const number = part.kind === 'reference' && part.reference.root === 'row' && part.reference.path[0] === 'number' ? across?.asked[Number(part.reference.path[2])]?.number : undefined
    return number !== undefined && (number.values.some(({ formula }) => isDivided(formula)) || number.parts.some(({ calls }) => calls.some(isAverage)))
  })
}

/** Whether one of these takes the average of lines that are a share or an average themselves. `madeOf`: what the columns are worked out of, when they are not those of the question. */
export function isAverageOfRates(made: readonly LineFormula[], question: Pick<CheckedQuestion, 'columns' | 'across'>, madeOf: readonly LineFormula[] | null): boolean {
  const rateIn = (formula: LineFormula, of: readonly LineFormula[] | null): boolean => {
    switch (formula.is) {
      case 'number': case 'place': case 'days': return false
      case 'cell': return of === null ? isRate(question.columns[formula.at]!, question) : rateIn(of[formula.at]!, null)
      case 'minus': return rateIn(formula.of, of)
      case 'over': return formula.how === 'average'
      case 'math': return (formula.op === '/' && formula.right.is !== 'number') || rateIn(formula.left, of) || rateIn(formula.right, of)
    }
  }
  const look = (formula: LineFormula): boolean => {
    switch (formula.is) {
      case 'number': case 'cell': case 'days': return false
      case 'minus': return look(formula.of)
      case 'place': return formula.order.some(({ by }) => look(by))
      case 'over': return formula.of !== null && ((formula.how === 'average' && rateIn(formula.of, madeOf)) || look(formula.of))
      case 'math': return look(formula.left) || look(formula.right)
    }
  }
  return made.some(look)
}
