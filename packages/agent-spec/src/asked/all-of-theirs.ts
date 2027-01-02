/**
 * "Turnover by region, only with lifts", asked as the turnover of every customer who has a contract for a lift: each of their invoices counts then, also those for cranes, and 6,100,217 stood there in place
 * of 4,569,179 (#2481). The map knows better: a line of the invoice leads to its own contract. So the model hears once where it leads from.
 */
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { isManyOf, lookedAt, tableAt, wholesOf } from './unexplained.ts'

/** By their names in a query. `by`: what leads to what is looked for, one of `counted` itself or a line of it. Null: what is looked for leads to it, or is one of `counted` itself. `over`: what is between `by` and what is looked for, such as the contract between a line and its lift. `inside`: the condition that looks from there, `from`: what the query begins with then, when it does not name what is counted yet. Both are null where no link says it. */
export interface AllOfTheirs { counted: string; of: string; looked: string; by: string | null; over: string[]; inside: string | null; from: string | null }
const MOST_LINKS = 3
/** `text`: the query as it was written. Null: it looks for rows of what is counted, or nothing in the map says which of them belong to it. */
export function allOfTheirs(text: string, question: CheckedQuestion, askable: Askable): AllOfTheirs | null {
  const { rows } = lookedAt(text, question, askable)
  const isCounted = ({ id }: { id: string }): boolean => rows.some((one) => one.id === id)
  const own = [...rows, ...askable.tables.filter((table) => wholesOf(table, askable).some(isCounted))]
  const nameOf = (id: string): string => tableAt(id, askable)!.name
  /** Each row of `one` leads to one of `other`. */
  const leads = askable.links.flatMap(({ from, to, many }) => (many === 'from' ? [{ one: from, other: to }] : many === 'to' ? [{ one: to, other: from }] : []))
  const next = (id: string): string[] => leads.flatMap(({ one, other }) => (one.table === id ? [other.table] : []))
  const held = (a: string, b: string): string | null => {
    const link = leads.find(({ one, other }) => one.table === a && other.table === b)
    return link?.one.fields.map((field, at) => `${nameOf(a)}.${field} = ${nameOf(b)}.${link.other.fields[at]}`).join(' AND ') ?? null
  }
  /** What one row leads to, each time to one row alone, until what is looked for. Never by way of whose rows these are: the rows of a branch have nothing else in common. */
  const wayTo = (from: string, to: string, not: string): string[] | null => {
    let ways = [[from]]
    for (let links = 1; links <= MOST_LINKS; links++) {
      ways = ways.flatMap((way) => next(way.at(-1)!).flatMap((id) => (id === not || way.includes(id) ? [] : [[...way, id]])))
      const found = ways.find((way) => way.at(-1) === to)
      if (found) return found.slice(1, -1)
    }
    return null
  }
  for (const { isNot, tables } of question.chosen ?? []) {
    const [first] = tables
    if (isNot || first === undefined || !isManyOf(first, askable)) continue
    const of = question.tables.find(({ as }) => first.on?.pairs.some(([, other]) => other.startsWith(`${as}.`)))
    const [counted, looked] = [rows[0], tableAt(first.id, askable)]
    if (of === undefined || counted === undefined || looked === null || isCounted(of)) continue
    // each invoice of a customer who has one with a line for a lift
    const ways = isCounted(first) ? [] : own.flatMap(({ id, name }) => { const over = wayTo(id, first.id, of.id); return over === null ? [] : [{ id, name, over }] }).sort((a, b) => a.over.length - b.over.length)
    const by = ways[0] ?? null
    const back = own.find(({ id }) => next(first.id).includes(id))
    if (!isCounted(first) && by === null && back === undefined) continue
    // from a line over the contract to the lift, from the lift itself where it leads to what is counted, or from what leads there already
    const line = isCounted(first) ? tables.find(({ id }) => next(id).includes(counted.id)) : undefined
    const way = line ? [line.id] : by === null ? [first.id] : [...(by.id === counted.id ? [] : [by.id]), ...by.over, first.id]
    const on = by?.id === counted.id ? held(counted.id, way[0]!) : held(way[0]!, counted.id)
    const joins = way.slice(1).map((id, at) => ` JOIN ${nameOf(id)} ON ${held(way[at]!, id)}`).join('')
    const begins = question.tables.some(({ id }) => id === counted.id) ? null : held(counted.id, of.id)
    return {
      counted: counted.name, of: nameOf(of.id), looked: looked.name, by: by?.name ?? null, over: (by?.over ?? []).map(nameOf),
      inside: on === null ? null : `EXISTS (SELECT 1 FROM ${nameOf(way[0]!)}${joins} WHERE ${on} AND …)`, from: begins === null ? null : `FROM ${counted.name} JOIN ${nameOf(of.id)} ON ${begins}`,
    }
  }
  return null
}
