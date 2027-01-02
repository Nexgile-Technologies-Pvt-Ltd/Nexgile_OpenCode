/**
 * `paid_on IS NULL OR paid_on >= '2026-12-02' AND due_on < '2026-12-01'`: AND binds before OR, so each invoice without a payment counts, due or not. That was "overdue on 1 December": 3.5 million in place
 * of 1.4, and nobody heard of it (#2481). A column that stands on both sides of OR belongs together, and whoever writes no brackets is asked for them: nobody guesses which of the two is meant.
 */
import type { AskedExpr } from './parse.ts'
import { within } from './walk.ts'

type Name = Extract<AskedExpr, { kind: 'name' }>
const namesIn = (expr: AskedExpr): Name[] => within(expr).filter((one) => one.kind === 'name')
const nameOf = ({ name }: Name): string => name.toLowerCase()
/** The one column that a condition is about. */
const columnOf = (expr: AskedExpr | undefined): Name | null => { const names = expr === undefined ? [] : namesIn(expr); return names.length > 0 && names.every((one) => isSame(one, names[0]!)) ? names[0]! : null }
/** `paid_on` and `invoice.paid_on`, and not `a.no` and `b.no`. */
const isSame = (one: Name, other: Name): boolean => nameOf(one) === nameOf(other) && (one.table === null || other.table === null || one.table.toLowerCase() === other.table.toLowerCase())

/**
 * The column that OR tears apart. `sides`: what AND holds together on each side of OR, without brackets. `a >= 1 AND a < 5 OR a >= 7 AND a < 9` and `region = 'North' AND amount > 5 OR region = 'South' AND
 * amount > 9` have the same columns on both sides, and say what they mean.
 */
export function tornApart(sides: ReadonlyArray<readonly AskedExpr[]>): string | null {
  for (const [at, right] of sides.entries()) {
    const left = sides[at - 1]
    if (left === undefined || (left.length === 1 && right.length === 1)) continue
    const [before, behind] = [columnOf(left.at(-1)), columnOf(right[0])]
    if (before === null || behind === null || !isSame(before, behind)) continue
    const [these, those] = [left, right].map((parts) => new Set(parts.flatMap(namesIn).map(nameOf)))
    if (these!.size !== those!.size || [...these!].some((one) => !those!.has(one))) return before.name
  }
  return null
}
/** No value of the query stands in it. */
export const sayTorn = (column: string): string => (
  `AND binds before OR, and here "${column}" stands on both sides of OR without brackets, so what is joined with AND holds for one side only. Write brackets: (${column} … OR ${column} …) AND …, or, when it is meant so, ${column} … OR (${column} … AND …).`
)
