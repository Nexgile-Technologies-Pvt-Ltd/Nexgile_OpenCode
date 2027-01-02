/**
 * Which tables a statement reads, and which columns of them (CMP-8, #2440): what a query that a person wrote rests on, so that somebody can say when one of them is gone.
 *
 * It says only what stands in the statement. Whether a name is a column at all is for whoever knows the tables: `sysdate` is none, and a column that stands there without its table can lie in each
 * of those beside it. Nothing here refuses a statement (that is check.ts), and nothing here is sent anywhere.
 */
import { init, Parser } from '@guanmingchiu/sqlparser-ts'
import { type DatabaseEngine, isTangled } from '@nexgile/agent-ontology/from-sql'
import { WRITING, type SystemKind } from './systems.ts'

/** `shown`: it comes out as it is, one line for each row. `compared`: it only says which rows count. `made`: something is made of it, such as a sum or a group, or nobody can say more. */
export type Use = 'shown' | 'compared' | 'made'

export interface StatementReads {
  /** The parts of each name as the database takes them: capitals and small letters count where they do there. */
  tables: string[][]
  /** Columns with the tables in which each can lie, by their place in `tables`: one when it is written with its table, or when there is no other. */
  columns: Array<{ name: string; of: number[]; use: Set<Use> }>
  /** The tables of which the statement takes all columns (`select *`). */
  whole: number[]
  /** Those of `whole` whose columns come out as they are. */
  wholeShown: number[]
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Part = { [key: string]: Json }
interface Ident { value: string; quote_style: string | null }
/** What a name stands for behind "from". `table` null: a table that the statement makes itself, or a list in a row. */
interface Named { as: string; written: readonly string[]; table: number | null }
interface Scope { tables: Named[]; outer: Scope | null; /** The tables that a `with` gives. */ own: ReadonlySet<string>; /** Names that the statement gives to its columns. */ given: ReadonlySet<string> }

const MOST_LETTERS = 50_000
const isPart = (value: Json | undefined): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value)
const isQuery = (value: Part): boolean => 'body' in value && 'locks' in value
const isIdent = (value: Json | undefined): value is Part & { value: string } => isPart(value) && typeof value.value === 'string' && 'quote_style' in value
/** A name that is no column and no table: of a function, of a type, of something that the statement calls so itself. */
const NO_COLUMNS = new Set(['data_type', 'field_type', 'type', 'alias', 'window_name', 'named_window', 'span', 'token', 'hints', 'settings', 'format_clause'])
/** They take the part of a date as if it were a column: `datediff(day, …)`. */
const TAKES_PART_OF_DATE = /^(?:date_?(?:diff|add|sub|part|name|trunc|bucket)(?:_big)?|timestamp_?(?:diff|add|sub|trunc)|time_?(?:diff|add|slice|trunc)|last_day|next_day|extract)$/i

const ADDS = /^(?:count|sum|avg|mean|median|mode|min|max|every|any_value|stdevp?|varp?|grouping|sumif|countif|count_if|(?:\w+_)?agg|listagg|(?:approx|percentile|stddev|var|variance|covar|corr|regr|bit|bool|logical|array|string|json|object|min|max)(?:_\w+)?)$/i

const dialectOf = (engine: DatabaseEngine): string | null => {
  if (engine === 'oracle' || engine === 'mysql') return engine
  if (engine === 'mariadb') return 'mysql'
  return Object.hasOwn(WRITING, engine) ? WRITING[engine as SystemKind].dialect : null
}

let isReady = false
/** Once before the first statement is read: the reader has to be loaded. */
export async function readyToRead(): Promise<void> {
  if (!isReady) await init()
  isReady = true
}

/** Null: this is no statement of that database that only reads, or nobody here can read it. */
export function readsOf(engine: DatabaseEngine, statement: string): StatementReads | null {
  if (!isReady) throw new Error('readyToRead() comes first')
  const dialect = dialectOf(engine)
  if (dialect === null || statement.length > MOST_LETTERS || isTangled(statement)) return null
  let all: Json[]
  try {
    all = JSON.parse(Parser.parseToJson(statement.trim().replace(/;\s*$/, ''), dialect as Parameters<typeof Parser.parseToJson>[1])) as Json[]
  } catch {
    return null
  }
  const [first] = all
  if (all.length !== 1 || !isPart(first) || !isPart(first.Query)) return null
  const reading = new Reading(engine)
  reading.query(first.Query, null)
  return reading.found()
}

