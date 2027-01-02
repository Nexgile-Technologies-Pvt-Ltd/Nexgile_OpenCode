/** The formula of a number as the map holds it: what all its functions have in common becomes `where`. */
import type { Expr } from '@nexgile/agent-spec/expr'
import { all, bare, isYes, math, minus, partsOf } from './tree.ts'

const conditionOf = (expr: Extract<Expr, { kind: 'call' }>): Expr | undefined => expr.args[expr.name === 'count' ? 0 : 1]
const AGGREGATES: ReadonlySet<string> = new Set(['sum', 'average', 'percentile', 'min', 'max', 'count', 'count_different'])

export function functionsIn(formula: Expr): Extract<Expr, { kind: 'call' }>[] {
  switch (formula.kind) {
    case 'minus': return functionsIn(formula.of)
    case 'math': return [...functionsIn(formula.left), ...functionsIn(formula.right)]
    case 'call': return AGGREGATES.has(formula.name) ? [formula] : []
    default: return []
  }
}

function without(formula: Expr, taken: ReadonlySet<string>): Expr {
  switch (formula.kind) {
    case 'minus': return minus(without(formula.of, taken))
    case 'math': return math(formula.op, without(formula.left, taken), without(formula.right, taken))
    case 'call': {
      const condition = conditionOf(formula)
      if (!condition) return formula
      const rest = all(...partsOf(condition).filter((part) => !taken.has(bare(part))))
      return { ...formula, args: [...formula.args.slice(0, formula.name === 'count' ? 0 : 1), ...(isYes(rest, true) ? [] : [rest])] }
    }
    default: return formula
  }
}

/** `sum(a, x and y) / count(x)` with `x` for all is `sum(a, y) / count()` over the rows where `x`. */
export function withWhere(formula: Expr): { formula: Expr; where: Expr | null } {
  const functions = functionsIn(formula)
  const [first, ...others] = functions.map((one) => { const condition = conditionOf(one); return condition ? partsOf(condition) : [] })
  const said = others.map((parts) => new Set(parts.map(bare)))
  const common = (first ?? []).filter((part) => said.every((parts) => parts.has(bare(part))))
  return common.length === 0 ? { formula, where: null } : { formula: without(formula, new Set(common.map(bare))), where: all(...common) }
}

/** Something is divided in it, so there can be no number. */
export const hasDivision = (expr: Expr): boolean => expr.kind === 'math' ? expr.op === '/' || hasDivision(expr.left) || hasDivision(expr.right) : expr.kind === 'minus' ? hasDivision(expr.of) : expr.kind === 'call' && expr.name === 'average'
/** Sums and counts alone: they are 0 when there is no row. */
export const isSum = (expr: Expr): boolean => expr.kind === 'literal' || (expr.kind === 'minus' && isSum(expr.of)) || (expr.kind === 'math' && expr.op !== '/' && isSum(expr.left) && isSum(expr.right)) || (expr.kind === 'call' && /^(?:sum|count|count_different)$/.test(expr.name))
