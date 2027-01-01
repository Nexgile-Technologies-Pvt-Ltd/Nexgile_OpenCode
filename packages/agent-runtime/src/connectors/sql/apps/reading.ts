/**
 * Finds out of a statement what the system has to be asked for: which fields of which object, with which conditions, and what it can add up by itself. The statement is
 * DuckDB's SQL. The engine works it out afterwards over what came back, so what goes to the system may give more than is needed and never less.
 *
 * The statement is not written anew. Its text stays, and only the names of the tables in it change, and the sums that the system has worked out already.
 */
import { type App, type AppField, type AppTable, both, partsOf, type Sums, type Test, type Top } from './app.ts'
import { conditionIn, eachOf } from './conditions.ts'
import { type Clock, constantOf, moment, NOW, TODAY, today } from './constants.ts'
import { argumentsOf, type Edit, edited, functionName, type Ident, identsIn, isPart, type Json, low, only, type Part, quoted, Signs, type Span, treeOf, withoutBrackets, type Word, wordsIn } from './tree.ts'

/** What the system is asked for one table of the statement. */
export interface Scan {
  /** How the table is called in the statement that the engine gets. */
  name: string
  table: AppTable
  /** The columns there, and from where each has its values. Without `from` nobody looks at them, and they stay empty. */
  columns: ReadonlyArray<{ name: string; from: Source | null }>
  fields: readonly AppField[]
  test: Test | null
  top: Top | null
  sums: Sums | null
  /** No part of the statement looks at its rows. */
  isIdle: boolean
}
export type Source = { field: AppField } | { sum: Sums['of'][number] }
/** Of `to`, only the rows are of use whose field has a value that `from` has too. */
export interface Link {
  from: { scan: Scan; field: AppField }
  to: { scan: Scan; field: AppField }
}
export interface Reading {
  /** What the engine works out. */
  sql: string
  scans: Scan[]
  links: Link[]
  /** Names that no table of the statement has. Most likely they are mistakes, and the engine knows it for sure. */
  unknown: readonly string[]
}
export interface ReadingOptions extends Clock {
  app: Pick<App, 'canSum' | 'empties' | 'ignoresCase' | 'worded'>
  tableOf(name: { schema: string | null; name: string }): AppTable
  /** Whoever asks takes no more rows than this. */
  most: number
  /** False: every row is asked for, and the engine adds up. */
  addsUp?: boolean
}

// --- what is known of the statement while it is read ---

interface Draft {
  name: string
  table: AppTable
  fields: Set<AppField>
  tests: Array<{ test: Test; through: readonly Shared[] }>
  top: { top: Top; through: readonly Shared[] } | null
  sums: { by: Map<string, AppField>; of: Map<string, Sums['of'][number]> } | null
  /** The parts with a name ("with") in which it stands. */
  within: Shared[]
  isGone: boolean
}
/** A part with a name. When several places look at it, a condition of one of them is none of the others. */
interface Shared { uses: number }
interface Target {
  draft: Draft
  field: AppField
  /** An outer join can leave it empty. */
  canBeEmpty: boolean
  through: readonly Shared[]
}
interface Column {
  /** Small. Null: DuckDB finds a name for it. */
  name: string | null
  /** As it is written. */
  shown: string
  target: Target | null
  demand(): void
}
/** All rows of one table for which some conditions hold, one for one. */
interface Flat { draft: Draft; tests: readonly Test[]; isWhole: boolean }
interface View {
  columns: readonly Column[]
  /** There are other columns that nobody knows here. */
  isOpen: boolean
  flat: Flat | null
}
interface From {
  as: string | null
  view: View
  /** Where its name, or its brackets, stand in the text, and what it is called behind them. */
  at: { from: number; to: number; needsName: string | null } | null
  shared: Shared | null
}
/** A condition that stands behind "on". */
interface On {
  expr: Json
  /** Of whose rows some can be left out before, and whose were there only in part already. */
  of: readonly From[]
  empty: ReadonlySet<From>
}
interface Scope {
  sources: From[]
  ons: On[]
  /** What "using" names, or null where two tables are put together by every name that both have. */
  using: string[] | null
  /** What the statement calls its own columns. */
  named: Map<string, () => void>
  parts: ReadonlyMap<string, { view: View; shared: Shared } | null>
  /** What holds for every row of this select, each as `wordsOf` writes it. */
  always: ReadonlySet<string>
  outer: Scope | null
}

/** The same for two parts that say the same thing, wherever they stand. */
const wordsOf = (part: Json): string => JSON.stringify(withoutBrackets(part), (key, value: Json) => (key === 'span' || key.endsWith('token') ? undefined : value))
/**
 * `case when <condition> then <column> end`, where every row fulfils the condition: that is the column. Whoever gives a person only some of the rows writes each column so
 * (ACR-5, apps/platform-api/src/data-connections/statement/rows.ts).
 */
function seenThrough(expr: Json, { always }: Pick<Scope, 'always'>): Json {
  const [kind, inside] = only(withoutBrackets(expr))
  if (kind !== 'Case' || !isPart(inside) || isGiven(inside.operand) || isGiven(inside.else_result)) return expr
  const [one, ...others] = inside.conditions as Part[]
  return one && others.length === 0 && always.has(wordsOf(one.condition!)) ? one.result! : expr
}

const UNKNOWN: Column = { name: null, shown: '', target: null, demand: () => undefined }
const OPEN: View = { columns: [], isOpen: true, flat: null }
const SUMS: Readonly<Record<string, 'records' | 'filled' | 'sum' | 'least' | 'most' | 'mean'>> = { count: 'filled', count_star: 'records', sum: 'sum', min: 'least', max: 'most', avg: 'mean', mean: 'mean' }
/** Functions that make one value of one. Behind another one nobody knows whether it adds up, and then every row is asked for. */
const SCALARS = new Set('abs ceil ceiling coalesce concat concat_ws contains date_diff date_part date_trunc datediff datepart datetrunc day dayname dayofmonth dayofweek dayofyear ends_with epoch floor format greatest hour if ifnull instr last_day least left length lower lpad ltrim make_date minute month monthname nullif power quarter quotient replace right round rpad rtrim second sign starts_with strftime strpos strptime substr substring to_char trim trunc upper week weekofyear year yearweek isoyear mod printf'.split(' '))
const COUNTED: ReadonlySet<AppField['type']> = new Set(['whole', 'decimal', 'double'])
const IN_ORDER: ReadonlySet<AppField['type']> = new Set(['whole', 'decimal', 'double', 'day', 'moment', 'local'])
/** The values of the one can be looked for in the other. A text beside a number is compared by the engine alone, which knows that "007" is 7. */
const areAlike = (one: AppField, other: AppField): boolean => one.type === other.type ? one.type !== 'double' && one.type !== 'clock' : [one, other].every(({ type }) => type === 'whole' || type === 'decimal')
/** Keys of a part that hold a name of something else than a column. */
const NO_COLUMN = new Set(['alias', 'aliases', 'data_type', 'span', 'name', 'collation'])