class Reading {
  private readonly tables = new Map<string, { parts: string[]; at: number }>()
  private readonly columns = new Map<string, { name: string; of: number[]; use: Set<Use> }>()
  private readonly whole = new Set<number>()
  private readonly wholeShown = new Set<number>()
  /** What the part that is being read does with a column. */
  private use: Use = 'made'

  constructor(private readonly engine: DatabaseEngine) {}

  found(): StatementReads {
    return { tables: [...this.tables.values()].map(({ parts }) => parts), columns: [...this.columns.values()], whole: [...this.whole], wholeShown: [...this.wholeShown] }
  }

  /** PostgreSQL makes a name without quotes small, Oracle and Snowflake write it in capitals, and the others do not tell the two apart. */
  private nameOf({ value, quote_style: quote }: Ident): string {
    if (quote !== null) return value
    if (this.engine === 'postgresql' || this.engine === 'redshift') return value.toLowerCase()
    return this.engine === 'oracle' || this.engine === 'snowflake' ? value.toUpperCase() : value
  }
  private identsIn(name: Json | undefined): string[] | null {
    if (!Array.isArray(name) || name.length === 0) return null
    const all = name.map((one) => (isPart(one) && isIdent(one.Identifier) ? this.nameOf(one.Identifier as unknown as Ident) : null))
    return all.every((one) => one !== null) ? all : null
  }

  private as(use: Use, work: () => void): void {
    const before = this.use
    this.use = use
    work()
    this.use = before
  }

  query(query: Part, outer: Scope | null): void {
    // what a query inside of a condition gives is made of its columns all the same
    this.as('made', () => this.parts(query, outer))
  }

  private parts(query: Part, outer: Scope | null): void {
    const { with: withs, body, order_by: order, ...rest } = query
    const own = new Set(outer?.own)
    if (isPart(withs)) {
      for (const cte of (withs.cte_tables as Part[] | null) ?? []) {
        const name = isPart(cte.alias) && isIdent(cte.alias.name) ? this.nameOf(cte.alias.name as unknown as Ident).toLowerCase() : null
        // one that asks itself knows its own name, and each one those before it
        const known = new Set(name !== null && withs.recursive === true ? [...own, name] : own)
        if (isPart(cte.query)) this.query(cte.query, { tables: [], outer, own: known, given: new Set() })
        if (name !== null) own.add(name)
      }
    }
    const inside = this.body(body!, { tables: [], outer, own, given: new Set() })
    // an order names what comes out first, and the columns of the tables after it
    this.walk(order ?? null, inside)
    this.walk(rest, inside)
  }

  /** What stands behind the statement knows the tables of it. */
  private body(body: Json, scope: Scope): Scope {
    if (!isPart(body)) return scope
    const [[kind, inside]] = Object.entries(body) as [[string, Json]]
    if (!isPart(inside)) return scope
    if (kind === 'Query') {
      this.query(inside, scope)
      return scope
    }
    if (kind === 'SetOperation') {
      // the names of the first one are those that come out
      const first = this.body(inside.left!, { ...scope, tables: [] })
      this.body(inside.right!, { ...scope, tables: [] })
      return { ...scope, tables: [], given: first.given }
    }
    if (kind !== 'Select') {
      this.walk(inside, scope)
      return scope
    }
    const { projection, from, group_by: groups, having, qualify, selection, ...rest } = inside
    const isOutside = scope.outer === null && !this.isGrouped(inside)
    const own: Scope = { ...scope, tables: [] }
    for (const one of (from as Part[] | null) ?? []) this.joined(one, own)
    for (const one of (projection as Part[] | null) ?? []) {
      if (isPart(one) && 'Wildcard' in one) for (const { table } of own.tables) if (table !== null) this.all(table, isOutside)
      this.as(isOutside && isPlain(one) ? 'shown' : 'made', () => this.walk(one, own))
    }
    this.as('compared', () => this.walk(selection ?? null, own))
    this.walk(rest, own)
    const given = new Set(((projection as Part[] | null) ?? []).flatMap((one) => (isPart(one) && isPart(one.ExprWithAlias) && isIdent(one.ExprWithAlias.alias) ? [this.nameOf(one.ExprWithAlias.alias as unknown as Ident).toLowerCase()] : [])))
    const named = { ...own, given }
    this.walk([groups ?? null, having ?? null, qualify ?? null], named)
    return named
  }

