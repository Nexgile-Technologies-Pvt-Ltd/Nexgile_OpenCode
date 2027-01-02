/**
 * One query with everything that stands below it: the tables behind views over views, which rows count, and what each column of the answer is. A column
 * is a value of a row, a group, or a number over many rows, and only the last one can become a number of the map.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import type { WrittenDay } from '@nexgile/agent-spec/schema'
import { functionsIn, isSum } from '../from-models/formula.ts'
import { Notes, type Columns, type Found, type Names } from '../from-models/scope.ts'
import type { ColumnKind } from '../from-sql/describe.ts'
import { all, bare, call, column, columnsOf, type ColumnName } from '../from-models/tree.ts'
import { Untold } from '../from-models/why.ts'
import { Formula, withCondition } from '../from-models/sql/formula.ts'
import { partsIn, type Name, type Sql } from '../from-models/sql/parse.ts'
import { OR_ELSE, Rows, type Engine } from '../from-models/sql/rows.ts'
import { dayOf, groupedBy, isSameColumn, type DayFound, type GroupDay } from './days.ts'
import { isOverRows, type Output, type Query, type Source } from './read.ts'

export interface QueryTable {
  /** As everybody here calls it: the name in its source. */
  id: string
  columns: ReadonlyMap<string, { kind?: ColumnKind; canBeMissing: boolean; /** Days stand there as digits. */ written?: WrittenDay }>
  /** Columns that are unique together. Without one, nobody knows whether a join brings a row twice. */
  keys: readonly (readonly string[])[]
}
/** What stands behind a name in a query. `tables`: how the names inside of a view are looked up. */
export type Looked = { is: 'table'; table: QueryTable } | { is: 'query'; id: string; query: Query; tables: Tables } | { is: 'closed' }
export type Tables = (name: readonly Name[]) => Looked

/** A table whose amounts of several currencies are changed by another one. */
export interface RatesFound {
  table: string
  currency: string
  since: string
  rate: string
  where: Expr | null
  /** The amounts that are changed, and the column with their currency. It can stand in another table. */
  amounts: ColumnName[]
  of: ColumnName
  /** The day whose rate counts. */
  day: ColumnName
}

/** A number in the answer of a query. */
export interface NumberOut {
  formula: Expr
  /** Which rows count, for each function in it. */
  when: Expr
  rates: RatesFound | null
  notes: Notes
  /** By which time it is counted here. Null: in one sum, or by something else. */
  day: Pick<GroupDay, 'column' | 'unit'> | null
  tables: ReadonlySet<string>
}
export type Out = { name: string } & (
  | { is: 'row'; tree: Sql }
  | { is: 'group'; tree: Sql; day: DayFound | null }
  | { is: 'number'; number: NumberOut }
  | { is: 'left'; why: Untold }
)

interface Pair { left: ColumnName; right: ColumnName }
interface Used {
  table: QueryTable
  join: Source['join']
  /** It is joined by more than equal keys, so its columns can only be used as a table of rates. */
  needs: Untold | null
  where: Expr | null
  /** From this table: a day that begins before the one of the other table. */
  ranges: { since: ColumnName; day: ColumnName }[]
}
/** The rows through which a query goes. */
interface Space { used: Map<string, Used>; pairs: Pair[]; when: Expr }
interface Child { alias: string | null; path: string[]; table?: QueryTable; level?: Level; using: string[] }

const MOST_VIEWS = 12
const yes = all()
const keyOf = ({ table, field }: ColumnName): string => JSON.stringify([table, field])
const isNumberKind = (kind: ColumnKind | undefined): boolean => kind === 'decimal' || kind === 'integer' || kind === undefined

/** `waerk`, `FCURR`, `currency_code` and `CurrencyIsoCode`. */
export function isCurrency(name: string): boolean {
  const words = name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^\p{L}]+/u)
  return words.some((word) => /^(?:[ft]?curr(?:ency|encies)?|cur|ccy|cury|waer[ks]?|waehrung|währung|whg|devise|moneda|valuta)$/.test(word))
}
function partsAnd(sql: Sql | null): Sql[] { return sql === null ? [] : sql.is === 'logic' && sql.op === 'and' ? [...partsAnd(sql.left), ...partsAnd(sql.right)] : [sql] }

