/**
 * Rows of other tables that only say which rows of a question count: `EXISTS (SELECT 1 FROM ticket t WHERE t.customer = c.id AND t.state = 'open')`. And how a JOIN becomes a table of the
 * question, which is the same inside of it and outside.
 */
import type { Expr, Spot } from '../expr/tree.ts'
import { withRates } from '../meanings/index.ts'
import type { Askable } from './askable.ts'
import type { CheckedChoice, CheckedTable } from './check.ts'
import { partsOfAnd, textsIn } from './outside.ts'
import { AS_THEY_STAND, type AskedExpr, type AskedJoin } from './parse.ts'
import { QueryError, type QueryCode } from './problem.ts'
import type { SaidDays } from '../working-days/index.ts'
import { both, compare, not, type PeriodUsed, Rows } from './rows.ts'
import { type JoinedBy, partnerOf, refTo, Scope, type UsedColumn, type UsedTable, wordOf } from './scope.ts'
import { leadsToOne } from './ways.ts'

const fail = (code: QueryCode, message: string, { from, to }: Spot): never => { throw new QueryError(code, message, from, to) }
const spotOf = ({ from, to }: Spot): Spot => ({ from, to })

/** The table behind a JOIN, and how it belongs to one before it. */
export function joined(join: AskedJoin, scope: Scope, rows: Rows): CheckedTable {
  const own = scope.add(join, join.isLeft)
  const parts = join.on === null ? null : partsOfAnd(join.on)
  const pairs: Array<readonly [UsedColumn, UsedColumn]> = []
  const others: AskedExpr[] = []
  for (const part of parts ?? []) {
    if (part.kind === 'compare' && part.op === '=' && part.left.kind === 'name' && part.right.kind === 'name') pairs.push([part.left, part.right].map((side) => scope.column(side.table, side.name, side)) as [UsedColumn, UsedColumn])
    else others.push(part)
  }
  const by = scope.link(own, parts === null ? null : pairs, join)
  scope.joins.set(own, by)
  // some say of the highest group that it lies in itself, and then it would have a level below itself
  const isOther = join.isAbove ? [not(both(by.pairs.map(([mine]) => { const at = (used: UsedTable) => refTo({ used, name: mine, field: used.table.fields[mine]!, path: `${used.as}.${mine}` }, join); return compare('==', at(own), at(by.other), join) }))!)] : []
  return { as: own.as, id: own.table.id, isOptional: join.isLeft, ...(join.isAbove && { isAbove: true as const }), on: onOf(scope.askable, own, by, [...others.map((one) => withRates(rows.condition(one), scope.ratesAt)), ...isOther], join) }
}
function onOf(askable: Askable, own: UsedTable, by: JoinedBy, others: readonly Expr[], spot: Spot): NonNullable<CheckedTable['on']> {
  const when = by.link.when === null ? [] : [whenOf(by.link.from.table === own.table.id ? own : by.other, by.link.when, spot)]
  return { pairs: by.pairs.map(([mine, theirs]) => [`${own.as}.${mine}`, `${by.other.as}.${theirs}`] as const), only: both([...when, ...others]), ...(by.keys && { keys: by.keys }), ...partnerOf(askable, by) }
}
function whenOf(used: UsedTable, { field, equals }: { field: string; equals: string | number | boolean }, spot: Spot): Expr {
  const own = refTo({ used, name: field, field: used.table.fields[field]!, path: `${used.as}.${field}` }, spot)
  if (typeof equals === 'boolean') return equals ? own : not(own)
  return compare('==', own, typeof equals === 'number' ? { kind: 'literal', type: 'whole', value: String(equals), ...spotOf(spot) } : { kind: 'literal', type: 'text', value: equals, ...spotOf(spot) }, spot)
}

/** The choices of one query. Each table in them has a name of its own, behind those of the query outside. */
export class Choices {
  readonly periods: PeriodUsed[] = []
  readonly words = new Set<string>()
  readonly workingDays = new Set<SaidDays | null>()
  private readonly scopes: Scope[] = []
  private readonly by: JoinedBy[] = []
  private readonly outside: Scope
  private readonly today: () => string

  constructor(outside: Scope, today: () => string) {
    this.outside = outside
    this.today = today
  }

  /** The tables that only choose. */
  used(): UsedTable[] { return this.scopes.flatMap(({ used }) => used) }
  /** The links of the map inside of them, and those that bring them to the tables outside. */
  links(): string[] { return [...this.scopes.flatMap(({ joins }) => [...joins.values()]), ...this.by].map(({ link }) => link.id) }