export async function readingOf(statement: string, options: ReadingOptions): Promise<Reading> {
  const query = await treeOf(statement)
  return new Reader(statement, options).read(query)
}

class Reader {
  private readonly signs: Signs
  private readonly words: Word[]
  private readonly drafts: Draft[] = []
  private readonly edits: Edit[] = []
  private readonly links: Array<{ from: Target; to: Target; through: readonly Shared[] }> = []
  private readonly mentioned: ReadonlySet<string>
  private hasStar = false
  /** Queries inside of a condition that were looked at already. */
  private readonly done = new Set<Part>()
  private readonly unknown = new Set<string>()

  constructor(private readonly text: string, private readonly options: ReadingOptions) {
    this.signs = new Signs(text)
    this.words = wordsIn(text)
    this.mentioned = new Set(this.words.flatMap(({ kind, text: word }) => (kind === 'name' ? [low(word.slice(1, -1).replaceAll('""', '"'))] : kind === 'word' ? [low(word)] : [])))
  }

  read(query: Part): Reading {
    const { columns } = this.query(query, { sources: [], ons: [], using: [], named: new Map(), parts: new Map(), always: new Set(), outer: null }, true)
    for (const column of columns) column.demand()
    this.sameTime()
    const isOne = (through: readonly Shared[]): boolean => through.every(({ uses }) => uses <= 1)
    const scans = new Map<Draft, Scan>()
    for (const draft of this.drafts) {
      if (draft.isGone) continue
      const { name, table, fields, sums } = draft
      const test = both(...draft.tests.filter(({ through }) => isOne(through)).map((one) => one.test))
      // the first ones of too many are not the first ones
      const top = draft.top && isOne(draft.top.through) && (test === null || this.options.app.worded(table, test)?.isExact === true) && this.canOrder(draft.top.top, test) ? draft.top.top : null
      const columnsOf = sums
        ? [...[...sums.by].map(([column, field]) => ({ name: column, from: { field } })), ...[...sums.of].map(([column, sum]) => ({ name: column, from: { sum } }))]
        : table.fields.filter((field) => fields.has(field) || this.hasStar || this.mentioned.has(low(field.name))).map((field) => ({ name: field.name, from: fields.has(field) ? { field } : null }))
      const isIdle = draft.within.some(({ uses }) => uses === 0)
      scans.set(draft, {
        name, table, columns: columnsOf, test, top, isIdle,
        fields: table.fields.filter((field) => fields.has(field)),
        sums: sums && { by: [...new Set(sums.by.values())], of: [...sums.of.values()] },
      })
    }
    return {
      sql: edited(this.text, this.edits),
      scans: [...scans.values()],
      unknown: [...this.unknown],
      links: this.links.flatMap(({ from, to, through }) => {
        const [one, other] = [scans.get(from.draft), scans.get(to.draft)]
        return one && other && one !== other && areAlike(from.field, to.field) && isOne([...to.through, ...through]) ? [{ from: { scan: one, field: from.field }, to: { scan: other, field: to.field } }] : []
      }),
    }
  }

  /** The engine asks its own clock, which goes on while the rows come. So the time of the question stands in the text. */
  private sameTime(): void {
    this.words.forEach(({ kind, text, from, to }, at) => {
      if (kind !== 'word' || this.words[at - 1]?.text === '.') return
      const [isDay, isNow] = [TODAY.has(low(text)), NOW.has(low(text))]
      const isCalled = this.words[at + 1]?.text === '(' && this.words[at + 2]?.text === ')'
      if (!(isDay || isNow) || (!isCalled && !/^current_/i.test(text))) return
      this.edits.push({ from, to: isCalled ? this.words[at + 2]!.to : to, by: isDay ? `DATE '${today(this.options)}'` : `TIMESTAMPTZ '${moment(this.options.now)}'` })
    })
  }

  // --- the parts of a statement ---

  private query(query: Part, outer: Scope, isWhole = false): View {
    const parts = new Map(outer.parts)
    if (isPart(query.with)) {
      const isRecursive = query.with.recursive === true
      for (const one of query.with.cte_tables as Part[]) {
        const { name, columns } = one.alias as unknown as { name: Ident; columns?: Array<{ name: Ident }> }
        const shared: Shared = { uses: 0 }
        const from = this.drafts.length
        // one that asks itself is none that can be seen through
        if (isRecursive) parts.set(low(name.value), null)
        const view = this.query(one.query as Part, { ...outer, parts })
        for (const draft of this.drafts.slice(from)) draft.within.push(shared)
        if (isRecursive) for (const column of view.columns) column.demand()
        parts.set(low(name.value), { view: renamed(view, columns), shared })
      }
    }
    const scope: Scope = { ...outer, parts }
    const [kind, body] = only(query.body)
    const order = isPart(query.order_by) ? query.order_by : null
    const limit = limitOf(query)
    if (kind === 'Select' && isPart(body)) return this.select(body, scope, { order, limit, isWhole })
    const view = this.body(query.body!, scope)
    for (const column of view.columns) column.demand()
    if (order) this.demand(order, scope)
    return sealed(view)
  }

  private body(body: Json, scope: Scope): View {
    const [kind, inside] = only(body)
    if (!isPart(inside)) return OPEN
    if (kind === 'Select') return this.select(inside, scope, { order: null, limit: 'none', isWhole: false })
    if (kind === 'Query') return this.query(inside, scope)
    if (kind === 'SetOperation') {
      const [left, right] = [this.body(inside.left!, scope), this.body(inside.right!, scope)]
      for (const column of [...left.columns, ...right.columns]) column.demand()
      return sealed(left)
    }
    this.demand(inside, scope)
    return OPEN
  }

