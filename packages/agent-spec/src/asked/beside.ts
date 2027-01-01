/**
 * `WHERE NOT customer.is_test` of a question for orders that does not say JOIN: the numbers of the map are written like this, and so does whoever has read them. Where one link alone leads there, and
 * each row has at most one behind it, the table is brought along as with LEFT JOIN, so no row counts twice and none is lost. With any other link the question is sent back, as before.
 */
import type { Askable, AskableLink, AskableTable } from './askable.ts'
import { type AskedExpr, type AskedJoin, type AskedQuery, MAX_JOINS } from './parse.ts'
import { wordOf } from './scope.ts'

export function withTablesBeside(query: AskedQuery, askable: Askable): AskedQuery {
  const { from, joins, items, where, groupBy, having, orderBy } = query
  if (from === null) return query
  const tableOf = (name: string): AskableTable | null => { const hits = askable.tables.filter((one) => wordOf(one.name) === wordOf(name)); return hits.length === 1 ? hits[0]! : null }
  const there = [from, ...joins].map((one) => ({ called: one.as ?? one.name, table: tableOf(one.name) }))
  const known = new Set(there.flatMap(({ called, table }) => [called, ...(table ? [table.name, table.title, ...table.also] : [])]).map(wordOf))
  const more: AskedJoin[] = []
  for (const expr of [...items.map((one) => one.expr), ...(where ? [where] : []), ...groupBy, ...(having ? [having] : []), ...orderBy.map((one) => one.expr)].flatMap(namesIn)) {
    if (expr.table === null || known.has(wordOf(expr.table))) continue
    const table = tableOf(expr.table)
    // the same table twice, or one that could be reached in two ways, is for whoever asks to say
    const ways = table === null ? [] : there.flatMap(({ table: other }) => (other ? askable.links.flatMap((link) => waysTo(link, other.id, table.id)) : []))
    if (table === null || ways.length !== 1 || ways[0] !== 'one' || joins.length + more.length >= MAX_JOINS) continue
    known.add(wordOf(expr.table))
    more.push({ name: table.name, as: null, isLeft: true, on: null, isBeside: true, from: expr.from, to: expr.to })
  }
  return more.length === 0 ? query : { ...query, joins: [...joins, ...more] }
}
/** The columns that an expression names. What stands in EXISTS has tables of its own. */
function namesIn(expr: AskedExpr): Array<Extract<AskedExpr, { kind: 'name' }>> {
  switch (expr.kind) {
    case 'name': return [expr]
    case 'call': return [...expr.args, ...(expr.only ? [expr.only] : [])].flatMap(namesIn)
    case 'math': case 'compare': case 'logic': return [expr.left, expr.right].flatMap(namesIn)
    case 'minus': case 'not': case 'missing': case 'like': return namesIn(expr.of)
    case 'between': return [expr.of, expr.low, expr.high].flatMap(namesIn)
    case 'in': return [expr.of, ...expr.values].flatMap(namesIn)
    case 'case': return [...expr.cases.flatMap(({ when, then }) => [when, then]), ...(expr.otherwise ? [expr.otherwise] : [])].flatMap(namesIn)
    default: return []
  }
}
/** How many rows of `wanted` one row of `own` has behind it along this link. Nothing: it does not lead there. */
function waysTo({ from, to, many, when }: AskableLink, own: string, wanted: string): Array<'one' | 'several'> {
  const way = (most: typeof many): 'one' | 'several' => (many === most || many === 'both' || when !== null ? 'several' : 'one')
  return [...(from.table === own && to.table === wanted ? [way('to')] : []), ...(to.table === own && from.table === wanted ? [way('from')] : [])]
}