/** The same text for two expressions that mean the same columns in the same way. */
const sameAs = (sql: Sql): string => JSON.stringify(sql, (key, value: unknown) => {
  if (key === 'parts') return undefined
  const found = typeof value === 'object' && value !== null && 'is' in value && value.is === 'name' && 'found' in value ? (value.found as Found<Sql> | undefined) : undefined
  return found?.is === 'column' ? keyOf(found.column) : found?.is === 'cut' ? `${found.unit} of ${keyOf(found.column)}` : value
})
/** What stands directly inside. */
const inside = (sql: Sql): Sql[] => Object.entries(sql).flatMap(([key, value]): unknown[] => (key === 'found' ? [] : Array.isArray(value) ? (value as unknown[]) : [value]))
  .flatMap((one): Sql[] => (typeof one !== 'object' || one === null ? [] : 'is' in one ? [one as Sql] : 'on' in one && 'then' in one ? [one.on as Sql, one.then as Sql] : []))

/** What all levels of one query share. */
export class Together implements Columns {
  readonly engine: Engine | null
  private readonly tables = new Map<string, QueryTable>()
  private readonly beside = new Set<string>()
  private steps = 4_000

  constructor(engine: Engine | null) { this.engine = engine }
  add(table: QueryTable, join: Source['join']): void { this.tables.set(table.id, table); if (join === 'left') this.beside.add(table.id) }
  step(): void { if (--this.steps < 0) throw new Untold('too_large') }
  kindOf({ table, field }: ColumnName): ColumnKind | undefined { const column = this.tables.get(table)?.columns.get(field); return column?.written ? 'date' : column?.kind }
  writtenOf({ table, field }: ColumnName): WrittenDay | undefined { return this.tables.get(table)?.columns.get(field)?.written }
  isKnown(): boolean { return true }
  canBeMissing({ table, field }: ColumnName): boolean { return this.beside.has(table) || (this.tables.get(table)?.columns.get(field)?.canBeMissing ?? true) }
  isLearned(): boolean { return false }
  learn(): void { /* the source says what each column holds */ }
}

export class Level implements Names<Sql> {
  readonly outs: Out[] = []
  /** Null where the rows are groups already. */
  space: Space | null = null
  /** The only group, when nothing else is in the key of a row: then each row is one of its values. */
  onlyGroup: { tree: Sql; when: Expr } | null = null
  readonly isLimited: boolean
  private readonly together: Together
  private readonly children: Child[] = []
  private readonly holes: NumberOut[] = []

  constructor(query: Query, tables: Tables, together: Together, around: readonly string[] = []) {
    this.together = together
    this.isLimited = query.isLimited
    together.step()
    if (query.refused) throw query.refused
    if (query.sources.length === 0) throw new Untold('not_readable', 'it reads from no table')
    for (const source of query.sources) this.children.push(this.childOf(source, tables, around))
    const grouped = this.children.filter(({ level }) => level?.space === null)
    const isCounting = query.groups !== null || query.having || query.isDistinct || query.outputs.some(({ of }) => of !== null && isOverRows(of))
    if (grouped.length === 0) this.overRows(query, isCounting)
    else if (isCounting) this.overGroups(query)
    else this.beside(query)
  }

  // what a name stands for

  find(name: readonly string[], isInRow: boolean): Found<Sql> {
    const found = this.look(name)
    if (!('is' in found) || found.is === 'number') { const number = 'is' in found ? found.number : null; if (isInRow || number === null) throw new Untold('by_group'); return { is: 'number', formula: this.isApart ? withCondition(number.formula, number.when) : number.formula } }
    if (found.is === 'left') throw found.why
    if (found.is === 'column') return found
    const day = found.is === 'group' ? found.day : dayOf(found.tree, this.together)
    return day?.is === 'day' && day.written === 'first' && found.tree.is !== 'name' ? { is: 'cut', unit: day.unit, column: day.column } : { is: 'made', tree: found.tree, names: this }
  }
  hole(at: number): Found<Sql> { const { formula, when } = this.holes[at]!; return { is: 'number', formula: this.isApart ? withCondition(formula, when) : formula } }
  /** The numbers of one formula do not count the same rows, so each of them has its condition in it. */
  private isApart = false

  private look(name: readonly string[]): { is: 'column'; column: ColumnName } | Out {
    this.together.step()
    const field = name.at(-1)!
    const before = name.slice(0, -1).map((part) => part.toLowerCase())
    const fits = this.children.filter(({ alias, path }) => before.length === 0 || (before.length === 1 && alias?.toLowerCase() === before[0]) || (alias === null && before.every((part, at) => path.at(at - before.length) === part)))
    const found = fits.flatMap((child) => { const one = this.in(child, field); return one ? [{ child, one }] : [] })
    if (found.length === 0) throw new Untold('does_not_fit', `there is no column "${name.join('.')}"`)
    if (found.length > 1 && !found.slice(1).every(({ child }) => child.using.includes(field.toLowerCase()))) throw new Untold('twice', name.join('.'))
    return found[0]!.one
  }