  private select(select: Part, outer: Scope, { order, limit, isWhole }: { order: Part | null; limit: Limit; isWhole: boolean }): View {
    const scope: Scope = { sources: [], ons: [], using: [], named: new Map(), parts: outer.parts, always: new Set(eachOf(select.selection ?? null).map(wordsOf)), outer: outer.sources.length > 0 || outer.named.size > 0 ? outer : outer.outer }
    const tables = select.from as Part[]
    for (const one of tables) this.joined(one, scope)
    const source = tables.length === 1 && (tables[0]!.joins as Json[]).length === 0 ? scope.sources[0]! : null
    const flat = source ? this.flatOf(source, select.selection ?? null, scope) : null
    const added = this.sums(select, order, scope)
    for (const { shared } of scope.sources.filter((one) => one !== added)) if (shared) shared.uses++
    if (select.selection) {
      for (const one of eachOf(select.selection)) this.holds(one, scope, scope.sources.filter((from) => from !== added))
      this.demand(select.selection, scope)
    }
    const columns = (select.projection as Json[]).flatMap((item) => this.columnsOf(item, scope))
    for (const { name, demand } of columns) {
      if (name === null) demand()
      else if (!scope.named.has(name)) scope.named.set(name, demand)
    }
    const isAlone = (select.distinct ?? null) !== null || isGrouped(select.group_by) || hasSums(select) || (order !== null && hasSums(order))
    const isSealed = isAlone || (select.qualify ?? null) !== null || hasWindow(select)
    const { projection: _, from: __, selection: ___, ...others } = select
    this.positions(select.group_by, columns)
    this.demand(others, scope)
    if (isAlone) for (const column of columns) column.demand()
    if (order) {
      this.positions(order, columns)
      if (only(order.kind)[0] === 'All') for (const column of columns) column.demand()
      this.demand(order, scope, true)
    }
    if (flat && !added && !isSealed && !isGiven(others.top)) this.top(flat, source!, { order, limit, isWhole }, columns, scope)
    const view: View = { columns, isOpen: columns.some(({ name }) => name === null), flat: null }
    if (isSealed || limit !== 'none') return sealed(view)
    return { ...view, flat }
  }

  // --- FROM ---

  private joined(table: Part, scope: Scope): void {
    const first = scope.sources.length
    this.factor(table.relation!, scope)
    for (const { relation, join_operator: how } of table.joins as Part[]) {
      const before = scope.sources.length
      this.factor(relation!, scope)
      const [left, right] = [scope.sources.slice(first, before), scope.sources.slice(before)]
      const empty = new Set([...left, ...right].filter(canBeEmpty))
      const [kind, constraint] = only(how)
      const sides = JOINS[kind] ?? { on: [], empty: ['left', 'right'] }
      const of = (which: readonly string[]) => [...(which.includes('left') ? left : []), ...(which.includes('right') ? right : [])]
      const [by, condition] = only(isPart(constraint) && 'constraint' in constraint ? constraint.constraint : constraint)
      if (by === 'Natural') scope.using = null
      if (by === 'On') {
        for (const expr of eachOf(condition)) scope.ons.push({ expr, of: of(sides.on), empty })
        for (const one of eachOf(condition)) this.holds(one, scope, of(sides.on))
        this.demand(condition, scope)
      } else if (by === 'Using' || by === 'Natural') {
        const names = by === 'Using' ? (condition as Json[]).map((name) => low(identsIn(name)?.at(-1)?.value ?? '')) : null
        scope.using?.push(...(names ?? []))
        for (const { view: { columns } } of [...left, ...right]) for (const { name, demand } of columns) if (names === null || names.includes(name ?? '')) demand()
      }
      if (isPart(constraint)) this.demand({ ...constraint, On: null, Using: null, constraint: null }, scope)
      for (const source of of(sides.empty)) source.view = { ...source.view, columns: source.view.columns.map((column) => ({ ...column, target: column.target && { ...column.target, canBeEmpty: true } })) }
    }
  }

  private factor(factor: Json, scope: Scope): void {
    const [kind, inside] = only(factor)
    if (!isPart(inside)) return
    const alias = isPart(inside.alias) ? (inside.alias as unknown as { name: Ident; columns?: Array<{ name: Ident }> }) : null
    const as = alias && low(alias.name.value)
    const add = (view: View, more: Partial<From> = {}) => void scope.sources.push({ as, view: renamed(view, alias?.columns), at: null, shared: null, ...more })
    if (kind === 'NestedJoin') {
      if (as === null) return this.joined(inside.table_with_joins as Part, scope)
      this.everything(inside.table_with_joins as Part, scope)
      return add(OPEN)
    }
    if (kind === 'Derived') {
      const view = this.query(inside.subquery as Part, { ...scope, outer: scope.outer })
      return add(view, { at: this.bracketsOf(inside.subquery as Part) })
    }
    const names = kind === 'Table' && (inside.args ?? null) === null ? identsIn(inside.name) : null
    if (names === null) {
      this.everything(inside, scope)
      return add(OPEN)
    }
    const last = names.at(-1)!
    const at = { from: this.signs.at(names[0]!.span.start), to: this.signs.at(last.span.end), needsName: as === null ? last.value : null }
    const called = as ?? low(last.value)
    if (names.length === 1 && scope.parts.has(low(last.value))) {
      const part = scope.parts.get(low(last.value))!
      if (part === null) return add(OPEN, { as: called })
      const through = ({ target, ...column }: Column): Column => ({ ...column, target: target && { ...target, through: [...target.through, part.shared] } })
      return add({ ...part.view, columns: part.view.columns.map(through) }, { as: called, at, shared: part.shared })
    }
    const draft = this.draft(this.options.tableOf({ schema: names.at(-2)?.value ?? null, name: last.value }))
    this.edits.push({ from: at.from, to: at.to, by: `${quoted(draft.name)}${at.needsName === null ? '' : ` AS ${quoted(at.needsName)}`}` })
    // a part of the rows, or a time of before, is nothing that the system could be asked for
    if (inside.sample) this.demand(inside.sample, scope)
    const columns = draft.table.fields.map((field): Column => ({ name: low(field.name), shown: field.name, target: inside.sample ? null : { draft, field, canBeEmpty: false, through: [] }, demand: () => void draft.fields.add(field) }))
    return add({ columns, isOpen: false, flat: inside.sample ? null : { draft, tests: [], isWhole: true } }, { as: called, at })
  }

  private draft(table: AppTable): Draft {
    const draft: Draft = { name: `nx_${this.drafts.length + 1}`, table, fields: new Set(), tests: [], top: null, sums: null, within: [], isGone: false }
    this.drafts.push(draft)
    return draft
  }

