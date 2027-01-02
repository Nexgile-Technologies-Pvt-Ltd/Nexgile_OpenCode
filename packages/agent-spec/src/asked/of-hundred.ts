/**
 * A number of the company that is a share in percent, 80.11 for 80.11 %, and is worked with as if it were 0.8011 (#2481). `100 * orders_on_time / orders` was 3.70 and not 80.11, `1 - orders_on_time` is
 * -79.11, and `orders * orders_on_time` is a hundred times as many as there are. Each looks like an answer. Pure.
 */
import type { AskableAcross } from './askable.ts'
import { MEASURES } from './functions.ts'
import type { AskedExpr, AskedQuery } from './parse.ts'
import type { QueryProblem } from './problem.ts'
import { wordOf } from './scope.ts'

type Numbered = Pick<AskableAcross, 'name' | 'title' | 'also' | 'unit' | 'written'>
/** Whether a number of the company is in percent. One with "%" behind `late / orders` is a part of one all the same. */
export const isOfHundred = ({ unit, written: { formula } }: Pick<Numbered, 'unit' | 'written'>): boolean =>
  /^(?:[%％]|p(?:er|our) ?cent|prozent|por ?ciento|por ?cento|percento|pct\.?)$/i.test(unit?.trim() ?? '') && (!formula.includes('/') || /(?<![\d.])100(?![\d.])/.test(formula))

/** What stands in a formula, in whichever form it is kept. */
export type Part<T> =
  | { is: 'math'; op: '+' | '-' | '*' | '/'; left: T; right: T }
  /** `round(x, 1)` and `-x` are as much as x. */
  | { is: 'same'; of: T }
  | { is: 'literal'; value: number }
  /** In percent already. `count`: how many there are, or an amount. */
  | { is: 'share' | 'count'; name: string }
  | { is: 'other' }

/** What is wrong with a formula in which a share in percent is taken for a part of one. Null: nothing. */
export function notOfHundred<T>(formula: T, read: (one: T) => Part<T>): string | null {
  const bare = (one: T): Exclude<Part<T>, { is: 'same' }> => { const part = read(one); return part.is === 'same' ? bare(part.of) : part }
  /** The name of the share that this is, also of `100 - orders_on_time` and of what one share is more than another. */
  const shareOf = (one: T): string | null => {
    const part = bare(one)
    if (part.is === 'share') return part.name
    if (part.is !== 'math' || part.op === '*' || part.op === '/') return null
    const [left, right] = [part.left, part.right].map((side) => shareOf(side) ?? (bare(side).is === 'literal' ? '' : null))
    return left === null || right === null ? null : left || right || null
  }
  const factors = (one: T, isBelow = false): Array<{ of: T; isBelow: boolean }> => {
    const part = bare(one)
    return part.is === 'math' && (part.op === '*' || part.op === '/') ? [...factors(part.left, isBelow), ...factors(part.right, part.op === '/' ? !isBelow : isBelow)] : [{ of: one, isBelow }]
  }
  const look = (one: T, isDivided: boolean): string | null => {
    const part = bare(one)
    if (part.is !== 'math') return null
    if (part.op === '+' || part.op === '-') {
      const left = bare(part.left)
      const rest = part.op === '-' && left.is === 'literal' && left.value === 1 ? shareOf(part.right) : null
      if (rest !== null) return `${IN_PERCENT(rest)} The rest of the whole is 100 - ${rest}, and not 1 - ${rest}.`
      return [part.left, part.right].map((side) => look(side, isDivided)).find((found) => found !== null) ?? null
    }
    const all = factors(one).map(({ of, isBelow }) => { const its = bare(of); return { of, isBelow, its, share: shareOf(of) } })
    const inside = all.map(({ of }) => look(of, true)).find((found) => found !== null)
    if (inside) return inside
    const share = all.find((factor) => !factor.isBelow && factor.share !== null)
    if (!share || all.some((factor) => factor.isBelow && factor.share !== null)) return null
    const others = all.filter((factor) => factor !== share && factor.its.is !== 'literal')
    const [beside, below] = [others.filter(({ isBelow }) => !isBelow), others.filter(({ isBelow }) => isBelow)]
    const times = all.reduce((value, { its, isBelow }) => (its.is !== 'literal' ? value : isBelow ? value / its.value : value * its.value), 1)
    const name = share.share!
    if (beside.length === 0) {
      if (below.some(({ its }) => its.is === 'count')) return `${IN_PERCENT(name)} It is not divided by how many there are once more. Take ${name} as it stands.`
      return below.length === 0 && times >= 100 ? `${IN_PERCENT(name)} Take it as it stands, and not 100 times as much.` : null
    }
    // what is added up like this and then divided is an average that goes by how many each one has
    const [counted] = beside
    if (isDivided || below.length > 0 || beside.length > 1 || counted!.its.is !== 'count' || (times !== 1 && times !== 100)) return null
    return `${IN_PERCENT(name)} So many out of each 100: write ${counted!.its.name} * ${name} / 100.`
  }
  return look(formula, false)
}
const IN_PERCENT = (name: string): string => `${name} is a share in percent already, 80 for 80 %.`

