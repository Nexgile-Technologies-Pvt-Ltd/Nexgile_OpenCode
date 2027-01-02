/**
 * Groups that lie in groups (#2215): Garden, below it Furniture, and below that Chairs. Departments, cost centres, accounts and places are kept in the same way: one table, whose rows point to other
 * rows of it. What is sold hangs at the lowest of them. `g.title = 'Garden'` finds what was booked on Garden itself, so the answer is nothing, or a small number that looks right.
 *
 * `inside(g.title, 'Garden')` is true for a row of Garden and of everything below it, and `level(g.title, 1)` is the main group in which a row lies. Both go up from the group of the row, over the link
 * of the map that says `inside: true`. Each group lies in no more than one, so no row becomes two in this way, and every database can do it.
 */
import type { Expr, Spot } from '../expr/tree.ts'
import type { Askable, AskableLink, AskableTable } from './askable.ts'
import type { CheckedKey } from './check.ts'
import type { AskedExpr, AskedJoin, AskedQuery } from './parse.ts'
import { QueryError } from './problem.ts'
import { wordOf } from './scope.ts'
import { mapped, within } from './walk.ts'

/** So many levels are looked at, the one of the row with them. Whatever lies deeper is counted and named (`below.ts`). */
export const MOST_LEVELS = 10
export const INSIDE = 'inside'
export const LEVEL = 'level'
type Name = Extract<AskedExpr, { kind: 'name' }>
type Call = Extract<AskedExpr, { kind: 'call' }>
const isCall = (expr: AskedExpr): expr is Call => expr.kind === 'call' && (expr.name === INSIDE || expr.name === LEVEL)
const fail = (code: 'wrong_arguments' | 'not_allowed', message: string, { from, to }: Spot): never => { throw new QueryError(code, message, from, to) }

/** The link by which the rows of a table lie in each other. Null: the map says nothing of it, or two of them, and then nobody knows which one is meant. */
export function treeOf({ links }: Pick<Askable, 'links'>, table: string): AskableLink | null {
  const all = links.filter((link) => link.inside === true && link.from.table === table && link.to.table === table)
  return all.length === 1 ? all[0]! : null
}

/** What stands above a row: how the tables are called that are brought along, from the one right above it to the last one. */
const aboveOf = (called: string): string[] => Array.from({ length: MOST_LEVELS - 1 }, (_, at) => `${called} above ${at + 1}`)

