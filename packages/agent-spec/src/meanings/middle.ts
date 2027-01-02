/**
 * `median(hours_open)` and `percentile(hours_open, 0.9)` in the formula of a number: how it is for most of them, and how long nine of ten wait at most. Somebody has written them so, and in the tree they
 * are one function with its share beside it, like the one that a question has. So whatever can ask a question for the one in the middle can ask for a number that is one.
 */
import { compare, type Expr, type ExprProblem, parseExact, type Share, wholeNumber } from '../expr/index.ts'

type Call = Extract<Expr, { kind: 'call' }>

/** A source counts with whole numbers up to which place it has to go. */
const FINEST_DIGITS = 6
/** Half of them lie below it. */
export const MIDDLE: Share = { at: '0.5', isOne: false }

/** What `percentile(value, 0.9)` says behind its value. Null: no share. */
function shareOf(expr: Expr | undefined): Share | null {
  const at = expr?.kind === 'literal' && expr.type === 'decimal' ? parseExact(expr.value) : null
  return at !== null && at.digits <= FINEST_DIGITS && compare(at, wholeNumber(0n)) > 0 && compare(at, wholeNumber(1n)) < 0 ? { at: String((expr as Extract<Expr, { kind: 'literal' }>).value), isOne: false } : null
}

/** Whether a place among all values is meant, as somebody has written it or as it stands in the tree. */
export const isPlace = (name: string): boolean => name === 'median' || name === 'percentile'
export const hasPlace = (expr: Expr): boolean => {
  switch (expr.kind) {
    case 'minus': return hasPlace(expr.of)
    case 'math': return hasPlace(expr.left) || hasPlace(expr.right)
    case 'call': return isPlace(expr.name)
    default: return false
  }
}

/** The value, the condition, and whatever is too much. The share of `percentile` stands between the first two of them. */
export function partsOfPlace({ name, args, share }: Call): Expr[] {
  return name === 'percentile' && share === undefined ? [...args.slice(0, 1), ...args.slice(2)] : args
}

/** Why there is no such place. Null: there is. */
export function wrongShare(expr: Call): ExprProblem | null {
  if (expr.name !== 'percentile' || expr.share !== undefined || shareOf(expr.args[1]) !== null) return null
  const { from, to } = expr.args[1] ?? expr
  const said = expr.args[1]
  const inHundreds = said?.kind === 'literal' && (said.type === 'whole' || said.type === 'decimal') && Number(said.value) > 1 && Number(said.value) < 100 ? ` Write ${Number(said.value) / 100} for ${said.value} of a hundred.` : ''
  return { code: 'wrong_arguments', message: `Behind the value of "percentile" stands which share of all lies below it, a number between 0 and 1 with at most ${FINEST_DIGITS} digits: percentile(hours_open, 0.9).${inHundreds}`, from, to }
}

/** The formula as a question has it. It has been checked. */
export function withPlaces(formula: Expr): Expr {
  switch (formula.kind) {
    case 'minus': return { ...formula, of: withPlaces(formula.of) }
    case 'math': return { ...formula, left: withPlaces(formula.left), right: withPlaces(formula.right) }
    case 'call': return formula.share === undefined && isPlace(formula.name) ? { ...formula, name: 'percentile', args: partsOfPlace(formula), share: formula.name === 'median' ? MIDDLE : shareOf(formula.args[1])! } : formula
    default: return formula
  }
}
