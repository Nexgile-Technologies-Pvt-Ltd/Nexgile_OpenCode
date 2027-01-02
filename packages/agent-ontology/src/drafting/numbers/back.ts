/**
 * "Active is who has ordered in the last 90 days" is a rule of the company, and a model writes it as a condition that counts from today: `days_between(ordered_on, today()) < 90`. So whoever asks for
 * the active customers at the end of last year gets those of today. The map has a field for such a rule: `looks_back` counts up to the day that somebody asks for, and up to today when nobody names one
 * (docs/agents/questions.md). Both say the same of today, so code turns the first into the second, and for a comparison back again.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { LENGTH_OF_TIME } from '@nexgile/agent-spec/schema'
import type { SaidNumber } from '../../from-queries/index.ts'
import { columnIn, conditionsIn, everyPart, parsed } from './parts.ts'

/** The most that the map takes for it. */
const MOST_DAYS = 9_999
export const TURNED: Readonly<Record<string, string>> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' }
const isToday = (expr: Expr | undefined): boolean => expr?.kind === 'call' && expr.name === 'today'
const usesToday = (text: string): boolean => [...everyPart(parsed(text))].some(isToday)

/** What a condition says of one column and today. `days`: as many days count, today as the first of them. Without it: the column lies not after today, or it is filled. */
function saysOfToday(condition: string): { column: string; days: number | null } | null {
  const expr = parsed(condition)
  const filled = expr.kind === 'not' && expr.of.kind === 'call' && expr.of.name === 'is_missing' ? expr.of.args[0] : undefined
  if (filled) { const column = columnIn(filled); return column === null ? null : { column, days: null } }
  if (expr.kind !== 'compare') return null
  const isTurned = expr.left.kind === 'literal' || isToday(expr.left)
  const [left, right, op] = isTurned ? [expr.right, expr.left, TURNED[expr.op]] : [expr.left, expr.right, expr.op as string]
  const column = columnIn(left)
  if (column !== null) return op === '<=' && isToday(right) ? { column, days: null } : null
  if (left.kind !== 'call' || left.name !== 'days_between' || !isToday(left.args[1]) || right.kind !== 'literal' || right.type !== 'whole') return null
  const of = columnIn(left.args[0]!)
  const limit = Number(right.value)
  if (of === null) return null
  if (op === '>=' && limit === 0) return { column: of, days: null }
  const days = op === '<' ? limit : op === '<=' ? limit + 1 : 0
  return days >= 1 && days <= MOST_DAYS ? { column: of, days } : null
}

/**
 * The same number, which looks back from the day that somebody asks for. As it was when it has another day, when something else in it depends on today as well, such as what is overdue, or when it
 * goes over one table alone: only a number over a thing can look back.
 */
export function lookingBack(said: SaidNumber): SaidNumber {
  if (said.thing === undefined || said.where === undefined || said.looks_back !== undefined || usesToday(said.formula)) return said
  const all = (conditionsIn(said.where) ?? []).map((text) => ({ text, says: saysOfToday(text) }))
  const spans = all.flatMap(({ says }) => (says !== null && says.days !== null ? [{ column: says.column, days: says.days }] : []))
  const [span] = spans
  if (!span || spans.length > 1 || (said.day !== undefined && said.day !== span.column)) return said
  const left = all.filter(({ says }) => says?.column !== span.column).map(({ text }) => text)
  if (left.some(usesToday)) return said
  const { where: _before, ...rest } = said
  return { ...rest, ...(left.length > 0 && { where: left.join(' and ') }), day: span.column, looks_back: `${span.days} ${span.days === 1 ? 'day' : 'days'}` }
}

/** In days. Null: months are not all as long. */
export function daysBack(length: string): number | null {
  const [, count, unit] = LENGTH_OF_TIME.exec(length) ?? []
  return unit === 'day' ? Number(count) : unit === 'week' ? Number(count) * 7 : null
}
/** Which rows count today, in one condition: for whoever reads it, and for a model that writes it so. */
export function whereToday({ where, day, looks_back: back }: Pick<SaidNumber, 'where' | 'day' | 'looks_back'>): string | undefined {
  const days = back === undefined || day === undefined ? null : daysBack(back)
  if (days === null) return where
  const isPlain = where === undefined || conditionsIn(where)!.length > 1 || parsed(where).kind !== 'logic'
  return `${where === undefined ? '' : `${isPlain ? where : `(${where})`} and `}days_between(${day!}, today()) < ${days}`
}
