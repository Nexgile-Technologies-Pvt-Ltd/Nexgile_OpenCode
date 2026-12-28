/** Which days of a column a condition can still let through. So a query needs to know only the changes of the clock between them. */
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnOf } from '@nexgile/agent-spec/meanings'

/** Year-month-day, both of them among the days. With `first` behind `last` there is none. */
export interface DaysLeft {
  first: string
  last: string
}
export const EVERY: DaysLeft = { first: '0001-01-01', last: '9999-12-31' }
const FLIPPED: Readonly<Record<string, string>> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '==': '==' }

export function daysLeft(where: Expr | null, path: string): DaysLeft {
  if (where?.kind === 'logic') {
    const [left, right] = [daysLeft(where.left, path), daysLeft(where.right, path)]
    if (where.op === 'and') return { first: left.first > right.first ? left.first : right.first, last: left.last < right.last ? left.last : right.last }
    if (left.first > left.last) return right
    if (right.first > right.last) return left
    return { first: left.first < right.first ? left.first : right.first, last: left.last > right.last ? left.last : right.last }
  }
  if (where?.kind !== 'compare') return EVERY
  const isTurned = where.left.kind === 'literal'
  const [column, day] = isTurned ? [where.right, where.left] : [where.left, where.right]
  if (columnOf(column) !== path || day.kind !== 'literal' || day.type !== 'date') return EVERY
  // a day too many does no harm here, so "<" is as good as "<="
  switch (isTurned ? FLIPPED[where.op] : where.op) {
    case '==': return { first: day.value, last: day.value }
    case '<': case '<=': return { ...EVERY, last: day.value }
    case '>': case '>=': return { ...EVERY, first: day.value }
    default: return EVERY
  }
}