  private in(child: Child, field: string): { is: 'column'; column: ColumnName } | Out | null {
    if (child.table) {
      const { columns, id } = child.table
      const name = columns.has(field) ? field : [...columns.keys()].find((one) => one.toLowerCase() === field.toLowerCase())
      return name === undefined ? null : { is: 'column', column: { table: id, field: name } }
    }
    const { outs } = child.level!
    return outs.find(({ name }) => name === field) ?? outs.find(({ name }) => name.toLowerCase() === field.toLowerCase()) ?? null
  }

  private childOf(source: Source, tables: Tables, around: readonly string[]): Child {
    const { alias, of } = source
    const using = (source.using ?? []).map((name) => name.toLowerCase())
    if (of.is === 'other') throw of.why
    if (of.is === 'query') return { alias, path: [], level: new Level(of.query, tables, this.together, around), using }
    const path = of.name.map(({ text }) => text.toLowerCase())
    const looked = tables(of.name)
    if (looked.is === 'closed') throw new Untold('closed_column')
    if (looked.is === 'table') return { alias, path, table: looked.table, using }
    if (around.includes(looked.id)) throw new Untold('circle')
    if (around.length >= MOST_VIEWS) throw new Untold('too_large')
    return { alias, path, level: new Level(looked.query, looked.tables, this.together, [...around, looked.id]), using }
  }

  private rows(notes = new Notes()): Rows { return new Rows(this, this.together, notes, this.together.engine) }

  // the rows

  /** One space out of all tables, with the conditions of everything below. */
  private joined(query: Query): Space {
    const space: Space = { used: new Map(), pairs: [], when: yes }
    for (const [at, child] of this.children.entries()) {
      const { join } = query.sources[at]!
      if (child.level?.isLimited) throw new Untold('over_rows')
      const added = child.level?.space ?? { used: new Map([[child.table!.id, { table: child.table!, join, needs: null, where: null, ranges: [] }]]), pairs: [], when: yes }
      for (const [id, one] of added.used) {
        if (space.used.has(id)) throw new Untold('twice', id)
        const how = join === 'left' ? join : one.join
        space.used.set(id, { ...one, join: how })
        this.together.add(one.table, how)
      }
      // rows that are left out of the right side of a "left join" are not left out of the whole
      if (join === 'left' && !isAlways(added.when)) { const [only] = [...added.used.values()]; if (added.used.size > 1) throw new Untold('made_table'); space.used.set(only!.table.id, { ...only!, join, where: added.when }) } else space.when = all(space.when, added.when)
      space.pairs.push(...added.pairs)
    }
    return space
  }

  /** The joins of a level, once all its tables are there. */
  private join(query: Query, space: Space): void {
    const rows = this.rows()
    for (const [at, source] of query.sources.entries()) {
      const child = this.children[at]!
      const mine = new Set(child.table ? [child.table.id] : child.level!.space?.used.keys() ?? [])
      for (const name of source.using ?? []) {
        const right = this.in(child, name)
        const left = this.children.slice(0, at).map((other) => this.in(other, name)).find((one) => one !== null)
        if (right?.is !== 'column' || left?.is !== 'column') throw new Untold('made_table')
        space.pairs.push({ left: left.column, right: right.column })
      }
      for (const part of partsAnd(source.on)) {
        if (this.pair(part, rows, space, mine, source.join === 'left')) continue
        if (source.join !== 'left') { space.when = all(space.when, rows.condition(part)); continue }
        const condition = rows.condition(part)
        const [only] = mine.size === 1 ? mine : []
        const one = only === undefined ? undefined : space.used.get(only)
        if (one && columnsOf(condition).every(({ table }) => table === only)) { one.where = all(one.where ?? yes, condition); one.needs ??= new Untold('link_by_formula') } else if (one) one.needs = new Untold('link_by_formula')
        else throw new Untold('link_by_formula')
      }
    }
    for (const part of partsAnd(query.where)) if (!this.pair(part, rows, space, null, false)) space.when = all(space.when, rows.condition(part))
    for (const one of space.used.values()) if (one.where && !one.needs) one.needs = new Untold('link_by_formula')
  }

