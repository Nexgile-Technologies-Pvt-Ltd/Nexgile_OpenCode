/**
 * Whether a condition holds more often than before. `amount > 500` became `amount > 800`: less often. Only what is certain from the two
 * texts is said, and everything else is `unknown`: nothing is tried out, and no value is known.
 */
import { compare, negate, parseExact, type Exact } from '../expr/number.ts'
import { parseExpression, writeReference, type Expr, type ParseOptions } from '../expr/index.ts'

export type ConditionChange = 'same' | 'wider' | 'narrower' | 'unknown'

/** Above this many comparisons of two parts nobody looks further, and the answer is `unknown`. */
const MOST_WORK = 20_000

/** From one condition to another. Undefined is no condition: always true. */
export function compareConditions(before: string | undefined, after: string | undefined, options?: ParseOptions): ConditionChange {
  if (before === after) return 'same'
  const [a, b] = [tree(before, options), tree(after, options)]
  if (!a || !b) return 'unknown'
  const look = new Look()
  const [wider, narrower] = [look.implies(a, b), look.implies(b, a)]
  if (look.left <= 0) return 'unknown'
  if (wider && narrower) return 'same'
  return wider ? 'wider' : narrower ? 'narrower' : 'unknown'
}

/** Two expressions that mean the same and are written in another way: other spaces, `5` and `5.00`. */
export const sameExpression = (before: string, after: string, options?: ParseOptions): boolean => before === after || meaningOf(before, options) === meaningOf(after, options)

/** The same text for two expressions that mean the same. One that cannot be read is only the same as itself. */
export function meaningOf(text: string, options?: ParseOptions): string {
  const expr = tree(text, options)
  return expr ? `= ${meaning(expr)}` : `? ${text}`
}

const ALWAYS: Expr = { kind: 'literal', type: 'boolean', value: true, from: 0, to: 0 }

function tree(text: string | undefined, options?: ParseOptions): Expr | null {
  if (text === undefined) return ALWAYS
  const parsed = parseExpression(text, options)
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

/** `inner` gives the text of the parts. */
function meaning(expr: Expr, inner: (part: Expr) => string = meaning): string {
  const number = numberOf(expr)
  if (number) return inTens(number)
  switch (expr.kind) {
    case 'literal': return `${expr.type}${JSON.stringify(expr.value)}`
    case 'reference': return writeReference(expr.reference)
    case 'not': return `!(${inner(expr.of)})`
    case 'minus': return `-(${inner(expr.of)})`
    case 'call': return `${expr.name}(${expr.args.map((arg) => inner(arg)).join(',')})`
    default: return `(${inner(expr.left)} ${expr.op} ${inner(expr.right)})`
  }
}

/** `5`, `5.0` and `5.00` are `5/1`. The number under the line is a power of ten. */
function inTens({ num, den }: Exact): string {
  while (den > 1n && num % 10n === 0n) [num, den] = [num / 10n, den / 10n]
  return `${num}/${den}`
}

const isAlways = (expr: Expr, value: boolean) => expr.kind === 'literal' && expr.type === 'boolean' && expr.value === value

/** One comparison of two conditions. A part is asked about again for each part of the other side, so what was found for it is kept. */
class Look {
  left = MOST_WORK
  private readonly texts = new Map<Expr, string>()
  private readonly lists = new Map<Expr, Expr[]>()

  /** True when `b` surely holds whenever `a` does. */
  implies(a: Expr, b: Expr): boolean {
    if (--this.left <= 0) return false
    if (isAlways(a, false) || isAlways(b, true) || this.isSame(a, b)) return true
    if (a.kind === 'logic' && a.op === 'or') return this.parts(a).every((part) => this.implies(part, b))
    if (b.kind === 'logic' && b.op === 'and') return this.parts(b).every((part) => this.implies(a, part))
    if (a.kind === 'logic' && this.parts(a).some((part) => this.implies(part, b))) return true
    if (b.kind === 'logic') return this.parts(b).some((part) => this.implies(a, part))
    if (a.kind === 'not' && b.kind === 'not') return this.implies(b.of, a.of)
    return this.withinRange(a, b)
  }

  private isSame = (a: Expr, b: Expr): boolean => this.text(a) === this.text(b)
  private text = (expr: Expr): string => keep(this.texts, expr, () => meaning(expr, this.text))

  /** All that stand between its `and`, or between its `or`. */
  private parts(expr: Extract<Expr, { kind: 'logic' }>): Expr[] {
    return keep(this.lists, expr, () => [expr.left, expr.right].flatMap((side) => (side.kind === 'logic' && side.op === expr.op ? this.parts(side) : [side])))
  }

  /** Two comparisons of the same value with a number: everything that fits the first one fits the second one. */
  private withinRange(a: Expr, b: Expr): boolean {
    const [x, y] = [boundOf(a), boundOf(b)]
    if (!x || !y || !this.isSame(x.of, y.of)) return false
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
}

function keep<K, V>(known: Map<K, V>, key: K, make: () => V): V {
  const kept = known.get(key)
  if (kept !== undefined) return kept
  const made = make()
  known.set(key, made)
  return made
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