  /** A part that is not known here: every table in it is asked for with all that it has. */
  private everything(part: Json, scope: Scope): void {
    if (Array.isArray(part)) return part.forEach((one) => this.everything(one, scope))
    if (!isPart(part)) return
    if ('Table' in part && isPart(part.Table) && 'with_hints' in part.Table) {
      const own: Scope = { ...scope, sources: [] }
      this.factor(part, own)
      for (const { view, shared } of own.sources) {
        if (shared) shared.uses++
        for (const column of view.columns) column.demand()
      }
      return
    }
    if (isQuery(part)) {
      for (const column of this.query(part, scope).columns) column.demand()
      return
    }
    for (const one of Object.values(part)) this.everything(one, scope)
  }

  // --- names and conditions ---

  /** Every column that this name can stand for, in the nearest place that has one. */
  private columnsFor(names: readonly string[], scope: Scope): { columns: Column[]; isOwn: boolean } {
    for (let at: Scope | null = scope, isOwn = true; at !== null; at = at.outer, isOwn = false) {
      const [first, second] = names.map(low)
      const of = (sources: readonly From[], name: string) => sources.flatMap(({ view }) => view.columns.filter((column) => column.name === name))
      const table = names.length > 1 ? at.sources.filter(({ as }) => as === first || (names.length > 2 && as === second)) : []
      const found = names.length === 1 ? of(at.sources, first!) : table.length > 0 ? of(table, low(names[table[0]!.as === first ? 1 : 2]!)) : of(at.sources, first!)
      if (found.length > 0) return { columns: found, isOwn }
      // "select t from orders t": the name of a table is its whole row
      const row = names.length === 1 ? at.sources.filter(({ as }) => as === first) : []
      if (row.length > 0) {
        this.hasStar = true
        return { columns: row.flatMap(({ view: { columns } }) => columns.map((column) => ({ ...column, target: null }))), isOwn }
      }
      if (names.length === 1 && at.named.has(first!)) return { columns: [{ name: first!, shown: first!, target: null, demand: at.named.get(first!)! }], isOwn }
      if (table.length > 0) return { columns: [], isOwn }
    }
    return { columns: [], isOwn: false }
  }

  private targetOf(expr: Json, scope: Scope): Target | null {
    const names = namesIn(expr)
    if (names === null) return null
    const { columns, isOwn } = this.columnsFor(names, scope)
    return isOwn && columns.length === 1 ? columns[0]!.target : null
  }

  /** Goes through a part of the statement and asks for each column that it names. `isOrder`: there the statement's own names come first. */
  private demand(part: Json, scope: Scope, isOrder = false): void {
    if (Array.isArray(part)) return part.forEach((one) => this.demand(one, scope, isOrder))
    if (!isPart(part)) return
    const names = namesIn(part)
    if (names !== null) {
      if (isOrder && names.length === 1) scope.named.get(low(names[0]!))?.()
      const { columns } = this.columnsFor(names, scope)
      for (const column of columns) column.demand()
      if (columns.length === 0 && !isSomewhereOpen(scope)) this.unknown.add(names.at(-1)!)
      return
    }
    if (isQuery(part)) {
      if (this.done.has(part)) return
      for (const column of this.query(part, { ...scope, outer: scope.outer }).columns) column.demand()
      return
    }
    if ('Wildcard' in part || 'QualifiedWildcard' in part || (isPart(part.Function) && (functionName(part.Function) === 'columns' || (!Object.hasOwn(SUMS, functionName(part.Function)) && hasStarIn(part.Function))))) this.wholeRows(scope)
    for (const [key, one] of Object.entries(part)) if (!NO_COLUMN.has(key) || (key === 'name' && !('args' in part))) this.demand(one, scope, isOrder)
  }

  /** Of each table in sight. */
  private wholeRows(scope: Scope): void {
    this.hasStar = true
    for (let at: Scope | null = scope; at !== null; at = at.outer) for (const { view } of at.sources) for (const column of view.columns) column.demand()
  }

  /** `group by 2`, `order by 1`. */
  private positions(part: Json | undefined, columns: readonly Column[]): void {
    for (const [kind, inside] of listIn(part).map((one) => only(withoutBrackets(one)))) {
      const [what, value] = only(kind === 'Value' && isPart(inside) ? inside.value : null)
      if (what === 'Number') columns[Number((value as Json[])[0]) - 1]?.demand()
    }
  }

  /** A condition that every row fulfils that goes on. `sources`: those of whose rows the others can be left out before. */
  private holds(condition: Json, scope: Scope, sources: readonly From[]): void {
    const { zone, now, app: { ignoresCase } } = this.options
    const mine = new Set(sources.flatMap(({ view }) => view.columns.map(({ target }) => target)).filter((target) => target !== null))
    for (const draft of new Set([...mine].map((target) => target.draft))) {
      const through = new Set<Shared>()
      let canBeEmpty = false
      const fieldOf = (expr: Json): AppField | null => {
        const target = this.targetOf(expr, scope)
        if (!target || !mine.has(target) || target.draft !== draft) return null
        for (const shared of target.through) through.add(shared)
        canBeEmpty ||= target.canBeEmpty
        return target.field
      }
      const { test } = conditionIn(condition, { zone, now, ignoresCase, fieldOf })
      // a row that is not there is found by its empty fields, and there it has to stay away
      if (test && !(canBeEmpty && asksForEmpty(test))) draft.tests.push({ test, through: [...through] })
    }
    const [kind, inside] = only(condition)
    if (!isPart(inside)) return
    const queried = kind === 'In' && inside.negated !== true && isPart(inside.target) && isPart(inside.target.Subquery) ? inside.target.Subquery : null
    const link = (from: Target | null, to: Target | null, more: readonly Shared[] = []) => { if (from && to && from.draft !== to.draft && mine.has(to)) this.links.push({ from, to, through: more }) }
    if (kind === 'BinaryOp' && inside.op === 'Eq') {
      const [left, right] = [this.targetOf(inside.left!, scope), this.targetOf(inside.right!, scope)]
      link(left, right)
      link(right, left)
    }
    // "of the customers in Ulm": their numbers say which records are of use
    if (queried) {
      const { columns } = this.query(queried, scope)
      for (const column of columns) column.demand()
      this.done.add(queried)
      link(columns[0]?.target ?? null, this.targetOf(inside.expr!, scope))
    }
  }