  /** Two columns of two tables that have to be equal, or a day that lies after the first day of a rate. */
  private pair(part: Sql, rows: Rows, space: Space, mine: ReadonlySet<string> | null, isLeft: boolean): boolean {
    if (part.is !== 'compare' || part.op === '!=') return false
    const ends = [part.left, part.right].map((one) => {
      const whole = rows.whole(one)
      const of = whole.is === 'cast' && whole.of.is === 'name' ? whole.of : whole
      return of.is === 'name' && of.found?.is === 'column' ? { column: of.found.column, isCut: false } : ((day) => (day?.is === 'day' && day.written === 'first' ? { column: day.column, isCut: true } : null))(dayOf(whole, this.together))
    })
    const [left, right] = ends
    if (!left || !right || left.column.table === right.column.table) return false
    if (part.op === '==') {
      space.pairs.push({ left: left.column, right: right.column })
      return true
    }
    // valid_from <= ordered_on, and ordered_on < valid_to, which follows from it
    if (mine === null) return false
    const [early, late] = part.op === '<' || part.op === '<=' ? [left.column, right.column] : [right.column, left.column]
    const isSince = mine.has(early.table) && !mine.has(late.table)
    const [own, other] = isSince ? [early, late] : [late, early]
    const used = space.used.get(own.table)
    if (!used || !mine.has(own.table) || mine.has(other.table) || dayOf({ is: 'name', parts: [], found: { is: 'column', column: own } }, this.together) === null) return false
    // only a table of rates is joined so
    if (!isLeft && ![...used.table.columns.keys()].some(isCurrency)) return false
    if (isSince) used.ranges.push({ since: own, day: other })
    used.needs ??= new Untold('link_by_formula')
    return true
  }

  /** Every table whose rows are found once for a row of this one. */
  private reached(from: string, space: Space): Set<string> {
    const reached = new Set([from])
    for (let before = 0; before !== reached.size;) {
      before = reached.size
      for (const { table } of space.used.values()) {
        if (reached.has(table.id)) continue
        const met = new Set(space.pairs.flatMap(({ left, right }) => (left.table === table.id && reached.has(right.table) ? [left.field] : right.table === table.id && reached.has(left.table) ? [right.field] : [])))
        if (met.size > 0 && (table.keys.length === 0 || table.keys.some((key) => key.every((name) => met.has(name))))) reached.add(table.id)
      }
    }
    return reached
  }

  private overRows(query: Query, isCounting: boolean): void {
    const space = this.joined(query)
    this.space = space
    this.join(query, space)
    const rows = this.rows()
    if (!isCounting) {
      for (const name of this.expanded(query)) this.outs.push(this.kept(name, () => ({ is: 'row', tree: rows.whole(name.of!) })))
      return
    }
    const keys = this.keysOf(query, rows)
    const day = groupedBy(keys.map((key) => ({ name: null, day: dayOf(key.tree, this.together) })))
    const grain = [...space.used.keys()].find((id) => this.reached(id, space).size === space.used.size) ?? null
    for (const output of this.expanded(query)) {
      this.outs.push(this.kept(output, () => {
        const group = this.groupOf(output.of!, keys, rows)
        if (group) return group
        if (query.having) throw new Untold('own_result')
        return { is: 'number', number: this.numberOf(output.of!, space, grain, day) }
      }))
    }
    // a query with "distinct" gives each of its values once, and so does one that groups
    if (keys.length === 1 && !query.having) this.onlyGroup = { tree: keys[0]!.tree, when: space.when }
    this.space = null
  }

  private kept(output: Output, make: () => Out extends infer One ? (One extends Out ? Omit<One, 'name'> : never) : never): Out {
    try { if (output.of === null) throw output.why ?? new Untold('not_readable', output.name); return { name: output.name, ...make() } as Out } catch (error) { if (error instanceof Untold) return { name: output.name, is: 'left', why: error }; throw error }
  }

  /** All columns of the answer, with those of a star. */
  private expanded(query: Query): Output[] {
    const stars = query.all.flatMap((alias) => this.children.flatMap((child) => (alias !== null && child.alias?.toLowerCase() !== alias.toLowerCase() && child.path.at(-1) !== alias.toLowerCase() ? []
      : (child.table ? [...child.table.columns.keys()] : child.level!.outs.map(({ name }) => name)).map((name): Output => ({ name, of: { is: 'name', parts: [...(child.alias ?? child.path.at(-1) ? [{ text: child.alias ?? child.path.at(-1)! }] : []), { text: name }] } })))))
    return [...query.outputs, ...stars]
  }

