/**
 * Whether a condition holds more often than before. `amount > 500` became `amount > 800`: less often. Only what is certain from the two
 * texts is said, and everything else is `unknown`: nothing is tried out, and no value is known.
 */
import { compare, negate, parseExact, type Exact } from '../expr/number.ts'
import { parseExpression, writeReference, type Expr } from '../expr/index.ts'

export type ConditionChange = 'same' | 'wider' | 'narrower' | 'unknown'

/** Above this many comparisons of two parts nobody looks further, and the answer is `unknown`. */
const MOST_WORK = 20_000

/** From one condition to another. Undefined is no condition: always true. */
export function compareConditions(before: string | undefined, after: string | undefined): ConditionChange {
  if (before === after) return 'same'
  const [a, b] = [tree(before), tree(after)]
  if (!a || !b) return 'unknown'
  const work = { left: MOST_WORK }
  const [wider, narrower] = [implies(a, b, work), implies(b, a, work)]
  if (work.left <= 0) return 'unknown'
  if (wider && narrower) return 'same'
  return wider ? 'wider' : narrower ? 'narrower' : 'unknown'
}

/** Two expressions that mean the same and are written in another way: other spaces, `5` and `5.00`. */
export function sameExpression(before: string, after: string): boolean {
  if (before === after) return true
  const [a, b] = [tree(before), tree(after)]
  return a !== null && b !== null && equal(a, b)
}

const ALWAYS: Expr = { kind: 'literal', type: 'boolean', value: true, from: 0, to: 0 }

function tree(text: string | undefined): Expr | null {
  if (text === undefined) return ALWAYS
  const parsed = parseExpression(text)
  return parsed.ok ? parsed.expr : null
}

/** The number that is written here: `500`, `-5`, `decimal('500.00')`. */
function numberOf(expr: Expr): Exact | null {
  if (expr.kind === 'literal') return expr.type === 'whole' || expr.type === 'decimal' ? parseExact(expr.value) : null
  if (expr.kind === 'minus') {
    const inner = numberOf(expr.of)
    return inner && negate(inner)
  }
  if (expr.kind !== 'call' || expr.name !== 'decimal' || expr.args.length !== 1) return null
  const [arg] = expr.args
  return arg!.kind === 'literal' && arg!.type === 'text' ? parseExact(arg!.value) : numberOf(arg!)
}

function equal(a: Expr, b: Expr): boolean {
  const [x, y] = [numberOf(a), numberOf(b)]
  if (x || y) return x !== null && y !== null && compare(x, y) === 0
  switch (a.kind) {
    case 'literal': return b.kind === 'literal' && a.type === b.type && a.value === b.value
    case 'reference': return b.kind === 'reference' && writeReference(a.reference) === writeReference(b.reference)
    case 'not':
    case 'minus': return b.kind === a.kind && equal(a.of, b.of)
    case 'call': return b.kind === 'call' && a.name === b.name && a.args.length === b.args.length && a.args.every((arg, i) => equal(arg, b.args[i]!))
    case 'compare': return b.kind === 'compare' && a.op === b.op && equal(a.left, b.left) && equal(a.right, b.right)
    case 'math': return b.kind === 'math' && a.op === b.op && equal(a.left, b.left) && equal(a.right, b.right)
    case 'logic': return b.kind === 'logic' && a.op === b.op && equal(a.left, b.left) && equal(a.right, b.right)
  }
}

const parts = (expr: Expr, op: 'and' | 'or'): Expr[] => (expr.kind === 'logic' && expr.op === op ? [...parts(expr.left, op), ...parts(expr.right, op)] : [expr])
const isAlways = (expr: Expr, value: boolean) => expr.kind === 'literal' && expr.type === 'boolean' && expr.value === value

/** True when `b` surely holds whenever `a` does. */
function implies(a: Expr, b: Expr, work: { left: number }): boolean {
  if (--work.left <= 0) return false
  if (isAlways(a, false) || isAlways(b, true) || equal(a, b)) return true
  if (a.kind === 'logic' && a.op === 'or') return parts(a, 'or').every((part) => implies(part, b, work))
  if (b.kind === 'logic' && b.op === 'and') return parts(b, 'and').every((part) => implies(a, part, work))
  if (a.kind === 'logic' && parts(a, 'and').some((part) => implies(part, b, work))) return true
  if (b.kind === 'logic') return parts(b, 'or').some((part) => implies(a, part, work))
  if (a.kind === 'not' && b.kind === 'not') return implies(b.of, a.of, work)
  return withinRange(a, b)
}

type CompareOp = Extract<Expr, { kind: 'compare' }>['op']
interface Bound {
  of: Expr
  op: CompareOp
  number: Exact
}
const TURNED: Record<CompareOp, CompareOp> = { '==': '==', '!=': '!=', '<': '>', '<=': '>=', '>': '<', '>=': '<=' }

/** `amount > 500` and `500 < amount`, both as the amount, `>` and 500. */
function boundOf(expr: Expr): Bound | null {
  if (expr.kind !== 'compare') return null
  const [left, right] = [numberOf(expr.left), numberOf(expr.right)]
  if (right && !left) return { of: expr.left, op: expr.op, number: right }
  if (left && !right) return { of: expr.right, op: TURNED[expr.op], number: left }
  return null
}

/** Two comparisons of the same value with a number: everything that fits the first one fits the second one. */
function withinRange(a: Expr, b: Expr): boolean {
  const [x, y] = [boundOf(a), boundOf(b)]
  if (!x || !y || !equal(x.of, y.of)) return false
  const order = compare(x.number, y.number)
  switch (y.op) {
    case '>': return (x.op === '>' && order >= 0) || ((x.op === '>=' || x.op === '==') && order > 0)
    case '>=': return (x.op === '>' || x.op === '>=' || x.op === '==') && order >= 0
    case '<': return (x.op === '<' && order <= 0) || ((x.op === '<=' || x.op === '==') && order < 0)
    case '<=': return (x.op === '<' || x.op === '<=' || x.op === '==') && order <= 0
    case '==': return x.op === '==' && order === 0
    case '!=':
      if (x.op === '==') return order !== 0
      if (x.op === '!=') return order === 0
      return x.op === '>' ? order >= 0 : x.op === '>=' ? order > 0 : x.op === '<' ? order <= 0 : order < 0
  }
}