  private columnsOf(item: Json, scope: Scope): Column[] {
    const [kind, inside] = only(item)
    const of = (expr: Json, shown: string | null): Column => {
      let isAsked = false
      return { name: shown && low(shown), shown: shown ?? '', target: this.targetOf(seenThrough(expr, scope), scope), demand: () => {
        if (isAsked) return
        isAsked = true
        // its own name is no column that it could be made of
        this.demand(expr, { ...scope, named: new Map([...scope.named].filter(([name]) => name !== (shown && low(shown)))) })
      } }
    }
    if (kind === 'UnnamedExpr') return [of(withoutBrackets(inside), namesIn(withoutBrackets(inside))?.at(-1) ?? null)]
    if (kind === 'ExprWithAlias' && isPart(inside)) return [of(withoutBrackets(inside.expr!), (inside.alias as unknown as Ident).value)]
    const isStar = kind === 'Wildcard' || kind === 'QualifiedWildcard'
    const [about, options] = kind === 'QualifiedWildcard' ? (inside as Json[]) : [null, inside]
    if (isStar) {
      this.hasStar = true
      const [, name] = only(about)
      const table = about === null ? null : low(identsIn(name)?.at(-1)?.value ?? '')
      const sources = scope.sources.filter(({ as }) => table === null || as === table)
      const { opt_exclude: without, wildcard_token: _, ...others } = isPart(options) ? options : {}
      const left = new Set(identsWithin(without ?? null).map(({ value }) => low(value)))
      const columns = sources.flatMap(({ view }) => view.columns.filter((column) => column.name === null || !left.has(column.name)))
      const isPlain = Object.values(others).every((one) => one === null) && sources.every(({ view }) => !view.isOpen)
      if (!isPlain) for (const column of columns) column.demand()
      if (isPlain) return columns
      this.demand(others, scope)
      return [...columns.map((column) => ({ ...column, target: null })), UNKNOWN]
    }
    this.demand(inside, scope)
    return [UNKNOWN]
  }

  // --- what the system can do by itself ---

  /** The rows of this source for which the condition holds, when the system can find exactly these. */
  private flatOf(source: From, where: Json, scope: Scope): Flat | null {
    const { flat } = source.view
    if (!flat) return null
    const { zone, now, app: { ignoresCase } } = this.options
    const found = where === null ? null : conditionIn(where, { zone, now, ignoresCase, fieldOf: (expr) => this.targetOf(expr, scope)?.field ?? null })
    if (found && !found.test) return { ...flat, isWhole: false }
    return { ...flat, tests: [...flat.tests, ...(found?.test ? partsOf(found.test) : [])], isWhole: flat.isWhole && (found?.isWhole ?? true) }
  }

  /**
   * The system adds up, and the engine adds up what it says. One of the tables becomes one with a row for each group of its records that are the same wherever the
   * statement looks at them, beside other tables too: whom such a record belongs to, all of its group belong to. Null: nothing was changed.
   */
  private sums(select: Part, order: Part | null, scope: Scope): From | null {
    const isDistinct = select.distinct === 'Distinct'
    if (this.options.addsUp === false || (!isDistinct && ((select.distinct ?? null) !== null || !(isGrouped(select.group_by) || hasSums(select) || (order !== null && hasSums(order)))))) return null
    if (scope.using === null || ['top', 'into', 'connect_by', 'prewhere', 'lateral_views'].some((key) => isGiven(select[key]))) return null
    const conditions = this.conditionsOf(select, scope)
    return conditions && (scope.sources.find((source) => this.summed(select, order, source, conditions, scope)) ?? null)
  }

