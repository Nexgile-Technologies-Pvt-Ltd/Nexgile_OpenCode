/**
 * "Which share of the turnover has each branch?" is written by nearly every model as `100 * sum(net) / (SELECT sum(net) FROM bill)`, and by many as `sum(net) / sum(net) OVER ()` beside GROUP BY. The one
 * was refused because a query stands in another one, the other with a sentence about grouping, and a small model gave up over both (#2481). Where the SELECT inside takes the same rows, each can only mean
 * the sum of all lines: `sum(sum(net)) OVER ()`. Of other rows nothing is guessed.
 */
import type { Spot } from '../expr/tree.ts'
import { FUNCTIONS } from './functions.ts'
import type { AskedExpr, AskedJoin, AskedQuery, AskedTableName } from './parse.ts'
import { mapped, within } from './walk.ts'

/** What stands inside of `(SELECT … FROM …)` beside the lines of a query. */
export interface WholeAsked { expr: AskedExpr; from: AskedTableName; joins: AskedJoin[]; where: AskedExpr | null; spot: Spot }
export const OF_OTHER_ROWS = "A SELECT inside of a column stands for the whole of the same rows, with the same FROM, JOIN and WHERE as the query itself. For a share of it write 100 * sum(net) / sum(sum(net)) OVER (), without a SELECT. For the share of one part of them write 100 * sum(net) FILTER (WHERE kind = 'R') / sum(net). For a whole of other rows ask twice."

type Over = Extract<AskedExpr, { kind: 'over' }>
type Rows = Pick<WholeAsked, 'joins' | 'where'> & { from: AskedTableName }
const bare = (one: unknown): string => JSON.stringify(one, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : value))
const tablesOf = ({ from, joins }: Rows): AskedTableName[] => [from, ...joins]
/** The same table by the name that `names` has for it. One table alone needs none. */
function called(expr: AskedExpr, own: Rows, nameOf: (table: string, at: number) => string | null): AskedExpr {
  const tables = tablesOf(own)
  return mapped(expr, (one) => {
    if (one.kind !== 'name' || one.table === null) return one
    const at = tables.findIndex(({ name, as }) => (as ?? name).toLowerCase() === one.table!.toLowerCase())
    return at < 0 ? one : { ...one, table: nameOf(tables[at]!.name, at) }
  })
}
const allOf = (expr: AskedExpr | null): AskedExpr[] => (expr === null ? [] : expr.kind === 'logic' && expr.op === 'and' ? [...allOf(expr.left), ...allOf(expr.right)] : [expr])
/** Which rows these are, however their tables are called there and in whatever order the conditions stand. */
function rowsOf(own: Rows): string {
  const isAlone = own.joins.length === 0
  const plain = (expr: AskedExpr): string => bare(called(expr, own, (name) => (isAlone ? null : name.toLowerCase()))).toLowerCase()
  return JSON.stringify([tablesOf(own).map(({ name }) => name.toLowerCase()), own.joins.map(({ isLeft, on }) => [isLeft, on && plain(on)]), allOf(own.where).map(plain).sort()])
}
const isLeaf = (expr: AskedExpr): boolean => (expr.kind === 'call' && Object.hasOwn(FUNCTIONS, expr.name)) || (expr.kind === 'name' && expr.table === null) || (expr.kind === 'call' && expr.args.length === 0)
const overAll = (name: string, of: AskedExpr | null, isDistinct: boolean, { from, to }: Spot): Over => ({ kind: 'over', name, of, isDistinct, by: [], upTo: null, from, to })

/** A column alone is no whole, and only a number of the company can be written with brackets too. */
const numberOf = ({ name, from, to }: Leaf): AskedExpr => ({ kind: 'call', name, args: [], isDistinct: false, only: null, from, to })

/**
 * What the whole is beside each line. `isGrouped`: each line is a group, so a sum is one of the sums. `isNamed`: the query writes `b.net`, and then the whole does too. Null: these are other rows, or what is made of them cannot be made of the lines, such as an average.
 */