  private keysOf(query: Query, rows: Rows): { tree: Sql; said: string }[] {
    const given = query.groups ?? (query.isDistinct ? this.expanded(query).flatMap(({ of }) => (of && !isOverRows(of) ? [of] : [])) : [])
    return given.map((one) => {
      // "group by month" can name what comes out
      const named = one.is === 'name' && one.parts.length === 1 && !this.has(one.parts[0]!.text) ? query.outputs.find(({ name }) => name.toLowerCase() === one.parts[0]!.text.toLowerCase())?.of : null
      const tree = rows.whole(named ?? one)
      return { tree, said: sameAs(tree) }
    })
  }
  private has(field: string): boolean { return this.children.some((child) => this.in(child, field) !== null) }

  /** A value that is the same for all rows of a group. Null: it is none. */
  private groupOf(sql: Sql, keys: readonly { said: string }[], rows: Rows): { is: 'group'; tree: Sql; day: DayFound | null } | null {
    if (isOverRows(sql)) return null
    const tree = rows.whole(sql)
    const isKey = (one: Sql): boolean => keys.some(({ said }) => said === sameAs(one)) || (one.is !== 'name' && inside(one).every(isKey)) || (one.is === 'name' && one.found === undefined)
    if (!isKey(tree)) return null
    return { is: 'group', tree, day: dayOf(tree, this.together) }
  }

  private numberOf(sql: Sql, space: Space, grain: string | null, day: NumberOut['day']): NumberOut {
    const notes = new Notes()
    const rows = this.rows(notes)
    const rates = new RatesOf(space, this.together)
    const counted = [...partsIn(sql)].some((part) => part.is === 'call' && part.name === 'count' && (part.args.length === 0 || part.args[0]!.is === 'star'))
    if (counted && grain === null) throw new Untold('counts_twice', [...space.used.keys()].join(', '))
    const main = grain ?? [...space.used.keys()][0]!
    const formula = new Formula(main, this, this.together, notes, this.together.engine).outside(rates.out(this.whole(sql, rows)), yes)
    if (columnsOf(formula).some(({ table }) => table === rates.found?.table)) throw new Untold('changes_values', rates.found!.table)
    this.countsOnce(formula, space, rates.found)
    // `count(o.id)` of a query that names only its customers besides: what is counted are the orders. And a day is one of its own table
    const over = functionsIn(formula).flatMap((one) => ('over' in one && typeof one.over === 'string' ? [one.over] : []))
    const tables = new Set([...columnsOf(formula, space.when).map(({ table }) => table), ...over, ...(day ? [day.column.table] : [])])
    if (tables.size === 0) tables.add(main)
    for (const id of tables) { const needs = space.used.get(id)?.needs; if (needs) throw needs }
    for (const { table, join, needs } of space.used.values()) if (needs && join !== 'left' && table.id !== rates.found?.table) throw needs
    for (const { table, join } of space.used.values()) if (join === 'inner' && !tables.has(table.id) && table.id !== main && table.id !== rates.found?.table) notes.add('only_joined', table.id)
    return { formula, when: space.when, rates: rates.found, notes, day, tables: new Set([...tables, ...(counted ? [main] : [])]) }
  }

  /** The values of the rows inside of each sum and count, with what each name stands for. */
  private whole(sql: Sql, rows: Rows): Sql {
    if (sql.is === 'call' && isOverRows({ ...sql, args: [] })) return { ...sql, args: sql.args.map((arg) => rows.whole(arg)), ...(sql.only ? { only: rows.whole(sql.only) } : {}) }
    return mapped(sql, (one) => this.whole(one, rows))
  }

  /** An amount of an order that is joined to its lines is added up once for each line. */
  private countsOnce(formula: Expr, space: Space, rates: RatesFound | null): void {
    const others = [...space.used.keys()].filter((id) => id !== rates?.table)
    const check = (expr: Expr): void => {
      if (expr.kind === 'math') { check(expr.left); check(expr.right) } else if (expr.kind === 'minus') check(expr.of)
      else if (expr.kind === 'call' && (expr.name === 'sum' || expr.name === 'average' || expr.name === 'count')) {
        const over = 'over' in expr && typeof expr.over === 'string' ? [expr.over] : expr.args[0] ? [...new Set(columnsOf(expr.args[0]).map(({ table }) => table))] : []
        if (over.length > 0 && !over.some((id) => { const reached = this.reached(id, space); return others.every((other) => reached.has(other)) })) throw new Untold('counts_twice', over.join(', '))
      }
    }
    check(formula)
  }

  // groups of groups

