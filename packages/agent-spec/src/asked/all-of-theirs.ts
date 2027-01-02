/**
 * "Turnover by region, only with lifts", asked as the turnover of every customer who has a contract for a lift: each of their invoices counts then, also those for cranes, and 6,100,217 stood there in place
 * of 4,569,179 (#2481). The map knows better: a line of the invoice leads to its own contract. So the model hears once where it leads from.
 */
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { isManyOf, lookedAt, tableAt, wholesOf } from './unexplained.ts'

/** By their names in a query. `by`: what leads to what is looked for, one of `counted` itself or a line of it. Null: what is looked for leads to it, or is one of `counted` itself. */
export interface AllOfTheirs { counted: string; of: string; looked: string; by: string | null }
/** `text`: the query as it was written. Null: it looks for rows of what is counted, or nothing in the map says which of them belong to it. */
export function allOfTheirs(text: string, question: CheckedQuestion, askable: Askable): AllOfTheirs | null {
  const { rows } = lookedAt(text, question, askable)
  const isCounted = ({ id }: { id: string }): boolean => rows.some((one) => one.id === id)
  const own = [...rows, ...askable.tables.filter((table) => wholesOf(table, askable).some(isCounted))]
  const leads = (one: string, other: string): boolean => askable.links.some(({ from, to, many }) => (many === 'from' && from.table === one && to.table === other) || (many === 'to' && to.table === one && from.table === other))
  for (const { isNot, tables: [first] } of question.chosen ?? []) {
    if (isNot || first === undefined || !isManyOf(first, askable)) continue
    const of = question.tables.find(({ as }) => first.on?.pairs.some(([, other]) => other.startsWith(`${as}.`)))
    const [counted, looked] = [rows[0], tableAt(first.id, askable)]
    if (of === undefined || counted === undefined || looked === null || isCounted(of)) continue
    // each invoice of a customer who has one with a line for a lift
    const by = isCounted(first) ? null : (own.find(({ id }) => leads(id, first.id)) ?? null)
    if (isCounted(first) || by !== null || own.some(({ id }) => leads(first.id, id))) return { counted: counted.name, of: tableAt(of.id, askable)!.name, looked: looked.name, by: by?.name ?? null }
  }
  return null
}