  private summed(select: Part, order: Part | null, source: From, conditions: ReadonlyArray<On & { at: { from: number; to: number } }>, scope: Scope): boolean {
    const { app, zone, now } = this.options
    const { view: { flat }, at: place } = source
    if (!flat?.isWhole || !place) return false
    const { table } = flat.draft
    const isAlone = scope.sources.length === 1
    const [by, of, edits] = [new Map<string, AppField>(), new Map<string, Sums['of'][number]>(), [] as Edit[]]
    const own = new Set((select.projection as Json[]).flatMap((item) => { const [kind, inside] = only(item); return kind === 'ExprWithAlias' ? [low(((inside as Part).alias as unknown as Ident).value)] : [] }))
    const isExact = (test: Test): boolean => app.worded(table, test)?.isExact === true
    /** A column of this table, one of another one, or something that nobody knows here. */
    const columnOf = (names: readonly string[]): { name: string; field: AppField } | 'another' | null => {
      const { columns, isOwn } = this.columnsFor(names, scope)
      const [column] = columns
      if (!isOwn || columns.length !== 1 || column!.name === null) return null
      return !source.view.columns.includes(column!) ? 'another' : column!.target ? { name: column!.shown, field: column!.target.field } : null
    }
    const put = (name: string, how: 'records' | 'filled' | 'sum' | 'least' | 'most', field?: AppField): string => {
      const column = `nx_${how}${how === 'records' ? '' : `_${name}`}`
      of.set(column, field && how !== 'records' ? { how, field } : { how: 'records' })
      return quoted(column)
    }
    const added = (called: Part, name: string): boolean => {
      const how = SUMS[name]!
      const list = isPart(called.args) && isPart(called.args.List) ? called.args.List : null
      if (!list || isGiven(called.within_group) || isGiven(called.null_treatment) || isGiven(list.clauses)) return false
      // over each different value once, it does not matter how often there is one
      if (list.duplicate_treatment === 'Distinct') return look(list.args!) && look(called.filter ?? null)
      const [arg, ...others] = list.args as Json[]
      if (others.length > 0) return false
      const isStar = arg === undefined ? how === 'filled' || how === 'records' : isPart(arg) && arg.Unnamed === 'Wildcard'
      const [inside] = arg === undefined || isStar ? [null] : (argumentsOf(called) ?? [null])
      const isCount = isStar || (inside !== null && how === 'filled' && constantOf(inside, this.options) !== null)
      const names = inside === null ? null : namesIn(withoutBrackets(inside))
      const column = isCount ? null : names && columnOf(names)
      if (!look(called.filter ?? null)) return false
      // the least and the most of another table stay what they are
      if (column === 'another') return how === 'least' || how === 'most'
      if (!isCount && (!column || (how !== 'filled' && !(how === 'least' || how === 'most' ? IN_ORDER : COUNTED).has(column.field.type)))) return false
      const at = this.callAt(called)
      if (!at) return false
      const { from, to, filter } = at
      // a row of another table without a partner is one row
      if (isCount) edits.push({ from, to, by: `CAST(COALESCE(sum(${isAlone ? put('', 'records') : `COALESCE(${put('', 'records')}, 1)`})${filter}, 0) AS BIGINT)` })
      else if (how === 'filled') edits.push({ from, to, by: `CAST(COALESCE(sum(${put(column!.name, 'filled', column!.field)})${filter}, 0) AS BIGINT)` })
      else if (how === 'mean') {
        const { type, digits: [, behind] = [38, 6] } = column!.field
        const [sum, count] = [`sum(${put(column!.name, 'sum', column!.field)})${filter}`, `sum(${put(column!.name, 'filled', column!.field)})${filter}`]
        // two whole numbers and one division, as "avg" does it: the sum of an amount is none that a double holds
        const [above, below] = type === 'decimal' ? [`CAST(replace(CAST(${sum} AS VARCHAR), '.', '') AS HUGEINT)`, `1e${behind}`] : [sum, '1e0']
        edits.push({ from, to, by: `(CAST(${above} AS DOUBLE) / NULLIF(${count} * ${below}, 0))` })
      } else if (how !== 'records') edits.push({ from, to, by: `${how === 'sum' ? 'sum' : how === 'least' ? 'min' : 'max'}(${put(column!.name, how, column!.field)})${filter}` })
      return true
    }
    const look = (part: Json): boolean => {
      if (Array.isArray(part)) return part.every(look)
      if (!isPart(part)) return true
      if (part.Unnamed === 'Wildcard') return false
      const names = namesIn(part)
      if (names !== null) {
        const column = columnOf(names)
        if (column !== null && column !== 'another') by.set(column.name, column.field)
        return column !== null || (names.length === 1 && own.has(low(names[0]!)))
      }
      if (isQuery(part) || 'Wildcard' in part || 'QualifiedWildcard' in part) return false
      if (isPart(part.Function)) {
        const name = functionName(part.Function)
        if ((part.Function.over ?? null) !== null) return look(part.Function.args!) && look(part.Function.over!) && look(part.Function.filter ?? null)
        if (Object.hasOwn(SUMS, name)) return added(part.Function, name)
        return (SCALARS.has(name) || TODAY.has(name) || NOW.has(name)) && look(part.Function.args!)
      }
      return Object.entries(part).every(([key, one]) => NO_COLUMN.has(key) || look(one))
    }

    const tests: Test[] = [...flat.tests]
    for (const { expr, of: some, empty, at } of conditions) {
      const { test, isWhole } = conditionIn(expr, { zone, now, ignoresCase: app.ignoresCase, fieldOf: (one) => { const names = namesIn(one); const column = names && columnOf(names); return column && column !== 'another' ? column.field : null } })
      const isBefore = test !== null && some.includes(source) && !(empty.has(source) && asksForEmpty(test))
      if (isBefore) tests.push(...partsOf(test))
      // the system has looked at it already, and a row that is missing has nothing of it to look at
      if (isBefore && isWhole && !empty.has(source) && isExact(test)) edits.push({ ...at, by: 'TRUE' })
      else if (!look(expr)) return false
    }
    for (const name of scope.using!) {
      const column = source.view.columns.find((one) => one.name === name)
      if (column && !column.target) return false
      if (column) by.set(column.shown, column.target!.field)
    }
    const { from: _, selection: __, ...others } = select
    if (!look(others) || !look(order)) return false
    const fields = [...new Set(by.values())]
    // each record would be a group of its own
    if (table.key.every((key) => fields.some(({ name }) => name === key))) return false
    const wanted = { by: fields, of: [...of.values()] }
    if (fields.some(({ not }) => not?.has('group')) || wanted.of.some((one) => one.how === 'sum' && one.field.not?.has('sum')) || !app.canSum(table, wanted)) return false
    const all = both(...flat.tests)
    if (all !== null && !isExact(all)) return false

    const draft = this.draft(table)
    Object.assign(draft, { sums: { by, of }, tests: tests.map((one) => ({ test: one, through: [] })) })
    if (!source.shared) flat.draft.isGone = true
    this.edits.push({ from: place.from, to: place.to, by: `${quoted(draft.name)}${place.needsName === null ? '' : ` AS ${quoted(place.needsName)}`}` }, ...edits)
    // without a name of its own a column is called by its words
    const places = this.projected(select, scope.sources[0]!.at?.from ?? place.from)
    ;(select.projection as Json[]).forEach((item, index) => {
      const there = places[index]
      if (only(item)[0] !== 'UnnamedExpr' || !there || !edits.some(({ from, to }) => from >= there.from && to <= there.to)) return
      const written = this.text.slice(there.from, there.to)
      this.edits.push({ from: there.to, to: there.to, by: ` AS ${quoted(/^count\(\*?\)$/i.test(written) ? 'count_star()' : written.replaceAll('"', ''))}` })
    })
    return true
  }

  /** "The ten largest" are asked for, and not all of them. */
  private top(flat: Flat, source: From, { order, limit, isWhole }: { order: Part | null; limit: Limit; isWhole: boolean }, columns: readonly Column[], scope: Scope): void {
    if (!flat.isWhole || limit === 'unknown') return
    const most = isWhole ? this.options.most : Number.POSITIVE_INFINITY
    const rows = limit === 'none' ? most : Math.min(limit.rows, limit.skipped + most)
    if (!Number.isFinite(rows)) return
    const sorted = order === null ? [] : listIn(order)
    if (order !== null && only(order.kind)[0] === 'All') return
    const fields = sorted.map((one) => {
      const { expr, options } = one as { expr: Json; options: Part }
      const inner = withoutBrackets(expr)
      const names = namesIn(inner)
      const [what, value] = only(only(inner)[0] === 'Value' ? ((only(inner)[1] as Part).value as Json) : null)
      const named = names?.length === 1 ? columns.find(({ name }) => name === low(names[0]!)) : undefined
      const target = what === 'Number' ? (columns[Number((value as Json[])[0]) - 1]?.target ?? null) : named ? named.target : this.targetOf(inner, scope)
      const down = options.sort === 'Desc' || options.asc === false
      return target && IN_ORDER.has(target.field.type) && !target.field.not?.has('sort') ? { field: target.field, down, emptyFirst: options.nulls_first === true } : null
    })
    if (!fields.every((one) => one !== null)) return
    flat.draft.top = { top: { order: fields, rows }, through: source.shared ? [source.shared, ...throughOf(source)] : throughOf(source) }
  }

