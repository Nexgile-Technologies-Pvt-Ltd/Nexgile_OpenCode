/** Which days of a column a condition can still let through. So a query needs to know only the changes of the clock between them. */
import { type Expr, parseDay, writeDay } from '@nexgile/agent-spec/expr'
import { columnOf } from '@nexgile/agent-spec/meanings'

/** Year-month-day, both of them among the days. With `first` behind `last` there is none. */
export interface DaysLeft {
  first: string
  last: string
}
export const EVERY: DaysLeft = { first: '0001-01-01', last: '9999-12-31' }
const FLIPPED: Readonly<Record<string, string>> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '==': '==' }

/** `isExact`: without the day at which it ends, for `<` and `>`. Without it there can be one too many, which does no harm where only the clock matters. */
export function daysLeft(where: Expr | null, path: string, isExact = false): DaysLeft {
  if (where?.kind === 'logic') {
    const [left, right] = [daysLeft(where.left, path, isExact), daysLeft(where.right, path, isExact)]
    if (where.op === 'and') return { first: left.first > right.first ? left.first : right.first, last: left.last < right.last ? left.last : right.last }
    if (left.first > left.last) return right
    if (right.first > right.last) return left
    return { first: left.first < right.first ? left.first : right.first, last: left.last > right.last ? left.last : right.last }
  }
  if (where?.kind !== 'compare') return EVERY
  const isTurned = where.left.kind === 'literal'
  const [column, day] = isTurned ? [where.right, where.left] : [where.left, where.right]
  if (columnOf(column) !== path || day.kind !== 'literal' || day.type !== 'date') return EVERY
  const op = isTurned ? FLIPPED[where.op] : where.op
  const next = (by: number): string => (isExact ? writeDay(parseDay(day.value as string)! + by) : (day.value as string))
  switch (op) {
    case '==': return { first: day.value, last: day.value }
    case '<': return { ...EVERY, last: next(-1) }
    case '<=': return { ...EVERY, last: day.value }
    case '>': return { ...EVERY, first: next(1) }
    case '>=': return { ...EVERY, first: day.value }
    default: return EVERY
  }
}