/** The formulas of a query, and the first one in which a share of the company is taken for a part of one. */
export function shareTakenWrong({ items, having, kept, orderBy }: AskedQuery, all: readonly Numbered[]): QueryProblem | null {
  if (!all.some(isOfHundred)) return null
  const numberOf = (name: string): Numbered | undefined => all.find((own) => wordOf(own.name) === wordOf(name)) ?? all.find(({ title, also }) => [title, ...also].some((own) => wordOf(own) === wordOf(name)))
  const read = (expr: AskedExpr, depth = 0): Part<AskedExpr> => {
    const named = (name: string): Part<AskedExpr> | null => { const number = numberOf(name); return number ? { is: isOfHundred(number) ? 'share' : 'count', name: number.name } : null }
    switch (expr.kind) {
      case 'number': return { is: 'literal', value: Number(expr.value) }
      case 'math': return { is: 'math', op: expr.op, left: expr.left, right: expr.right }
      case 'minus': return { is: 'same', of: expr.of }
      case 'name': {
        if (expr.table !== null) return { is: 'other' }
        const own = named(expr.name)
        if (own || depth > 4) return own ?? { is: 'other' }
        // the name that it has behind AS
        const item = items.find(({ as }) => as !== null && wordOf(as) === wordOf(expr.name))
        return item && item.expr !== expr ? read(item.expr, depth + 1) : { is: 'other' }
      }
      case 'call': {
        const [of] = expr.args
        if (MEASURES.has(expr.name) && of && (of.kind === 'text' || of.kind === 'name')) return named(of.kind === 'name' ? of.name : of.value) ?? { is: 'other' }
        if (of === undefined || of.kind === 'all') return expr.name === 'count' ? { is: 'count', name: 'count(*)' } : (named(expr.name) ?? { is: 'other' })
        if (expr.name === 'count') return { is: 'count', name: 'count(…)' }
        return SAME.has(expr.name) ? { is: 'same', of } : { is: 'other' }
      }
      default: return { is: 'other' }
    }
  }
  const held = [having, kept].flatMap((one) => (one ? sidesIn(one) : []))
  for (const expr of [...items.map((one) => one.expr), ...held, ...orderBy.map((one) => one.expr)]) {
    const wrong = notOfHundred(expr, (one) => read(one))
    if (wrong !== null) return { code: 'not_allowed', message: wrong, from: expr.from, to: expr.to }
  }
  return null
}
const SAME = new Set(['round', 'nullif', 'abs'])
/** What a condition holds against something. */
function sidesIn(expr: AskedExpr): AskedExpr[] {
  switch (expr.kind) {
    case 'logic': return [...sidesIn(expr.left), ...sidesIn(expr.right)]
    case 'not': return sidesIn(expr.of)
    case 'compare': return [expr.left, expr.right]
    case 'between': return [expr.of, expr.low, expr.high]
    default: return []
  }
}