export function wholeOf({ expr, ...inner }: WholeAsked, outer: Rows, { isGrouped, isNamed }: { isGrouped: boolean; isNamed: boolean }): AskedExpr | null {
  if (rowsOf(inner) !== rowsOf(outer)) return null
  const outside = tablesOf(outer)
  return ofLines(called(expr, inner, (_, at) => (isNamed ? (outside[at]!.as ?? outside[at]!.name) : null)), (leaf) => {
    if (leaf.kind === 'name' || leaf.args.length === 0) return isGrouped ? overAll('sum', numberOf(leaf), false, leaf) : null
    const [of] = leaf.args
    if (isGrouped) return leaf.isDistinct || !['sum', 'count', 'min', 'max'].includes(leaf.name) ? null : overAll(leaf.name === 'count' ? 'sum' : leaf.name, leaf, false, leaf)
    return leaf.only !== null ? null : overAll(leaf.name, of!.kind === 'all' ? null : of!, leaf.isDistinct, leaf)
  })
}
/** The same of the lines of `WITH b AS (SELECT …)`, which have names of their own. */
export const wholeOfLines = (expr: AskedExpr): AskedExpr | null =>
  ofLines(expr, (leaf) => (leaf.kind === 'name' || leaf.args.length === 0 || leaf.only !== null ? null : overAll(leaf.name, leaf.args[0]!.kind === 'all' ? null : leaf.args[0]!, leaf.isDistinct, leaf)))

type Leaf = Extract<AskedExpr, { kind: 'call' | 'name' }>
/** `sum(net) / 100 - sum(cost)`: each of its numbers over the lines. Null as soon as one of them has none. */
function ofLines(expr: AskedExpr, by: (leaf: Leaf) => AskedExpr | null): AskedExpr | null {
  if (expr.kind === 'number') return expr
  if (expr.kind === 'minus') { const of = ofLines(expr.of, by); return of && { ...expr, of } }
  if (expr.kind === 'math') { const [left, right] = [ofLines(expr.left, by), ofLines(expr.right, by)]; return left && right && { ...expr, left, right } }
  if (expr.kind === 'call' && expr.name === 'nullif' && expr.args.length === 2) return ofLines(expr.args[0]!, by)
  return isLeaf(expr) ? by(expr as Leaf) : null
}

/** `sum(net) OVER ()` beside GROUP BY: a group has no `net`, only the sum of it. `isColumn`: it is a column of a table, and no number of the company and no name behind AS. */
export function withSumsOfSums(query: AskedQuery, isColumn: (name: Extract<AskedExpr, { kind: 'name' }>) => boolean): AskedQuery {
  if (query.groupBy.length === 0) return query
  const groups = new Set(query.groupBy.flatMap(within).flatMap((one) => (one.kind === 'name' ? [one.name.toLowerCase()] : [])))
  const named = new Set(query.items.flatMap(({ as }) => (as === null ? [] : [as.toLowerCase()])))
  const made = (expr: AskedExpr): AskedExpr => mapped(expr, (one) => {
    if (one.kind !== 'over' || one.name !== 'sum' || one.of === null) return one
    // `turnover()` is the number of this name, and written without brackets everywhere else
    if (one.of.kind === 'call' && one.of.args.length === 0 && one.of.only === null) return { ...one, of: { kind: 'name', table: null, name: one.of.name, from: one.of.from, to: one.of.to } }
    const all = within(one.of)
    const names = all.flatMap((part) => (part.kind === 'name' ? [part] : []))
    const isOfRows = names.length > 0 && names.every((name) => isColumn(name) && !groups.has(name.name.toLowerCase()) && !(name.table === null && named.has(name.name.toLowerCase())))
    if (!isOfRows || all.some((part) => part.kind === 'call' && (Object.hasOwn(FUNCTIONS, part.name) || part.args.length === 0))) return one
    return { ...one, of: { kind: 'call', name: 'sum', args: [one.of], isDistinct: false, only: null, from: one.of.from, to: one.of.to } }
  })
  return { ...query, items: query.items.map((item) => ({ ...item, expr: made(item.expr) })), orderBy: query.orderBy.map((one) => ({ ...one, expr: made(one.expr) })), ...(query.kept && { kept: made(query.kept) }) }
}