/** The query with the rows above, in place of the two functions. It stays as it is when it has neither. */
export function withTrees(query: AskedQuery, askable: Askable): AskedQuery {
  const every = [...query.items.map(({ expr }) => expr), query.where, ...query.groupBy, query.having, ...query.orderBy.map(({ expr }) => expr), ...query.joins.map(({ on }) => on)]
  if (!every.some((expr) => expr !== null && within(expr).some((one) => isCall(one) || one.kind === 'rows'))) return query
  const there = [...(query.from ? [query.from] : []), ...query.joins].map((one) => ({ called: one.as ?? one.name, table: tableNamed(askable, one.name) }))
  const brought = new Map<string, AskedJoin[]>()

  /** The table whose rows lie in each other, by the column that stands in front. */
  const treeAt = (call: Call, column: Name): { called: string; table: AskableTable; link: AskableLink } => {
    const trees = there.flatMap(({ called, table }) => { const link = table && treeOf(askable, table.id); return link ? [{ called, table, link }] : [] })
    const words = ({ called, table }: (typeof trees)[number]): string[] => [called, table.name, table.title, ...table.also].map(wordOf)
    const hits = column.table === null ? trees.filter(({ table }) => Object.hasOwn(table.fields, column.name)) : trees.filter((one) => words(one).includes(wordOf(column.table!)))
    if (hits.length === 1) return hits[0]!
    const all = askable.tables.filter(({ id, seen }) => seen !== null && treeOf(askable, id) !== null).map(({ name }) => name)
    const known = all.length === 0 ? 'The map names no table whose rows lie in each other.' : `The map says so of ${all.join(' and ')}: bring it in with JOIN, and name a column of it.`
    return fail('not_allowed', `${call.name}() goes up from a row to the one in which it lies, as a product group lies in a larger one. ${known}`, call)
  }
  const argsOf = (call: Call): { column: Name; others: AskedExpr[] } => {
    const [column, ...others] = call.args
    const how = call.name === INSIDE ? `inside(group.title, 'Garden'): the column of the group, and the one that is meant with everything below it.` : 'level(group.title, 1): the column of the group, and 1 for the main group, 2 for the one below it.'
    if (column?.kind !== 'name' || others.length === 0 || call.only !== null) return fail('wrong_arguments', `Write ${how}`, call)
    if (call.name === INSIDE ? !others.every(({ kind }) => kind === 'text' || kind === 'number') : others.length !== 1 || levelIn(others[0]!) === null) return fail('wrong_arguments', `Write ${how}${call.name === LEVEL ? ` There are ${MOST_LEVELS} levels at most.` : ''}`, call)
    return { column, others }
  }
  const bring = ({ called, table, link }: ReturnType<typeof treeAt>, { from, to }: Spot): string[] => {
    const above = aboveOf(called)
    if (!brought.has(wordOf(called))) {
      const side = (of: string, name: string): AskedExpr => ({ kind: 'name', table: of, name, from, to })
      const all = (parts: AskedExpr[]): AskedExpr => parts.reduce((left, right): AskedExpr => ({ kind: 'logic', op: 'and', left, right, from, to }))
      const same = (own: string, other: string, fields: readonly string[]): AskedExpr => all(link.to.fields.map((name, at): AskedExpr => ({ kind: 'compare', op: '=', left: side(own, name), right: side(other, fields[at]!), from, to })))
      brought.set(wordOf(called), above.map((own, at): AskedJoin => ({ name: table.name, as: own, isLeft: true, isBeside: true, isAbove: true, on: same(own, at === 0 ? called : above[at - 1]!, link.from.fields), from, to })))
    }
    return above
  }
  const made = (expr: AskedExpr): AskedExpr => mapped(expr, (one) => {
    // the tables inside of EXISTS are looked at by themselves
    if (one.kind === 'rows') return { ...one, query: withTrees(one.query, askable) }
    if (!isCall(one)) return one
    const { column, others } = argsOf(one)
    const tree = treeAt(one, column)
    const spot = { from: one.from, to: one.to }
    const at = [tree.called, ...bring(tree, spot)].map((of): Name => ({ kind: 'name', table: of, name: column.name, ...spot }))
    if (one.name === LEVEL) return { kind: 'level', level: levelIn(others[0]!)!, of: at, keys: [tree.called, ...aboveOf(tree.called)].map((of) => ({ kind: 'name', table: of, name: tree.link.to.fields[0]!, ...spot })), ...spot }
    return at.map((of): AskedExpr => (others.length === 1 ? { kind: 'compare', op: '=', left: of, right: others[0]!, ...spot } : { kind: 'in', of, values: others, ...spot })).reduce((left, right): AskedExpr => ({ kind: 'logic', op: 'or', left, right, ...spot }))
  })
  const changed = {
    ...query,
    items: query.items.map((item) => ({ ...item, expr: made(item.expr) })),
    where: query.where && made(query.where), groupBy: query.groupBy.map(made), having: query.having && made(query.having),
    orderBy: query.orderBy.map((one) => ({ ...one, expr: made(one.expr) })),
  }
  return { ...changed, joins: [...query.joins, ...[...brought.values()].flat()] }
}
const levelIn = (expr: AskedExpr): number | null => (expr.kind === 'number' && /^\d{1,2}$/.test(expr.value) && Number(expr.value) >= 1 && Number(expr.value) <= MOST_LEVELS ? Number(expr.value) : null)
function tableNamed({ tables }: Askable, name: string): AskableTable | null {
  for (const words of [({ name: own, id }: AskableTable) => [own, id], ({ title, also }: AskableTable) => [title, ...also]]) {
    const hits = tables.filter((table) => words(table).some((word) => wordOf(word) === wordOf(name)))
    if (hits.length > 0) return hits.length === 1 ? hits[0]! : null
  }
  return null
}

/** Where a level stands: the first of these whose condition holds says the field, and `own` when none does. Whoever lies higher than the level that is asked for is shown as what they are. */
export function placesOfLevel({ level, fields, keys }: Extract<CheckedKey, { kind: 'level' }>): { above: Array<{ when: Expr; field: string }>; own: string } {
  const at = { from: 0, to: 0 }
  const isThere = (key: string): Expr => ({ kind: 'not', of: { kind: 'call', name: 'is_missing', args: [{ kind: 'reference', reference: { root: 'row', path: [key] }, ...at }], ...at }, ...at })
  return { above: keys.flatMap((key, height) => (height < level ? [] : [{ when: isThere(key), field: fields[height - level + 1]! }])).toReversed(), own: fields[0]! }
}
