/**
 * By which day "on time" and "late" count (DRF-6, docs/cloud/company-map-drafts.md). Of the orders that left the house in December 80 of a hundred were on time. By the day on which an order came the
 * same share is 61, because what still lies here is not on time yet, or 85, when only what has left counts. So what compares the day of something with the day for which it was planned belongs to the
 * day on which it happened. The instructions say so, and a small model takes the day of the order all the same.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { stemsOf } from '../../papers/stems.ts'
import { columnIn, conditionsIn, everyPart, parsed } from './parts.ts'

/** Two columns with days, as the formula calls them. */
export interface Happened { happened: string; planned: string }

/**
 * What lies on the last day is still on time, in every company: `sent_on <= promised_on`, and late is `sent_on > promised_on`. So the operator says which of the two happened. `days_between(a, b) >= 0`
 * is `a <= b`.
 */
function comparedIn(expr: Expr): Happened | null {
  if (expr.kind !== 'compare' || expr.op === '==' || expr.op === '!=') return null
  const isFirst = expr.op === '<=' || expr.op === '>'
  const [left, right] = [columnIn(expr.left), columnIn(expr.right)]
  if (left !== null && right !== null) return isFirst ? { happened: left, planned: right } : { happened: right, planned: left }
  if (expr.left.kind !== 'call' || expr.left.name !== 'days_between' || expr.right.kind !== 'literal' || expr.right.type !== 'whole' || Number(expr.right.value) !== 0) return null
  const [from, to] = expr.left.args.map(columnIn)
  return from == null || to == null ? null : isFirst ? { happened: to, planned: from } : { happened: from, planned: to }
}
const isThere = (expr: Expr): string | null => (expr.kind === 'not' && expr.of.kind === 'call' && expr.of.name === 'is_missing' && expr.of.args[0] ? columnIn(expr.of.args[0]) : null)

/** The one comparison that a share or a count is about. Null: there is none, or there are several, such as "between its first and its last day". */
export function happenedIn(formula: string, where: string): Happened | null {
  const calls = [...everyPart(parsed(formula))].flatMap((part) => (part.kind === 'call' ? [part] : []))
  const rows = where === '' ? [] : (conditionsIn(where) ?? []).map(parsed)
  const inside = calls.flatMap(({ name, args }) => (name === 'count' ? args : args.slice(1))).filter((one) => one.kind !== 'reference')
  // "how many were late" has it in its rows
  const all = inside.length > 0 ? inside : calls.length === 1 && calls[0]!.name.startsWith('count') ? rows : []
  const found = new Map(all.flatMap((expr) => [...everyPart(expr)]).flatMap((part) => { const one = comparedIn(part); return one ? [[`${one.happened}\n${one.planned}`, one] as const] : [] }))
  if (found.size !== 1) return null
  const [one] = [...found.values()] as [Happened]
  // "of everything that was sent": then that is what happened, whichever way it was compared
  const there = new Set(rows.map(isThere))
  return there.has(one.planned) && !there.has(one.happened) ? { happened: one.planned, planned: one.happened } : one
}

const OF_DAYS: ReadonlySet<string> = new Set(['date', 'day', 'time', 'datum', 'tag', 'zeit'])
/** "How many are on time goes by the day on which the order was entered": a sentence of the company about this number names the day, and then it stands. `around`: what the rows are called, which says nothing of the day. */
export function saysItsDay(texts: Iterable<string>, { title, day, around }: { title: string; day: string; around: readonly string[] }): boolean {
  const rows = new Set(around.flatMap(stemsOf))
  const ownOf = (words: string): string[] => stemsOf(words).filter((one) => !rows.has(one))
  const [ofDay, ofNumber] = [ownOf(day).filter((one) => !OF_DAYS.has(one)), ownOf(title)]
  if (ofDay.length === 0) return false
  return [...texts].some((text) => { const said = new Set(stemsOf(text)); return ofDay.every((one) => said.has(one)) && ofNumber.some((one) => said.has(one)) })
}
