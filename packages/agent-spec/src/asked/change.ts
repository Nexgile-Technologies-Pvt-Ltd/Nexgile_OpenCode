/**
 * By how many percent something has changed: `100 * (now - before) / before` (#2481). After a loss it has the wrong sign. A margin of -100 and then 50 gave -150 %, as if it had fallen, and -100 and
 * then -200 gave 100 %. From 0 or from less there is no percentage that somebody could read, so there is no number, and the answer says why. Pure.
 */
import type { Expr } from '../expr/tree.ts'
import type { Part } from './of-hundred.ts'

/** Why such a number is missing. An answer says it with these words. */
export const FROM_NOTHING = 'what it has changed from is 0 or less there, and from that nothing changes by a percentage'

const ONE_OR_HUNDRED = new Set([1, 100])
/** What something has changed from, when this part of a formula says by how much of it: `(now - before) / before`, `now / before - 1`, and `(before - now) / before` of one and the same number. Null: it is another one. */
export function changedFrom<T>(formula: T, read: (one: T) => Part<T>, { isSame, isOfSame }: { isSame: (one: T, other: T) => boolean; /** Of other rows, and else the same. */ isOfSame: (one: T, other: T) => boolean }): T | null {
  const isPlain = (one: T): boolean => { const part = read(one); return part.is === 'literal' || (part.is === 'same' && isPlain(part.of)) }
  /** Without what it is only multiplied with or divided by, such as 100. */
  const bare = (one: T): T => {
    const part = read(one)
    if (part.is === 'same') return bare(part.of)
    if (part.is !== 'math' || (part.op !== '*' && part.op !== '/')) return one
    return isPlain(part.right) ? bare(part.left) : part.op === '*' && isPlain(part.left) ? bare(part.right) : one
  }
  const part = read(formula)
  if (part.is !== 'math') return null
  if (part.op === '/') {
    if (isPlain(part.right)) return null
    const above = read(bare(part.left))
    return above.is === 'math' && above.op === '-' && (isSame(above.right, part.right) || (isSame(above.left, part.right) && isOfSame(above.left, above.right))) ? part.right : null
  }
  const less = read(part.right)
  if (part.op !== '-' || less.is !== 'literal' || !ONE_OR_HUNDRED.has(less.value)) return null
  const of = read(bare(part.left))
  return of.is === 'math' && of.op === '/' ? of.right : null
}

const shapeOf = (one: unknown): string => JSON.stringify(one, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : value))
export const isSameShape = (one: unknown, other: unknown): boolean => shapeOf(one) === shapeOf(other)
function readExpr(expr: Expr): Part<Expr> {
  switch (expr.kind) {
    case 'literal': return { is: 'literal', value: Number(expr.value) }
    case 'math': return { is: 'math', op: expr.op, left: expr.left, right: expr.right }
    case 'minus': return { is: 'same', of: expr.of }
    default: return { is: 'other' }
  }
}
/** `sum(net)` of May and of April, and two places of one number over several sources. */
function isOfSame(one: Expr, other: Expr): boolean {
  if (one.kind === 'call' && other.kind === 'call') return one.name === other.name && (one.name === 'count' || isSameShape(one.args[0], other.args[0]))
  return one.kind === 'reference' && other.kind === 'reference' && isSameShape((one.reference as { path?: string[] }).path?.slice(0, 2), (other.reference as { path?: string[] }).path?.slice(0, 2))
}
/** The same for a formula over sums, or over numbers of the company. */
export const exprChangedFrom = (expr: Expr): Expr | null => changedFrom(expr, readExpr, { isSame: isSameShape, isOfSame })
/** Whether anything in it is such a change. */
export const hasChange = (expr: Expr): boolean => exprChangedFrom(expr) !== null || (expr.kind === 'math' ? hasChange(expr.left) || hasChange(expr.right) : expr.kind === 'minus' && hasChange(expr.of))