  /** Some systems have a place of their own for records without a value, and with a limit they would take that of others. */
  private canOrder({ order }: Top, test: Test | null): boolean {
    const filled = new Set((test === null ? [] : partsOf(test)).flatMap((one) => ('field' in one && one.is !== 'empty' ? [one.field] : [])))
    return this.options.app.empties === undefined || order.every(({ field, down, emptyFirst }) => down !== emptyFirst || field.isFilled === true || filled.has(field))
  }

  // --- places in the text ---

  /** The brackets around a query that stands in the place of a table. */
  private bracketsOf(query: Part): From['at'] {
    const [kind, select] = only(query.body)
    if ((query.with ?? null) !== null || kind !== 'Select' || !isPart(select)) return null
    const span = (select.select_token as unknown as { span?: Span } | null)?.span
    const from = span ? this.words.findIndex((word) => word.from === this.signs.at(span.start)) - 1 : -1
    const to = this.closing(from)
    return to === null ? null : { from: this.words[from]!.from, to: this.words[to]!.to, needsName: null }
  }

  /** From the name of a function to its last bracket, with the "filter" behind it. */
  private callAt(called: Part): { from: number; to: number; filter: string } | null {
    const [name] = identsIn(called.name) ?? []
    const at = name ? this.words.findIndex((word) => word.from === this.signs.at(name.span.start)) : -1
    const end = this.closing(at + 1)
    if (at < 0 || end === null) return null
    const last = (called.filter ?? null) === null ? end : this.closing(end + 2)
    if (last === null) return null
    return { from: this.words[at]!.from, to: this.words[last]!.to, filter: last === end ? '' : ` ${this.text.slice(this.words[end + 1]!.from, this.words[last]!.to)}` }
  }

  /** What stands between the commas behind "select". */
  private projected(select: Part, before: number): Array<{ from: number; to: number }> {
    const begin = this.signs.at((select.select_token as unknown as { span: Span }).span.start)
    const all: Array<{ from: number; to: number }> = []
    let from: number | null = null
    for (let [at, depth] = [this.words.findIndex((word) => word.from === begin) + 1, 0]; at < this.words.length && this.words[at]!.from < before; at++) {
      const { text, kind, from: here } = this.words[at]!
      if (depth === 0 && from === null && kind === 'word' && /^(?:distinct|all)$/i.test(text)) continue
      const isEnd = depth === 0 && (text === ',' || (kind === 'word' && low(text) === 'from'))
      if (isEnd && from !== null) all.push({ from, to: this.words[at - 1]!.to })
      if (text === '(' || text === '[' || text === '{') depth++
      if (text === ')' || text === ']' || text === '}') depth--
      from = isEnd ? null : (from ?? here)
    }
    return all
  }

  private closing(at: number): number | null {
    if (this.words[at]?.text !== '(') return null
    for (let [index, depth] = [at, 0]; index < this.words.length; index++) {
      if (this.words[index]!.text === '(') depth++
      else if (this.words[index]!.text === ')' && --depth === 0) return index
    }
    return null
  }

  /** Each condition behind "on" and "where", and where it stands. Null: that is not sure. */
  private conditionsOf(select: Part, scope: Scope): Array<On & { at: { from: number; to: number } }> | null {
    const begin = this.signs.at((select.select_token as unknown as { span: Span }).span.start)
    const parts: Array<{ is: 'on' | 'where'; from: number; to: number }> = []
    let [isBehindFrom, depth, open] = [false, 0, null as { is: 'on' | 'where'; from: number } | null]
    const close = (at: number): void => { if (open) parts.push({ ...open, to: at }); open = null }
    for (let at = this.words.findIndex((word) => word.from === begin) + 1; ; at++) {
      const word = this.words[at]
      if (word === undefined || (depth === 0 && /^[)\]};]$/.test(word.text))) { close(at); break }
      depth += this.deeper(at)
      const text = word.kind === 'word' && depth === 0 ? low(word.text) : ''
      if (text === 'from' && low(this.words[at - 1]!.text) !== 'distinct') isBehindFrom = true
      if (!isBehindFrom || depth !== 0) continue
      if (text === 'on' || text === 'where') { close(at); open = { is: text, from: at + 1 } }
      else if (BEHIND_WHERE.has(text) || word.text === ',' || (JOINING.has(text) && this.words[at + 1]?.text !== '(')) close(at)
    }
    const empty = new Set(scope.sources.filter(canBeEmpty))
    const wheres = (select.selection ?? null) === null ? [] : eachOf(select.selection!).map((expr): On => ({ expr, of: scope.sources, empty }))
    const placesOf = (is: 'on' | 'where') => parts.filter((part) => part.is === is).flatMap(({ from, to }) => this.eachIn(from, to))
    const [ons, others] = [placesOf('on'), placesOf('where')]
    if (ons.length !== scope.ons.length || others.length !== wheres.length) return null
    const all = [...scope.ons.map((one, at) => ({ ...one, at: ons[at]! })), ...wheres.map((one, at) => ({ ...one, at: others[at]! }))]
    return all.every(({ expr, at: { from, to } }) => this.placesWithin(expr).every((at) => at >= from && at < to)) ? all : null
  }

  /** How much deeper the text is behind this word: in brackets, or in a "case". */
  private deeper(at: number): number {
    const { kind, text } = this.words[at]!
    return /^[([{]$/.test(text) || (kind === 'word' && low(text) === 'case') ? 1 : /^[)\]}]$/.test(text) || (kind === 'word' && low(text) === 'end') ? -1 : 0
  }

  /** The parts of `a and (b and c)`, as `eachOf` takes them apart. */
  private eachIn(from: number, to: number): Array<{ from: number; to: number }> {
    if (this.closing(from) === to - 1) return this.eachIn(from + 1, to - 1)
    const ends: number[] = []
    for (let [at, depth, betweens] = [from, 0, 0]; at < to; at++) {
      depth += this.deeper(at)
      const text = depth === 0 && this.words[at]!.kind === 'word' ? low(this.words[at]!.text) : ''
      if (text === 'or') return [{ from: this.words[from]!.from, to: this.words[to - 1]!.to }]
      if (text === 'between') betweens++
      else if (text === 'and' && betweens > 0) betweens--
      else if (text === 'and') ends.push(at)
    }
    if (ends.length === 0) return from < to ? [{ from: this.words[from]!.from, to: this.words[to - 1]!.to }] : []
    return [...ends, to].flatMap((end, index) => this.eachIn(index === 0 ? from : ends[index - 1]! + 1, end))
  }

  private placesWithin(part: Json): number[] {
    if (Array.isArray(part)) return part.flatMap((one) => this.placesWithin(one))
    if (!isPart(part)) return []
    const span = part.span as unknown as Span | undefined
    return [...(typeof part.value === 'string' && (span?.start?.line ?? 0) > 0 ? [this.signs.at(span!.start)] : []), ...Object.entries(part).flatMap(([key, one]) => (key === 'span' ? [] : this.placesWithin(one)))]
  }
}

