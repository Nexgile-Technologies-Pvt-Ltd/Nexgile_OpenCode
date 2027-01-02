/**
 * "How many credit notes did we write in December, and over what amount?" answered with 740 and 114,142.45 (#2481): `count(*) AS credit_notes, sum(net) FILTER (WHERE kind = 'G') AS amount`. The amount is of the
 * 54 credit notes, and the 740 are all invoices. One line with two numbers looks as if both were of the same rows. Pure.
 */

import { type AskedExpr, parseQuery } from '@nexgile/agent-spec/asked'

const COUNTS = new Set(['count', 'count_different'])
const ADDS = new Set(['sum', 'avg', 'average', 'min', 'max', 'median'])
/** What one column of a query is made of: `only` is the condition that stands in it, and null for every row. */
interface Made { isCount: boolean; only: string | null }

const isNothing = (expr: AskedExpr | null): boolean => expr === null || expr.kind === 'nothing' || (expr.kind === 'number' && Number(expr.value) === 0)
function madeOf(expr: AskedExpr, query: string): Made[] {
  const conditionOf = (only: AskedExpr | null): string | null => (only === null ? null : query.slice(only.from, only.to).replace(/\s+/g, ' ').trim())
  switch (expr.kind) {
    case 'call': {
      const [isCount, [of]] = [COUNTS.has(expr.name), expr.args]
      if (!isCount && !ADDS.has(expr.name)) return expr.args.flatMap((one) => madeOf(one, query))
      // `sum(CASE WHEN kind = 'G' THEN net ELSE 0 END)` is the same sum
      const chosen = expr.only === null && of?.kind === 'case' && of.cases.length === 1 && isNothing(of.otherwise) ? of.cases[0]!.when : expr.only
      return [{ isCount, only: conditionOf(chosen) }]
    }
    case 'math': return [...madeOf(expr.left, query), ...madeOf(expr.right, query)]
    case 'minus': return madeOf(expr.of, query)
    default: return []
  }
}

/** `all` counts every row that WHERE leaves, and `some` only those for which `only` holds. `at`: the place behind SELECT. */
export interface OtherRows { all: { at: number; as: string }; some: { at: number; as: string; only: string } }
/**
 * Two numbers beside each other of which one leaves out rows that the other has, when one of them is how many there are, and the other what is added up. Two counts are "all, and those of them that are late",
 * and two sums the same. A time in the condition is a matter of its own (`isOfSomeTime`). Null: there is nothing of the kind, or nobody can tell.
 */
export function countsOtherRows(query: string): OtherRows | null {
  const parsed = parseQuery(query, { mayChoose: true, mayWorkOn: true })
  if (!parsed.ok || parsed.query.around) return null
  const columns = parsed.query.items.flatMap(({ expr, as }, at) => {
    const made = madeOf(expr, query)
    const conditions = new Set(made.map(({ only }) => only))
    // turnover less its credit notes looks at both kinds, and leaves out nothing
    return as === null || made.length === 0 || conditions.size > 1 ? [] : [{ at, as, isCount: made.every(({ isCount }) => isCount), only: made[0]!.only }]
  })
  for (const all of columns) for (const some of columns) {
    if (all.only === null && some.only !== null && all.isCount !== some.isCount && !/\bduring\s*\(|'\d{4}-\d\d/i.test(some.only)) return { all: { at: all.at, as: all.as }, some: { at: some.at, as: some.as, only: some.only } }
  }
  return null
}
