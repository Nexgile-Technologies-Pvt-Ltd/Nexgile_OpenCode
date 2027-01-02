/**
 * A formula over what a source really keeps, such as `sum(net_ct) / 100`, written for a map in which the amount stands in full: `sum(net_ct)`. A query of the company and a model that has read a comment
 * divide by themselves, and with the map that would be a hundredth of it. Limits move the same way: `net_ct > 10000` is `net_ct > 100`.
 */
import { parseExpression, type Expr } from '@nexgile/agent-spec/expr'
import { keptOf, moved } from '@nexgile/agent-spec/meanings'
import { nameWords } from '@nexgile/agent-spec/names'
import type { ObjectField } from '@nexgile/agent-spec/schema'
import { call, columnsOf, compare, math, number, withValue, write } from './tree.ts'

/** By how many places the map moves the point of this column: -2 for cents, 3 for thousands. 0: it is there in full. */
export type MovesOf = (path: readonly string[]) => number

/** What the source says is `expr` times ten to the power of `more`. */
interface Said { expr: Expr; more: number }

const AGGREGATES: ReadonlySet<string> = new Set(['sum', 'average', 'percentile', 'min', 'max', 'number', 'decimal'])
/** With one of these, a hundredth is a share, and not euros made of cents. */
const SHARES: ReadonlySet<string> = new Set(['pct', 'percent', 'percentage', 'prozent', 'proz', 'rate', 'rates', 'satz', 'quote', 'share', 'anteil', 'discount', 'rabatt', 'skonto', 'vat', 'mwst', 'ust', 'tax', 'steuer', 'margin', 'marge', 'taux', 'remise', 'tasa', 'descuento', 'sconto', 'aliquota', 'taxa', 'desconto', 'ratio', 'factor', 'faktor'])

const isNumber = (expr: Expr): boolean => expr.kind === 'literal' && (expr.type === 'whole' || expr.type === 'decimal')
const textOf = (expr: Expr): string => (expr.kind === 'literal' ? String(expr.value) : '')
/** 2 for `100`, -2 for `0.01`. Null: no power of ten. */
function powerOf(expr: Expr): number | null {
  if (!isNumber(expr)) return null
  const [, whole = '', behind = ''] = /^0*(\d*)(?:\.(\d*?)0*)?$/.exec(textOf(expr)) ?? []
  if (behind === '') return /^10*$/.test(whole) ? whole.length - 1 : null
  return whole === '' && /^0*1$/.test(behind) ? -behind.length : null
}
const literal = (digits: string): Expr => number(digits)!
function times(expr: Expr, places: number): Expr {
  if (places === 0) return expr
  const digits = isNumber(expr) ? moved(textOf(expr).replace(/^\+/, ''), places) : null
  if (digits !== null) return literal(digits)
  // `net * 100`, and then a hundredth of it
  if (expr.kind === 'math' && (expr.op === '*' || expr.op === '/')) {
    const power = powerOf(expr.right)
    if (power !== null) return times(expr.left, (expr.op === '*' ? power : -power) + places)
  }
  return places > 0 ? math('*', expr, literal(moved('1', places)!)) : math('/', expr, literal(moved('1', -places)!))
}

/** Nothing but amounts: no share of them, and nothing multiplied by 19. */
function isAmountOnly(expr: Expr): boolean {
  switch (expr.kind) {
    case 'reference': return expr.reference.root === 'row' && !nameWords(expr.reference.path.at(-1)!).some((word) => SHARES.has(word))
    case 'minus': return isAmountOnly(expr.of)
    case 'math': return (expr.op !== '/' || !isNumber(expr.right)) && [expr.left, expr.right].every((one) => isAmountOnly(one))
    case 'call': return expr.name === 'count' || expr.name === 'count_different' || (AGGREGATES.has(expr.name) && expr.args[0] !== undefined && isAmountOnly(expr.args[0]))
    default: return false
  }
}
/** `sum(net_ct) / 100`: what somebody does to have it in full, or in thousands. `* 100` makes a share of two of them. Null: it is none of that. */
function scaled(of: Said, by: Expr, op: '*' | '/'): Said | null {
  const power = powerOf(by)
  if (power === null || power === 0 || of.more === 0 || !isAmountOnly(of.expr)) return null
  const moves = op === '*' ? power : -power
  return moves < 0 || moves >= 3 || moves === -of.more ? { expr: times(of.expr, of.more + moves), more: 0 } : null
}

