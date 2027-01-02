/**
 * `sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END * net)` is how people who know SQL take the credit notes off, and a small model writes it so too. It was refused, and a model that heard it gave up now and
 * then, though the map had everything (#2481). Here it becomes what the rest of the check reads: `sum(net) - 2 * sum(net) FILTER (WHERE kind = 'G')`.
 */
import { isZero } from './outside.ts'
import type { AskedExpr } from './parse.ts'

type Call = Extract<AskedExpr, { kind: 'call' }>
type Case = Extract<AskedExpr, { kind: 'case' }>
/** Null: nothing, or 0, which is the same in a sum. */
interface Branches { cases: Array<{ when: AskedExpr; then: AskedExpr | null }>; otherwise: AskedExpr | null }

const bare = (expr: AskedExpr): string => JSON.stringify(expr, (key, value: unknown) => (key === 'from' || key === 'to' ? undefined : value))
const minus = (of: AskedExpr): AskedExpr => ({ kind: 'minus', of, from: of.from, to: of.to })
const math = (op: '+' | '-' | '*' | '/', left: AskedExpr, right: AskedExpr): AskedExpr => ({ kind: 'math', op, left, right, from: left.from, to: right.to })
const isOne = (expr: AskedExpr): boolean => expr.kind === 'number' && Number(expr.value) === 1
const times = (left: AskedExpr, right: AskedExpr): AskedExpr => (isOne(left) ? right : isOne(right) ? left : math('*', left, right))
interface Signed { isOff: boolean; value: AskedExpr }
/** `-1 * net`, `-net * rate` and `net * -rate` all take `net` off. */
function signed(expr: AskedExpr): Signed {
  if (expr.kind === 'minus') { const { isOff, value } = signed(expr.of); return { isOff: !isOff, value } }
  if (expr.kind === 'number' && Number(expr.value) < 0) return { isOff: true, value: { ...expr, value: expr.value.replace(/^\s*-\s*/, '') } }
  if (expr.kind !== 'math' || expr.op === '+' || expr.op === '-') return { isOff: false, value: expr }
  const [left, right] = [signed(expr.left), signed(expr.right)]
  return { isOff: left.isOff !== right.isOff, value: expr.op === '*' ? times(left.value, right.value) : math('/', left.value, right.value) }
}
/** `a = 'x'` and `a = 'y'` never hold for the same row. Of other conditions the first one counts, and no formula over the rows says so for a value that is missing. */
function areApart(cases: Case['cases']): boolean {
  const held = cases.map(({ when }) => (when.kind === 'compare' && when.op === '=' && when.left.kind === 'name' && (when.right.kind === 'text' || when.right.kind === 'number') ? { of: bare(when.left), value: when.right.value } : null))
  return cases.length === 1 || (held.every((one) => one !== null && one.of === held[0]!.of) && new Set(held.map((one) => one!.value)).size === held.length)
}
function branchesOf(expr: AskedExpr): Branches | null {
  const orNull = (one: AskedExpr | null): AskedExpr | null => (one === null || one.kind === 'nothing' || isZero(one) ? null : one)
  const each = (of: Branches | null, change: (value: AskedExpr) => AskedExpr): Branches | null => of && { cases: of.cases.map(({ when, then }) => ({ when, then: then && change(then) })), otherwise: of.otherwise && change(of.otherwise) }
  if (expr.kind === 'case') return areApart(expr.cases) ? { cases: expr.cases.map(({ when, then }) => ({ when, then: orNull(then) })), otherwise: orNull(expr.otherwise) } : null
  if (expr.kind === 'minus') return each(branchesOf(expr.of), minus)
  if (expr.kind !== 'math' || expr.op === '+' || expr.op === '-') return null
  const left = branchesOf(expr.left)
  if (expr.op === '/') return each(left, (value) => math('/', value, expr.right))
  const right = branchesOf(expr.right)
  return left && right ? null : (each(left, (value) => math('*', value, expr.right)) ?? each(right, (value) => math('*', expr.left, value)))
}
/** Null: there is no CASE in it, or none that can be taken apart, or it only says which rows count and is read as it is. */
export function sumOfCases(expr: Call): AskedExpr | null {
  const [of] = expr.args
  if (of === undefined || expr.args.length > 1 || expr.isDistinct) return null
  const found = branchesOf(of)
  if (found === null || (of.kind === 'case' && of.cases.length === 1 && found.otherwise === null)) return null
  const spot = { from: expr.from, to: expr.to }
  const sum = (value: AskedExpr, when: AskedExpr | null): AskedExpr => {
    const only: AskedExpr | null = when === null ? expr.only : expr.only === null ? when : { kind: 'logic', op: 'and', left: expr.only, right: when, ...spot }
    if (value.kind === 'number') return times(value, { kind: 'call', name: 'count', args: [{ kind: 'all', table: null, ...spot }], isDistinct: false, only, ...spot })
    return { ...expr, args: [value], only }
  }
  const terms: Array<{ isOff: boolean; sum: AskedExpr }> = []
  const add = (one: Signed, when: AskedExpr | null, isOff = false): void => { terms.push({ isOff: one.isOff !== isOff, sum: sum(one.value, when) }) }
  const otherwise = found.otherwise && signed(found.otherwise)
  const cases = found.cases.map(({ when, then }) => ({ when, then: then && signed(then) }))
  if (otherwise !== null) add(otherwise, null)
  for (const { when, then } of cases) {
    if (otherwise !== null && then !== null && bare(then.value) === bare(otherwise.value)) {
      if (then.isOff !== otherwise.isOff) terms.push({ isOff: then.isOff, sum: math('*', { kind: 'number', value: '2', ...spot }, sum(then.value, when)) })
      continue
    }
    if (otherwise !== null) add(otherwise, when, true)
    if (then !== null) add(then, when)
  }
  if (terms.length === 0) return null
  const [first, ...more] = terms.sort((a, b) => Number(a.isOff) - Number(b.isOff)) as [typeof terms[number], ...typeof terms]
  return more.reduce((all, one) => math(one.isOff ? '-' : '+', all, one.sum), first.isOff ? minus(first.sum) : first.sum)
}