  /** What is joined to groups: other groups by the same key, and tables that have one row for each of them. It gives the condition of all rows. */
  private joinedToGroups(query: Query, rows: Rows): Expr {
    for (const [at, source] of query.sources.entries()) {
      const { table, level } = this.children[at]!
      const plain = table ?? (level!.space?.used.size === 1 && isAlways(level!.space.when) ? [...level!.space.used.values()][0]!.table : null)
      if (plain === null && level!.space !== null) throw new Untold('made_table')
      if (plain) { this.plain.add(plain.id); this.together.add(plain, source.join) }
    }
    const links = query.sources.flatMap((source) => partsAnd(source.on))
    const isLink = (part: Sql): part is Extract<Sql, { is: 'compare' }> => part.is === 'compare' && part.op === '==' && [part.left, part.right].every((one) => { const of = one.is === 'cast' ? one.of : one; return of.is === 'name' })
    if (query.sources.some(({ using }) => using !== undefined) || !links.every(isLink)) throw new Untold('link_by_formula')
    const where = partsAnd(query.where)
    const met = new Map<string, Set<string>>()
    for (const part of [...links, ...where.filter(isLink)]) {
      for (const end of [part.left, part.right]) { const tree = rows.whole(end); const of = tree.is === 'cast' ? tree.of : tree; if (of.is === 'name' && of.found?.is === 'column') met.set(of.found.column.table, (met.get(of.found.column.table) ?? new Set()).add(of.found.column.field)) }
    }
    for (const { table, level } of this.children) {
      const one = table ?? (level!.space ? [...level!.space.used.values()][0]!.table : null)
      if (one && one.keys.length > 0 && !one.keys.some((key) => key.every((name) => met.get(one.id)?.has(name)))) throw new Untold('counts_twice', one.id)
    }
    return all(...where.filter((part) => !isLink(part)).map((part) => this.onlyGroups(part, rows)))
  }
  private readonly plain = new Set<string>()

  /** Numbers by group, and nothing is added up again: each of them stays what it is below. */
  private beside(query: Query): void {
    const rows = this.rows()
    const when = this.joinedToGroups(query, rows)
    for (const output of this.expanded(query)) {
      this.outs.push(this.kept(output, () => {
        if (!this.namesNumber(output.of!)) { const tree = rows.whole(output.of!); return { is: 'group', tree, day: dayOf(tree, this.together) } }
        return { is: 'number', number: this.again(output.of!, when) }
      }))
    }
  }

  /** A number that is made of numbers below, over the rows that are left. */
  private again(sql: Sql, when: Expr): NumberOut {
    const notes = new Notes()
    const made = [...partsIn(sql)].flatMap((part) => { const found = part.is === 'name' ? this.look(part.parts.map(({ text }) => text)) : part.is === 'hole' ? this.behind.get(part.at) : undefined; return found && found.is === 'number' ? [found.number] : [] })
    const [one] = made
    this.isApart = made.some((number) => bare(number.when) !== bare(one!.when))
    const formula = new Formula('', this, this.together, notes, this.together.engine).outside(sql, yes)
    const own = this.isApart || !one ? yes : one.when
    const tables = new Set(made.flatMap((number) => [...number.tables]))
    for (const { table } of columnsOf(when)) if (this.plain.has(table)) tables.add(table)
    const strange = columnsOf(when).find(({ table }) => !tables.has(table))
    // a month that is left out says when somebody asked, and nothing about the number
    if (strange && !isFixedDay(when)) throw new Untold('several_tables', strange.table)
    for (const number of made) for (const note of number.notes.all) notes.add(note.code, note.name)
    const [rates, other] = [...new Map(made.flatMap((number) => (number.rates ? [[number.rates.table, number.rates] as const] : []))).values()]
    if (other) throw new Untold('changes_values', other.table)
    if (rates) for (const number of made) if (!number.rates && functionsIn(number.formula).flatMap((part) => (part.name === 'count' || part.name === 'count_different' ? [] : columnsOf(part.args[0]!))).some((name) => rates.amounts.some((amount) => isSameColumn(amount, name)))) throw new Untold('changes_values', rates.table)
    const [day = null, second] = [...new Map(made.flatMap(({ day: one }) => (one ? [[keyOf(one.column), one] as const] : []))).values()]
    if (second) throw new Untold('several_tables', `${day!.column.field}, ${second.column.field}`)
    return { formula, when: strange ? own : all(own, when), rates: rates ? { ...rates, amounts: [...new Map(made.flatMap((number) => number.rates?.amounts ?? []).map((name) => [keyOf(name), name])).values()] } : null, notes, day, tables }
  }
  private readonly behind = new Map<number, Out>()