function over(expr: Expr, movesOf: MovesOf): Said {
  const same = (left: Said, right: Said): { left: Expr; right: Expr; more: number } => {
    if (left.more === right.more) return { left: left.expr, right: right.expr, more: left.more }
    // a limit is in the same as what it limits
    if (isNumber(left.expr)) return { left: times(left.expr, left.more - right.more), right: right.expr, more: right.more }
    return { left: left.expr, right: times(right.expr, right.more - left.more), more: left.more }
  }
  const plain = (one: Expr): Expr => { const { expr: said, more } = walk(one); return times(said, more) }
  const walk = (one: Expr): Said => {
    switch (one.kind) {
      case 'reference': return { expr: one, more: one.reference.root === 'row' ? -movesOf(one.reference.path) || 0 : 0 }
      case 'not': return { expr: { ...one, of: plain(one.of) }, more: 0 }
      case 'minus': { const of = walk(one.of); return { expr: { ...one, of: of.expr }, more: of.more } }
      case 'logic': return { expr: { ...one, left: plain(one.left), right: plain(one.right) }, more: 0 }
      case 'compare': { const { left, right } = same(walk(one.left), walk(one.right)); return { expr: compare(one.op, left, right), more: 0 } }
      case 'math': {
        const [left, right] = [walk(one.left), walk(one.right)]
        if (one.op === '+' || one.op === '-') { const both = same(left, right); return { expr: math(one.op, both.left, both.right), more: both.more } }
        const made = scaled(left, one.right, one.op) ?? (one.op === '*' ? scaled(right, one.left, '*') : null)
        return made ?? { expr: math(one.op, left.expr, right.expr), more: one.op === '*' ? left.more + right.more : left.more - right.more }
      }
      case 'call': {
        const [first, ...rest] = one.args
        if (first === undefined) return { expr: one, more: 0 }
        const of = walk(first)
        if (AGGREGATES.has(one.name)) return { expr: withValue(one, of.expr, rest.map(plain)), more: of.more }
        if (one.name === 'one_of') return { expr: call(one.name, of.expr, ...rest.map((other) => times(walk(other).expr, walk(other).more - of.more))), more: 0 }
        // whether it is there, and how many different ones there are, does not depend on it
        return { expr: withValue(one, of.expr, rest.map(plain)), more: 0 }
      }
      default: return { expr: one, more: 0 }
    }
  }
  return walk(expr)
}
/** `movesOf`: 0 for everything that is there in full. What a number of its source is as a whole counts no more: added up as cents, it comes out in full as well. */
export const inFullOf = (expr: Expr, movesOf: MovesOf): Expr => over(expr, movesOf).expr

/** By how many places the point of a field moves. Where the currency of each row says it, whoever divided by themselves divided by a hundred. */
export function movesOfField(field: ObjectField | undefined): number {
  const kept = field === undefined ? null : keptOf(field)
  return kept === null ? 0 : 'moves' in kept ? kept.moves : -2
}
const fieldAt = (fields: Readonly<Record<string, ObjectField>>, name: string): ObjectField | undefined => (Object.hasOwn(fields, name) ? fields[name] : Object.values(fields).find(({ column }) => column === name))
/** A formula over the names of one table, with other numbers behind them. What nobody can read, and what has nothing to do with it, stays as it is written. */
function rewritten(text: string, movesOf: (field: string) => number, made: (expr: Expr, movesOf: MovesOf) => Expr): string {
  const at: MovesOf = (path) => movesOf(path.at(-1)!)
  const read = parseExpression(text, { inRows: true })
  if (!read.ok || columnsOf(read.expr).every(({ table, field }) => movesOf(field ?? table) === 0)) return text
  return write(made(read.expr, at), ({ table, field }) => field ?? table)
}
/** The same for a formula that a model wrote over what the source keeps. */
export const textInFull = (text: string, fields: Readonly<Record<string, ObjectField>>): string => rewritten(text, (name) => movesOfField(fieldAt(fields, name)), inFullOf)
/** A formula that is right over `from`, for the same table as `to` has it: `sum(net_ct)` in euros is `sum(net_ct) / 100` where the map has cents. */
export function textFor(text: string, from: Readonly<Record<string, ObjectField>>, to: Readonly<Record<string, ObjectField>>): string {
  const wasInFull = Object.values(from).some((field) => movesOfField(field) !== 0)
  return rewritten(text, (name) => movesOfField(fieldAt(to, name)) - movesOfField(fieldAt(from, name)), wasInFull ? (expr, movesOf) => { const { expr: said, more } = over(expr, movesOf); return times(said, more) } : inFullOf)
}