  /** One line stands for several rows then, and each column beside a number is a group. */
  private isGrouped({ distinct, group_by: groups, projection }: Part): boolean {
    const isList = isPart(groups) && Array.isArray(groups.Expressions) && Array.isArray(groups.Expressions[0]) && groups.Expressions[0].length === 0
    return (distinct ?? null) !== null || ((groups ?? null) !== null && !isList) || this.adds(projection ?? null)
  }

  /** A sum, a count and their like, outside of a query of its own. */
  private adds(value: Json): boolean {
    if (Array.isArray(value)) return value.some((one) => this.adds(one))
    if (!isPart(value) || isQuery(value)) return false
    if (isPart(value.Function) && ADDS.test(this.identsIn(value.Function.name)?.at(-1) ?? '')) return true
    return Object.values(value).some((one) => this.adds(one))
  }

  private joined({ relation, joins, ...rest }: Part, scope: Scope): void {
    this.factor(relation!, scope)
    for (const join of (joins as Part[] | null) ?? []) this.factor(join.relation!, scope)
    // what two tables are joined by can name each of them
    for (const { relation: _, ...join } of (joins as Part[] | null) ?? []) this.as('compared', () => this.walk(join, scope))
    this.walk(rest, scope)
  }

  private factor(factor: Json, scope: Scope): void {
    if (!isPart(factor)) return
    const [[kind, inside]] = Object.entries(factor) as [[string, Json]]
    if (!isPart(inside)) return
    const { alias, name, ...rest } = inside
    const as = isPart(alias) && isIdent(alias.name) ? this.nameOf(alias.name as unknown as Ident) : null
    const columnsNamed = isPart(alias) && Array.isArray(alias.columns) && alias.columns.length > 0
    const opaque = (): void => { scope.tables.push({ as: as ?? '', written: [], table: null }) }
    if (kind === 'Table') {
      const parts = this.identsIn(name)
      const first = parts?.[0]
      const isListInRow = parts !== null && parts.length > 1 && scope.tables.some((one) => same(one.as, first!))
      this.walk(rest, scope)
      if (parts === null || isPart(rest.args) || isListInRow || (parts.length === 1 && scope.own.has(first!.toLowerCase()))) {
        scope.tables.push({ as: as ?? parts?.at(-1) ?? '', written: [], table: null })
        return
      }
      const key = JSON.stringify(parts)
      const known = this.tables.get(key) ?? { parts, at: this.tables.size }
      this.tables.set(key, known)
      // behind `orders as o (a, b)` the columns have other names
      scope.tables.push({ as: as ?? parts.at(-1)!, written: parts, table: columnsNamed ? null : known.at })
      return
    }
    if (kind === 'NestedJoin' && isPart(inside.table_with_joins)) return this.joined(inside.table_with_joins, scope)
    if (kind === 'Pivot' || kind === 'Unpivot' || kind === 'MatchRecognize') {
      // what comes out has columns that nobody can tell from those of the table
      const turned: Scope = { ...scope, tables: [] }
      this.factor(inside.table!, turned)
      for (const { table } of turned.tables) if (table !== null) this.whole.add(table)
      return opaque()
    }
    if (kind === 'Derived' && isPart(inside.subquery)) this.query(inside.subquery, scope)
    else this.walk(rest, scope)
    opaque()
  }

  private walk(value: Json, scope: Scope): void {
    if (Array.isArray(value)) return value.forEach((one) => this.walk(one, scope))
    if (!isPart(value)) return
    if (isQuery(value)) return this.query(value, scope)
    if ('relation' in value && 'joins' in value) return this.joined(value, scope)
    for (const [key, inside] of Object.entries(value)) {
      if (NO_COLUMNS.has(key)) continue
      if (key === 'Identifier') this.column([inside], scope)
      else if (key === 'CompoundIdentifier') this.column(inside as Json[], scope)
      else if (key === 'Using' && Array.isArray(inside)) for (const one of inside) this.alone(this.identsIn(one)?.at(-1), scope)
      else if (key === 'QualifiedWildcard') this.allOf(inside as Json[], scope)
      else if (key === 'Function' && isPart(inside)) this.called(inside, scope)
      else this.walk(inside, scope)
    }
  }