  private namesNumber(sql: Sql): boolean {
    return [...partsIn(sql)].some((part) => part.is === 'hole' || (part.is === 'name' && ((found) => { if (found.is === 'left') throw found.why; return found.is === 'number' })(this.look(part.parts.map(({ text }) => text)))))
  }

  /** A condition about the groups. One about the numbers in them leaves groups out by what comes out. */
  private onlyGroups(part: Sql, rows: Rows): Expr {
    if (this.namesNumber(part)) throw new Untold('own_result')
    return rows.condition(part)
  }

  /** Groups are grouped again: the sums of months become the sum of a year. */
  private overGroups(query: Query): void {
    const [below, other] = this.children.flatMap(({ level }) => (level?.space === null ? [level] : []))
    if (other) throw new Untold('by_group')
    if (below!.isLimited) throw new Untold('over_rows')
    const rows = this.rows()
    const when = this.joinedToGroups(query, rows)
    const keys = this.keysOf(query, rows)
    const day = groupedBy(keys.map((key) => ({ name: null, day: dayOf(key.tree, this.together) })))
    for (const output of this.expanded(query)) {
      this.outs.push(this.kept(output, () => {
        const group = this.namesNumber(output.of!) ? null : this.groupOf(output.of!, keys, rows)
        if (group) return group
        if (query.having) throw new Untold('own_result')
        const number = this.again(this.lifted(output.of!, below!), when)
        return { is: 'number', number: { ...number, day: day ?? (keys.length === 0 ? number.day : null) } }
      }))
    }
    if (keys.length === 1 && !query.having && below!.onlyGroup) this.onlyGroup = { tree: keys[0]!.tree, when: all(below!.onlyGroup.when, when) }
  }

  private lifted(sql: Sql, below: Level): Sql {
    if (!(sql.is === 'call' && isOverRows({ ...sql, args: [] }))) return mapped(sql, (one) => this.lifted(one, below))
    const [first] = sql.args
    if (sql.only) throw new Untold('by_group')
    const said = first?.is === 'name' ? this.look(first.parts.map(({ text }) => text)) : null
    if (sql.name === 'sum' && !sql.isDistinct && said?.is === 'number' && isSum(said.number.formula) && !hasDifferent(said.number.formula)) return this.made(said)
    const only = below.onlyGroup
    const isEach = first === undefined || first.is === 'star' || (said?.is === 'group' && only !== null && sameAs(said.tree) === sameAs(only.tree))
    // how many customers are in "one row for each customer with an order"
    if (sql.name === 'count' && isEach && only?.tree.is === 'name' && only.tree.found?.is === 'column') {
      const { column: of } = only.tree.found
      const formula = call('count_different', column(of.table, of.field))
      return this.made({ name: '', is: 'number', number: { formula, when: only.when, rates: null, notes: new Notes(), day: null, tables: new Set([of.table]) } })
    }
    throw new Untold('by_group')
  }
  private made(out: Out & { is: 'number' }): Sql {
    const at = this.holes.push(out.number) - 1
    this.behind.set(at, out)
    return { is: 'hole', at }
  }
}

/** The amounts in the sums of a formula and in the functions like it, without their conditions. */
function* summed(sql: Sql): Generator<Sql> {
  if (sql.is === 'call' && /^(?:sum|avg|average|min|max)$/.test(sql.name)) yield* valuesIn(sql.args[0]!)
  else for (const part of inside(sql)) yield* summed(part)
}
function* valuesIn(sql: Sql): Generator<Sql> {
  if (sql.is === 'case') { for (const { then } of sql.when) yield* valuesIn(then); yield* valuesIn(sql.otherwise); return }
  yield sql
  for (const part of inside(sql)) yield* valuesIn(part)
}

const isAlways = (expr: Expr): boolean => expr.kind === 'literal' && expr.type === 'boolean' && expr.value === true
const hasDifferent = (expr: Expr): boolean => expr.kind === 'call' ? expr.name === 'count_different' : expr.kind === 'math' ? hasDifferent(expr.left) || hasDifferent(expr.right) : expr.kind === 'minus' && hasDifferent(expr.of)
/** It compares a day with fixed ones, and nothing else. */
export function isFixedDay(expr: Expr): boolean {
  if (expr.kind === 'logic') return expr.op === 'and' && isFixedDay(expr.left) && isFixedDay(expr.right)
  return expr.kind === 'compare' && expr.op !== '!=' && expr.left.kind === 'reference' && expr.right.kind === 'literal' && expr.right.type === 'date'
}
/** The same with something else in the place of each part. */
function mapped(sql: Sql, change: (part: Sql) => Sql): Sql {
  const other = (value: unknown): unknown => Array.isArray(value) ? value.map(other) : typeof value !== 'object' || value === null ? value : 'is' in value ? change(value as Sql) : 'on' in value && 'then' in value ? { on: change(value.on as Sql), then: change(value.then as Sql) } : value
  return Object.fromEntries(Object.entries(sql).map(([key, value]) => [key, key === 'found' || key === 'parts' ? value : other(value)])) as unknown as Sql
}

