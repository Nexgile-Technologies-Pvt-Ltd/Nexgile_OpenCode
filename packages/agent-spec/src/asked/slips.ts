/**
 * What a model writes by mistake and every database takes without a word (PRV-2, #2477, docs/agents/company-map-measured.md). Each was a wrong number of a real model that looked right. One of them is
 * no question at all and is refused with the way to write it. The others can be meant so: then the answer says what was counted, and a model that asks hears it once before anybody gets the number.
 */
import type { Expr } from '../expr/tree.ts'
import { columnsIn, partsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import type { AskedQuery } from './parse.ts'
import type { QueryProblem } from './problem.ts'
import { LOOKED_IN_MORE, sayUnusual } from './usual.ts'

/**
 * `SELECT turnover FROM customer HAVING overdue > 0` reads like "of the customers with something overdue" and is the turnover of everybody, or nothing. Null: each group is chosen for itself.
 */
export function chosenByNothing({ having, groupBy }: AskedQuery): QueryProblem | null {
  if (having === null || groupBy.length > 0) return null
  return {
    code: 'not_allowed', from: having.from, to: having.to,
    message: 'HAVING chooses among groups, and without GROUP BY there is only one, of everything: it gives the total of all rows or nothing. To count only some rows, choose them in WHERE: a condition, or EXISTS (SELECT 1 FROM … WHERE …) for those with a row in another table. To choose groups, name them in GROUP BY.',
  }
}

/** With this begins the note of a number that was counted over all days, although the query names a time. */
export const COUNTED_ALWAYS = 'Counted over all days'
const isDay = (field: ObjectField | undefined): boolean => field?.type === 'string' && (field.format === 'date' || field.format === 'date-time')
const sideOf = (path: string): string => path.slice(0, path.lastIndexOf('.'))
/** In a question about numbers over several sources a column is `[object, field]`. */
const columnsOf = (expr: Expr): Array<readonly string[]> => [...partsOf(expr)].flatMap((part) => (part.kind === 'reference' && part.reference.root === 'row' ? [part.reference.path] : []))
/** Whether anything but the rows that are looked for is of some day: a condition, one of a single number, or what each line stands for. */
function isOfSomeDay({ where, tables, keys, columns, having, across }: CheckedQuestion, { tables: all, overThings }: Askable): boolean {
  if (across?.asked.some(({ wanted: { day, days } }) => day !== null || days !== null)) return true
  const ids = new Map(tables.map(({ as, id }) => [as, id]))
  const paths = [where, having, ...columns.map(({ from }) => ('formula' in from ? from.formula : null))].flatMap((one) => (one ? columnsIn(one) : []))
  const grouped = keys.flatMap((key) => (key.kind === 'part' || key.kind === 'field' ? [key.field] : []))
  return [...paths, ...grouped].some((path) => isDay(all.find(({ id }) => id === ids.get(sideOf(path)))?.fields[path.slice(path.lastIndexOf('.') + 1)]))
    || (across?.asked ?? []).some(({ wanted }) => wanted.where !== null && columnsOf(wanted.where.expr).some(([object, field]) => isDay(overThings?.map.objects[object!]?.fields[field!])))
}
/** "Who bought most in 2026", with 2026 only where the customers are chosen: what they bought is then that of all years. */
function alwaysCounted(question: CheckedQuestion, askable: Askable): string | null {
  const { used, chosen = [] } = question
  const inside = new Map(chosen.flatMap((one) => one.tables.map(({ as, id }) => [as, id] as const)))
  if (used.periods.length === 0 || used.periods.some(({ field }) => !inside.has(sideOf(field))) || isOfSomeDay(question, askable)) return null
  const titles = used.numbers.flatMap((id) => {
    const one = askable.numbers.find((number) => number.id === id)
    if (one) return one.day === null ? [] : [one.title]
    const over = askable.overThings?.numbers.find((number) => number.id === id)
    return over?.number?.parts.some(({ day }) => day !== null) ? [over.title] : []
  })
  if (titles.length === 0) return null
  const names = [...new Set(used.periods.map(({ field }) => askable.tables.find(({ id }) => id === inside.get(sideOf(field)))?.name ?? sideOf(field)))]
  return `${COUNTED_ALWAYS}: the time in this query chooses only among the rows of ${names.join(' and ')}, and ${titles.map((title) => `"${title}"`).join(' and ')} ${titles.length === 1 ? 'has' : 'have'} none here.`
}

/** What the answer says of it. `text`: the query as it was written. */
export function slipsIn(text: string, question: CheckedQuestion, askable: Askable): string[] {
  // whoever counts without a number of the company hears it of every table (check.ts). A number has its own conditions, and the rows that are looked for beside it have none
  const ids = question.used.numbers.length === 0 ? [] : [...new Set((question.chosen ?? []).flatMap(({ tables }) => tables.map(({ id }) => id)))]
  const more = ids.flatMap((id) => { const table = askable.tables.find((one) => one.id === id); return (table && sayUnusual(askable, table, text, LOOKED_IN_MORE)) ?? [] })
  return [alwaysCounted(question, askable), ...more].filter((one) => one !== null)
}