  private called({ name, args, ...rest }: Part, scope: Scope): void {
    const called = this.identsIn(name)?.at(-1) ?? ''
    const list = isPart(args) && isPart(args.List) && Array.isArray(args.List.args) ? args.List.args : null
    if (list && TAKES_PART_OF_DATE.test(called)) this.walk(list.filter((one) => !(isPart(one) && isPart(one.Unnamed) && isPart(one.Unnamed.Expr) && isIdent(one.Unnamed.Expr.Identifier) && isPartOfDate(one.Unnamed.Expr.Identifier.value))), scope)
    else this.walk(args ?? null, scope)
    this.walk(rest, scope)
  }

  private column(parts: readonly Json[], scope: Scope): void {
    const names = parts.flatMap((one) => (isIdent(one) ? [this.nameOf(one as unknown as Ident)] : []))
    if (names.length !== parts.length || names.length === 0) return
    if (names.length === 1) return this.alone(names[0], scope)
    // `s.orders.amount`, `o.amount`, and `o.address.city` with a field inside of a column
    for (let now: Scope | null = scope; now; now = now.outer) {
      for (let cut = names.length - 1; cut > 0; cut--) {
        const before = names.slice(0, cut)
        const named = now.tables.find(({ as, written }) => (cut === 1 ? same(as, before[0]!) : written.length >= cut && before.every((one, at) => same(one, written[written.length - cut + at]!))))
        if (!named) continue
        if (named.table !== null) this.needs(names[cut]!, [named.table])
        return
      }
    }
    // no table has this name, so it is a field inside of a column
    this.alone(names[0], scope)
  }

  /** A column without its table: it lies in one of those beside it, or around it. */
  private alone(name: string | undefined, scope: Scope): void {
    if (name === undefined || name.startsWith('@') || scope.given.has(name.toLowerCase())) return
    const of: number[] = []
    for (let now: Scope | null = scope; now; now = now.outer) {
      // it can be a column of something that the statement makes itself, and then nobody can say more
      if (now.tables.some(({ table }) => table === null)) return
      of.push(...now.tables.map(({ table }) => table!))
    }
    if (of.length > 0) this.needs(name, [...new Set(of)])
  }

  private all(table: number, isShown: boolean): void {
    this.whole.add(table)
    if (isShown) this.wholeShown.add(table)
  }

  private allOf([of]: Json[], scope: Scope): void {
    const parts = isPart(of) ? this.identsIn(of.ObjectName) : null
    for (let now: Scope | null = scope; parts && now; now = now.outer) {
      const named = now.tables.find(({ as, written }) => (parts.length === 1 && same(as, parts[0]!)) || (written.length > 0 && JSON.stringify(written) === JSON.stringify(parts)))
      if (!named) continue
      if (named.table !== null) this.all(named.table, this.use === 'shown')
      return
    }
  }

  private needs(name: string, of: number[]): void {
    const key = JSON.stringify([name, of])
    const known = this.columns.get(key) ?? { name, of, use: new Set<Use>() }
    known.use.add(this.use)
    this.columns.set(key, known)
  }
}

/** `o.amount`, `amount as total` and `o.*`: nothing is made of it. */
const isPlain = (one: Part): boolean => {
  const inside = isPart(one.ExprWithAlias) ? one.ExprWithAlias.expr : (one.UnnamedExpr ?? null)
  return 'QualifiedWildcard' in one || (isPart(inside) && ('Identifier' in inside || 'CompoundIdentifier' in inside))
}
const same = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase()
const PARTS_OF_DATE = /^(?:y|yy|yyyy|year|iso_?year|q|qq|quarter|m|mm|mon|month|w|wk|ww|week|iso_?week|isowk|d|dd|day|days|dayofyear|dy|doy|dayofweek|dow|weekday|dw|h|hh|hour|hours|mi|n|minute|minutes|s|ss|second|seconds|ms|millisecond|milliseconds|us|mcs|microsecond|microseconds|ns|nanosecond|epoch|century|decade)$/i
const isPartOfDate = (name: string): boolean => PARTS_OF_DATE.test(name)