  /**
   * The two have to be equal along a link of the map, as in a JOIN, and everything else inside is about its own tables. `c.id IN (SELECT t.customer FROM ticket t WHERE t.state = 'open')` says the same.
   */
  chosen(choice: Choice): CheckedChoice {
    try {
      return this.inside(choice)
    } catch (error) {
      const easier = error instanceof QueryError && ['unknown_table', 'unknown_link', 'not_allowed', 'wrong_arguments'].includes(error.code) ? this.withoutIt(choice) : null
      throw easier === null ? error : new QueryError((error as QueryError).code, `${(error as QueryError).message} ${easier}`, (error as QueryError).from, (error as QueryError).to)
    }
  }
  /** "Only companies" of the bills: a small model looked for the customer of each bill with EXISTS, and lost every round over the tables between (#2481). Null: what is looked for can have several rows. */
  private withoutIt({ query, isNot }: Choice): string | null {
    const [table, ...more] = this.outside.askable.tables.filter(({ name }) => wordOf(name) === wordOf(query.from?.name ?? ''))
    const home = table && more.length === 0 && !isNot && query.joins.length === 0 ? this.outside.named.find((one) => leadsToOne(one.table.id, table.id, this.outside.askable)) : undefined
    if (table === undefined || home === undefined || this.outside.isCalled(table.name)) return null
    const field = (query.where === null ? [] : partsOfAnd(query.where)).flatMap((part) => (part.kind === 'compare' && part.right.kind === 'text' ? namesIn(part) : [])).find(({ name }) => Object.hasOwn(table.fields, name))?.name
    return `It is easier without EXISTS, because a row of ${home.called} belongs to one ${table.name} at most: leave EXISTS out, and put the condition into WHERE of the query itself, ${field === undefined ? `with ${table.name}. in front of its column` : `such as ${table.name}.${field} = '…'`}. The tables between are brought along.`
  }
  private inside({ of, query, isNot, from, to }: Choice): CheckedChoice {
    const spot = { from, to }
    const inner = new Scope(this.outside.askable, this.outside.used.length + this.used().length)
    this.scopes.push(inner)
    const rows = new Rows(inner, this.today, () => null)
    for (const { as, name, ...at } of [query.from!, ...query.joins]) {
      const called = as ?? name
      if (this.outside.used.some((one) => wordOf(one.called) === wordOf(called))) fail('two_meanings', `"${called}" is a table of the query outside already. Give the one inside a name of its own: FROM ${name} AS a.`, at)
      this.outside.inside.set(wordOf(called), name)
    }
    inner.add(query.from!)
    const others = query.joins.map((join) => joined(join, inner, rows))
    rows.fixed = textsIn(inner, query.where)

    // behind `FROM order a` the name "order" is the table around it, also though "a" is made of the same one
    const isAround = ({ table }: NamedColumn): boolean => table !== null && !inner.isCalled(table) && this.outside.isCalled(table)
    const columnAt = (side: NamedColumn): { column: UsedColumn; isInner: boolean } => {
      const isInner = !isAround(side) && (inner.has(side.table, side.name) || !this.outside.has(side.table, side.name))
      return { column: (isInner ? inner : this.outside).column(side.table, side.name, side), isInner }
    }
    const pairs: Array<readonly [UsedColumn, UsedColumn]> = []
    const conditions: Expr[] = []
    for (const part of query.where === null ? [] : partsOfAnd(query.where)) {
      if (part.kind === 'compare' && part.op === '=' && part.left.kind === 'name' && part.right.kind === 'name') {
        const [left, right] = [columnAt(part.left), columnAt(part.right)]
        if (left.isInner !== right.isInner) { pairs.push(left.isInner ? [left.column, right.column] : [right.column, left.column]); continue }
      }
      const outside = namesIn(part).find((one) => isAround(one) || (!inner.has(one.table, one.name) && this.outside.has(one.table, one.name)))
      // "within 14 days after the parcel had left": no side of it can go outside
      const inside = outside === undefined ? undefined : namesIn(part).find((one) => !isAround(one) && inner.has(one.table, one.name))
      if (outside && inside) {
        const { called, table } = inner.column(inside.table, inside.name, inside).used
        fail('not_allowed', `This condition is about a row outside and one inside of EXISTS, and there the two are only brought together by "=" along a link of the map. Leave EXISTS out: JOIN ${table.name}${called === table.name ? '' : ` ${called}`} ON this link, and put the condition into WHERE of the query itself. When a row has several of ${table.name}, count(DISTINCT …) counts it once.${alike(part)}`, outside)
      }
      if (outside) fail('not_allowed', `Inside of EXISTS and IN the two are brought together by "=" along a link of the map, and every other condition is about the tables inside. Put the one with "${outside.table === null ? '' : `${outside.table}.`}${outside.name}" outside.${alike(part)}`, outside)
      conditions.push(rows.condition(part))
    }
    inner.allInFull()
    if (of !== null) {
      const [item, ...more] = query.items
      if (more.length > 0 || item!.expr.kind !== 'name') return fail('wrong_arguments', 'Behind IN stands SELECT with one column: customer IN (SELECT customer FROM ticket WHERE …).', item!)
      pairs.push([inner.column(item!.expr.table, item!.expr.name, item!.expr), this.outside.column(of.table, of.name, of)])
    }
    // the table inside that the link names. Without one the sentence says which links there are
    const own = pairs[0]?.[0].used ?? inner.used[0]!
    const by = this.outside.link(own, pairs, spot)
    this.by.push(by)
    this.periods.push(...rows.periods)
    for (const word of rows.words) this.words.add(word)
    for (const one of rows.workingDays) this.workingDays.add(one)
    const on = onOf(this.outside.askable, own, by, [], spot)
    const tables = rooted([{ as: inner.used[0]!.as, id: inner.used[0]!.table.id, isOptional: false, on: null }, ...others], own.as, conditions)
    return { isNot, tables: [{ ...tables[0]!, on }, ...tables.slice(1)], where: both(conditions.map((one) => withRates(one, inner.ratesAt))) }
  }
}