/** Takes the change of currencies out of a formula: `amount * coalesce(rate, 1)` is the amount, and the table of rates stands beside it. */
class RatesOf {
  found: RatesFound | null = null
  private readonly space: Space
  private readonly columns: Columns

  constructor(space: Space, columns: Columns) { this.space = space; this.columns = columns }

  /** An amount that is changed in one sum and not in the next one is two amounts, and the map has one. */
  out(sql: Sql): Sql {
    const plain = this.without(sql)
    for (const part of summed(plain)) if (part.is === 'name' && part.found?.is === 'column' && !this.taken.has(part) && this.found?.amounts.some((name) => isSameColumn(name, (part.found as { column: ColumnName }).column))) throw new Untold('changes_values', this.found.table)
    return plain
  }
  private readonly taken = new Set<Sql>()

  private without(sql: Sql): Sql {
    if (sql.is === 'math' && sql.op === '*') {
      for (const [amount, by] of [[sql.left, sql.right], [sql.right, sql.left]] as const) {
        const rate = this.rateIn(by)
        if (!rate) continue
        const amounts = [...partsIn(amount)].flatMap((part) => (part.is === 'name' && part.found?.is === 'column' && this.columns.kindOf(part.found.column) === 'decimal' ? [part.found.column] : []))
        if (amounts.length === 0) continue
        for (const part of partsIn(amount)) this.taken.add(part)
        if (this.found && (this.found.table !== rate.table || this.found.rate !== rate.rate)) throw new Untold('changes_values', rate.table)
        this.found = { ...rate, amounts: [...new Map([...(this.found?.amounts ?? []), ...amounts].map((name) => [keyOf(name), name])).values()] }
        return amount
      }
    }
    const inner = mapped(sql, (part) => this.without(part))
    // case when currency = 'EUR' then amount else amount * rate end
    if (inner.is === 'case' && sql.is === 'case' && this.found) {
      const ways = [...inner.when.map(({ then }) => then), inner.otherwise]
      if (ways.every((way) => sameAs(way) === sameAs(ways[0]!)) && inner.when.every(({ on }) => [...partsIn(on)].every((part) => part.is !== 'name' || (part.found?.is === 'column' && isSameColumn(part.found.column, this.found!.of))))) return ways.find((way) => this.taken.has(way)) ?? ways[0]!
    }
    return inner
  }

  /** `rate` and `coalesce(rate, 1)`, where it comes from a table with one row for each currency and time. */
  private rateIn(sql: Sql): Omit<RatesFound, 'amounts'> | null {
    const of = sql.is === 'call' && OR_ELSE.has(sql.name) && sql.args[1]?.is === 'number' && Number(sql.args[1].text) === 1 ? sql.args[0]! : sql.is === 'cast' && /^(?:decimal|numeric|float|double|real)/.test(sql.type) ? sql.of : sql
    if (of.is === 'cast' || (of !== sql && of.is === 'call')) return this.rateIn(of)
    if (of.is !== 'name' || of.found?.is !== 'column' || !isNumberKind(this.columns.kindOf(of.found.column))) return null
    const { table, field } = of.found.column
    const used = this.space.used.get(table)
    if (!used || used.join === 'first') return null
    const pairs = this.space.pairs.flatMap(({ left, right }) => (left.table === table ? [{ own: left, other: right }] : right.table === table ? [{ own: right, other: left }] : []))
    const currency = pairs.find(({ own, other }) => this.columns.kindOf(own) === 'text' && (isCurrency(own.field) || isCurrency(other.field)))
    const isDay = (name: ColumnName) => { const kind = this.columns.kindOf(name); return kind === 'date' || kind === 'moment' }
    const day = pairs.find(({ own, other }) => isDay(own) && isDay(other)) ?? used.ranges.map(({ since, day: other }) => ({ own: since, other }))[0]
    return currency && day ? { table, currency: currency.own.field, since: day.own.field, rate: field, where: used.where, of: currency.other, day: day.other } : null
  }
}
