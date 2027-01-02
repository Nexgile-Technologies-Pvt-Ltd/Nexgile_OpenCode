/** Whether a question counts the days between two days, and which ones: working days, or each of them. */
import type { CheckedQuestion } from './check.ts'

/** `all`: every day, also Saturdays, Sundays and public holidays. Null: it counts no days. */
export type InDays = 'working' | 'all' | null
/** The formulas of the numbers of the map stand in the question too. */
export const inDays = (question: Pick<CheckedQuestion, 'used' | 'today'>): InDays => (question.used.days !== undefined ? 'working' : countsAll(question, question.today, new Set()) ? 'all' : null)

function countsAll(value: unknown, today: string, seen: Set<object>): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) return false
  seen.add(value)
  if (value instanceof Map || value instanceof Set) return [...value.values()].some((one) => countsAll(one, today, seen))
  const { kind, name, args } = value as { kind?: unknown; name?: unknown; args?: unknown }
  // from a fixed day on is how a program puts days into weeks, and `today()` is a day by now
  if (kind === 'call' && name === 'days_between' && Array.isArray(args) && !args.some((one: { kind?: unknown; value?: unknown }) => one.kind === 'literal' && one.value !== today)) return true
  return Object.values(value).some((one) => countsAll(one, today, seen))
}