/** Words with which another table begins. */
const JOINING = new Set(['join', 'inner', 'cross', 'natural', 'full', 'left', 'right', 'semi', 'anti', 'asof', 'positional'])
const BEHIND_WHERE = new Set(['group', 'having', 'qualify', 'window', 'order', 'limit', 'offset', 'fetch', 'union', 'intersect', 'except'])
/** Of whose rows a condition behind "on" can leave some out before, and whose rows can be missing afterwards. */
const JOINS: Readonly<Record<string, { on: readonly string[]; empty: readonly string[] }>> = {
  Join: { on: ['left', 'right'], empty: [] }, Inner: { on: ['left', 'right'], empty: [] }, CrossJoin: { on: ['left', 'right'], empty: [] },
  Left: { on: ['right'], empty: ['right'] }, LeftOuter: { on: ['right'], empty: ['right'] }, Right: { on: ['left'], empty: ['left'] }, RightOuter: { on: ['left'], empty: ['left'] },
  Semi: { on: ['right'], empty: [] }, LeftSemi: { on: ['right'], empty: [] }, Anti: { on: ['right'], empty: [] }, LeftAnti: { on: ['right'], empty: [] },
}

/** `rows`: so many, with those that are skipped at the beginning. */
type Limit = { rows: number; skipped: number } | 'none' | 'unknown'
function limitOf(query: Part): Limit {
  const [kind, inside] = only(query.limit_clause)
  const fetch = query.fetch ?? null
  if (kind === '' && fetch === null) return 'none'
  const number = (expr: Json | undefined): number | null => { const value = constantOf(expr ?? null, { now: new Date(0), zone: 'UTC' }); return value?.is === 'number' && /^\d{1,9}$/.test(value.value) ? Number(value.value) : null }
  if (kind !== 'LimitOffset' || fetch !== null || !isPart(inside) || listIn(inside.limit_by).length > 0) return 'unknown'
  const [limit, offset] = [number(inside.limit), isPart(inside.offset) ? number(inside.offset.value) : 0]
  return limit === null || offset === null || limit + offset === 0 ? 'unknown' : { rows: limit + offset, skipped: offset }
}

const isSomewhereOpen = (scope: Scope): boolean => { for (let at: Scope | null = scope; at !== null; at = at.outer) if (at.sources.some(({ view }) => view.isOpen)) return true; return false }
const canBeEmpty = ({ view: { columns } }: From): boolean => columns.some(({ target }) => target?.canBeEmpty === true)
const throughOf = ({ view: { columns } }: From): readonly Shared[] => columns.find(({ target }) => target !== null)?.target?.through ?? []
const renamed = (view: View, names: ReadonlyArray<{ name: Ident }> | undefined): View => (names && names.length > 0 ? { ...view, columns: view.columns.map((column, at) => (names[at] ? { ...column, name: low(names[at].name.value), shown: names[at].name.value } : column)) } : view)
/** One through which no condition of a place outside goes. */
const sealed = (view: View): View => ({ ...view, flat: null, columns: view.columns.map((column) => ({ ...column, target: null })) })
const isQuery = (part: Part): boolean => 'body' in part && 'order_by' in part
function namesIn(expr: Json): string[] | null {
  const [kind, inside] = only(expr)
  if (kind === 'Identifier' && isPart(inside) && typeof inside.value === 'string') return [inside.value]
  return kind === 'CompoundIdentifier' && Array.isArray(inside) ? inside.map((one) => String((one as Part).value)) : null
}
const identsWithin = (part: Json): Ident[] => (Array.isArray(part) ? part.flatMap(identsWithin) : !isPart(part) ? [] : isPart(part.Identifier) ? [part.Identifier as unknown as Ident] : Object.values(part).flatMap(identsWithin))
const asksForEmpty = (test: Test): boolean => ('all' in test ? test.all.some(asksForEmpty) : 'any' in test ? test.any.some(asksForEmpty) : test.is === 'empty')

/** The expressions of "group by" and "order by", and any other list. */
function listIn(part: Json | undefined): Json[] {
  if (Array.isArray(part)) return part
  if (!isPart(part)) return []
  const [kind, inside] = only('kind' in part ? part.kind : part)
  return kind === 'Expressions' && Array.isArray(inside) ? (inside.every((one) => Array.isArray(one)) ? (inside[0] as Json[]) : inside) : []
}
const isGiven = (part: Json | undefined): boolean => (part ?? null) !== null && !(Array.isArray(part) && part.length === 0)
const hasStarIn = (called: Part): boolean => isPart(called.args) && isPart(called.args.List) && (called.args.List.args as Json[]).some((arg) => isPart(arg) && only(arg.Unnamed)[0] !== 'Expr')
const isGrouped = (group: Json | undefined): boolean => only(group)[0] !== 'Expressions' || listIn(group).length > 0 || (Array.isArray((group as Part).Expressions) && ((group as Part).Expressions as Json[]).slice(1).some((one) => Array.isArray(one) && one.length > 0))

/** A function that adds up, outside of a query inside. */
function hasSums(part: Json): boolean {
  return someCall(part, (called) => (called.over ?? null) === null && !SCALARS.has(functionName(called)) && !TODAY.has(functionName(called)) && !NOW.has(functionName(called)))
}
const hasWindow = (part: Json): boolean => someCall(part, (called) => (called.over ?? null) !== null)
function someCall(part: Json, is: (called: Part) => boolean): boolean {
  if (Array.isArray(part)) return part.some((one) => someCall(one, is))
  if (!isPart(part) || isQuery(part)) return false
  if (isPart(part.Function) && 'args' in part.Function && is(part.Function)) return true
  return Object.entries(part).some(([key, one]) => key !== 'from' && someCall(one, is))
}
