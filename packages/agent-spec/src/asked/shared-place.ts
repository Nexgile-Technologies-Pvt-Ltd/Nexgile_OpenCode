/**
 * "Which customer has the most claims?" with `ORDER BY claims DESC LIMIT 1`, where three customers have four of them (#2481). One of the three stands there, by chance, and it looks as if it were the only one.
 * Each source gives one line more than it was asked for, so that somebody knows whether there are more. When that one has the same number as the last line that is shown, the answer says so. Pure.
 */
import { isSameShape } from './change.ts'
import type { CheckedColumn, CheckedQuestion } from './check.ts'
import type { AnswerLine } from './facts.ts'

/** What an answer says of it. */
export const SHARED_PLACE = 'Others have the same value as the last one here and are not in this answer. So which of them stands here is by chance.'

const isNumber = ({ kind }: CheckedColumn): boolean => kind === 'number' || kind === 'whole'
/** `next`: the first line that is not shown any more. Only for lines in the order of a number that stands in them: of two orders of one day nobody asks which one is the newer. */
export function sharedPlace({ order: [first], columns }: Pick<CheckedQuestion, 'order' | 'columns'>, rows: readonly AnswerLine[], next: AnswerLine | undefined): string[] {
  const last = rows.at(-1)
  if (first === undefined || next === undefined || last === undefined) return []
  const { by } = first
  const at = columns.findIndex((column) => isNumber(column) && ('key' in by ? 'key' in column.from && column.from.key === by.key : 'formula' in column.from && isSameShape(column.from.formula, by.formula)))
  return at >= 0 && last[at] != null && last[at] === next[at] ? [SHARED_PLACE] : []
}
