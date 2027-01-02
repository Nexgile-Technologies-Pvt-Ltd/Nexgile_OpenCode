/**
 * "Who has the fewest?" (#2481). Two ways in which the ones that have none are lost, and nothing looks wrong. Pure.
 *
 * - `SELECT name, count(*) FROM order … GROUP BY name HAVING count(*) < 3`: who has ordered nothing at all has no row among the orders, so no line stands for them.
 * - `SELECT account_no FROM customer WHERE EXISTS (an order) GROUP BY account_no HAVING count(*) < 3`: it counts the one row of each customer, and not the orders. So everybody with an order has "fewer than three".
 */
import { type Expr } from '../expr/index.ts'
import { partsOf } from '../meanings/index.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion, DayPart } from './check.ts'
import { insideAll } from './numbers.ts'
import type { AskedExpr, AskedQuery } from './parse.ts'
import type { QueryProblem } from './problem.ts'

/** What an answer says of it. */
export const WITHOUT_NONE = 'Those that have none at all are not in this answer, though they have the least.'

const tableOf = ({ tables }: Pick<CheckedQuestion, 'tables'>, askable: Askable, path: string): { table: AskableTable; field: string } | null => {
  const at = path.indexOf('.')
  const table = askable.tables.find(({ id }) => id === tables.find(({ as }) => as === path.slice(0, at))?.id)
  return table === undefined ? null : { table, field: path.slice(at + 1) }
}

/** What tells one row of it from every other one: its key, and for a thing that lies in several sources the number that it has in each of them. */
function keysOf({ key, thing }: AskableTable): Array<readonly string[]> {
  const ofParts = (thing?.parts ?? []).map((part) => Object.entries(thing!.from).flatMap(([field, one]) => (one.part === part.name && part.table.key.includes(one.field) ? [field] : [])))
  return [key, ...ofParts].filter((fields) => fields.length > 0)
}
/** `count(*)` of a line that stands for one row, beside an `EXISTS` that says which rows were meant. Null: there is something to count. */
export function countsItself({ items, having, orderBy }: AskedQuery, question: CheckedQuestion, askable: Askable): QueryProblem | null {
  const { tables: [table, ...others], chosen = [], keys, isGrouped, across } = question
  const [looked] = chosen.filter(({ isNot }) => !isNot)
  if (!isGrouped || across !== undefined || table === undefined || others.length > 0 || looked === undefined) return null
  const own = askable.tables.find(({ id }) => id === table.id)
  const each = new Set(keys.flatMap((key) => (key.kind === 'field' ? [key.field] : [])))
  const key = own === undefined ? undefined : keysOf(own).find((fields) => fields.every((field) => each.has(`${table.as}.${field}`)))
  if (own === undefined || key === undefined) return null
  const isCount = (expr: AskedExpr): boolean => expr.kind === 'call' && expr.name === 'count' && expr.only === null && !expr.isDistinct && expr.args.every(({ kind }) => kind === 'all')
  const count = [...(having === null ? [] : [having]), ...orderBy.map(({ expr }) => expr), ...items.map(({ expr }) => expr)].flatMap(insideAll).find(isCount)
  const other = askable.tables.find(({ id }) => id === looked.tables[0]?.id)
  if (count === undefined || other === undefined) return null
  return {
    code: 'not_allowed', from: count.from, to: count.to,
    message: `Each line is one row of "${own.name}", so count(*) is 1 in each of them, and EXISTS only says that there is something in "${other.name}". To count the rows of "${other.name}": FROM ${own.name} JOIN ${other.name} ON …, with the conditions of EXISTS in WHERE, GROUP BY ${key.map((field) => `${own.name}.${field}`).join(', ')}, and count(*) is how many there are for each. Who has none at all is in no line then. With LEFT JOIN, these conditions behind ON and count(${other.name}.${other.key[0] ?? 'its_key'}) they have a line with 0.`,
  }
}

/** Whether a formula is a number that is 0 for whoever has no row: a sum, or how many there are. */
function isAddedUp(expr: Expr, { across }: Pick<CheckedQuestion, 'across'>): boolean {
  const parts = [...partsOf(expr)]
  const adds = (one: Expr): boolean => one.kind !== 'call' || one.name === 'sum' || one.name === 'count' || one.name === 'count_different'
  const numbers = parts.flatMap((part) => (part.kind === 'reference' && part.reference.root === 'row' && part.reference.path[0] === 'number' ? [across?.asked[Number(part.reference.path[2])]?.number] : []))
  return parts.every((part) => adds(part) && !(part.kind === 'math' && part.op === '/')) && (parts.some(({ kind }) => kind === 'call') || numbers.length > 0)
    && numbers.every((number) => number !== undefined && number.parts.every(({ calls }) => calls.every(adds)) && number.values.every(({ formula }) => [...partsOf(formula)].every((part) => !(part.kind === 'math' && part.op === '/'))))
}
const valueOf = (expr: Expr): number | null => (expr.kind === 'literal' && expr.type !== 'text' ? Number(expr.value) : null)
/** `turnover < 1000`, which 0 fits too. */
function takesTheLeast(having: Expr | null, question: CheckedQuestion): boolean {
  if (having === null) return false
  if (having.kind === 'logic') return having.op === 'and' ? takesTheLeast(having.left, question) || takesTheLeast(having.right, question) : takesTheLeast(having.left, question) && takesTheLeast(having.right, question)
  if (having.kind !== 'compare') return false
  const [left, right] = [valueOf(having.left), valueOf(having.right)]
  const [of, limit, op] = right !== null ? [having.left, right, having.op] : left !== null ? [having.right, left, ({ '<': '>', '<=': '>=', '>': '<', '>=': '<=' } as Record<string, string>)[having.op] ?? having.op] : [null, 0, '']
  return of !== null && isAddedUp(of, question) && ((op === '<' && limit > 0) || (op === '<=' && limit >= 0) || (op === '==' && limit === 0))
}
/** Times that are often empty. A month without anything is rare, and a question without LIMIT names it (`no-lines.ts`). */
const OFTEN_EMPTY: ReadonlySet<string> = new Set(['day', 'week', 'weekday', 'day_of_month'] satisfies DayPart[])
/** Whether the ones with the least are asked for, and those with nothing have no line. `isEach`: each line is one thing, such as a customer, and no region or state of which there are few. */
export function withoutNone({ limit }: Pick<AskedQuery, 'limit'>, question: CheckedQuestion, askable: Askable): { isEach: boolean } | null {
  const { keys, isGrouped, order: [first], having, tables } = question
  const each = keys.flatMap((key) => (key.kind === 'field' ? [key.field] : []))
  if (!isGrouped || (each.length === 0 && !keys.some((key) => key.kind === 'part' && OFTEN_EMPTY.has(key.part)))) return null
  const isLeast = limit !== null && first !== undefined && !first.isDescending && 'formula' in first.by && isAddedUp(first.by.formula, question)
  if (!isLeast && !takesTheLeast(having, question)) return null
  // `FROM customer LEFT JOIN order`: whoever has none has a line
  if (question.across === undefined && tables.some(({ isOptional }) => isOptional)) return null
  return { isEach: each.some((path) => {
    const at = question.across === undefined ? tableOf(question, askable, path) : null
    return at !== null && (keysOf(at.table).some((key) => key.includes(at.field)) || at.field === 'name' || askable.links.some(({ from }) => from.table === at.table.id && from.fields.includes(at.field)))
  }) }
}