/** `p.code = right(c.code, 4)`: the two are the same one, and somebody makes them alike by hand. */
const alike = (part: AskedExpr): string => (part.kind === 'compare' && part.op === '=' && [part.left, part.right].some(({ kind }) => kind === 'call') ? ` ${AS_THEY_STAND}` : '')
type NamedColumn = Extract<AskedExpr, { kind: 'name' }>
export type Choice = Extract<AskedExpr, { kind: 'rows' }> & { isNot: boolean }
/** `EXISTS (…)`, `NOT EXISTS (…)`, `a IN (SELECT …)` and `a NOT IN (SELECT …)`. */
export function choiceIn(part: AskedExpr, isNot = false): Choice | null {
  return part.kind === 'not' ? choiceIn(part.of, !isNot) : part.kind === 'rows' ? { ...part, isNot } : null
}
function namesIn(expr: unknown): NamedColumn[] {
  if (typeof expr !== 'object' || expr === null) return []
  return (expr as { kind?: unknown }).kind === 'name' ? [expr as NamedColumn] : Object.values(expr).flatMap(namesIn)
}
/** The same tables with another one as the first. All of them are brought together by JOIN, so it does not matter which one begins: what stands behind ON is a condition of all of them. */
function rooted(tables: readonly CheckedTable[], root: string, conditions: Expr[]): CheckedTable[] {
  if (tables[0]!.as === root) return [...tables]
  // what stands above a group takes no row out, and stays behind it
  const above = tables.filter(({ isAbove }) => isAbove)
  if (above.length > 0) return [...rooted(tables.filter(({ isAbove }) => !isAbove), root, conditions), ...above]
  const made: CheckedTable[] = [{ ...tables.find(({ as }) => as === root)!, on: null }]
  const isIn = (as: string): boolean => made.some((one) => one.as === as)
  const open = tables.filter(({ on }) => on !== null)
  while (open.length > 0) {
    const at = open.findIndex(({ as, on }) => isIn(as) || isIn(on!.pairs[0]![1].split('.')[0]!))
    const [{ as, id, on }] = open.splice(at, 1) as [CheckedTable & { on: NonNullable<CheckedTable['on']> }]
    if (on.only) conditions.push(on.only)
    const other = on.pairs[0]![1].split('.')[0]!
    if (isIn(as)) made.push({ as: other, id: tables.find((one) => one.as === other)!.id, isOptional: false, on: { pairs: on.pairs.map(([own, one]) => [one, own] as const), only: null, ...(on.keys && { keys: { own: on.keys.other, other: on.keys.own } }), ...(on.finds && { finds: on.finds === 'own' ? 'other' : 'own', link: on.link!, ...(on.missing && { missing: on.missing }) }) } })
    else made.push({ as, id, isOptional: false, on: { ...on, only: null } })
  }
  return made
}
