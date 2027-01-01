/**
 * Holds a query of the model against the map of the company: each table, column, function and link of it. What comes out holds no word of the model that
 * could be anything but a value, a title or the name of something that the map knows, and a program writes the query of the database from it.
 */
import type { Expr, Spot } from '../expr/tree.ts'
import { allOf, columnsIn, partsOf } from '../meanings/index.ts'
import type { Askable, AskableNumber } from './askable.ts'
import { parseQuery, type AskedExpr, type AskedJoin, type AskedQuery } from './parse.ts'
import { QueryError, type QueryCode, type QueryProblem } from './problem.ts'
import { both, call, compare, DAY_PARTS, day, not, Rows, typeOf, type Money, type PeriodUsed } from './rows.ts'
import type { CommonKey } from './things.ts'
import { listOf, refTo, Scope, wordOf, type JoinedBy, type UsedColumn, type UsedTable } from './scope.ts'

export type DayPart = 'year' | 'quarter' | 'month' | 'week' | 'day' | 'quarter_of_year' | 'month_of_year' | 'weekday' | 'day_of_month'
/** What each row has, or each group of rows. */
export type CheckedKey =
  | { kind: 'field'; field: string }
  | { kind: 'part'; part: DayPart; field: string }
  | { kind: 'choice'; cases: Array<{ when: Expr; then: string }>; otherwise: string | null }
  /** A number that is worked out in each row. Never for groups. */
  | { kind: 'number'; expr: Expr }
export type ColumnKind = 'text' | 'number' | 'whole' | 'flag' | 'time' | DayPart
/** What made a value out of many rows. Sums and counts of several lines can be added up, and nothing else can. */
export type HowMade = 'sum' | 'average' | 'min' | 'max' | 'count' | 'count_different'

export interface CheckedColumn {
  /** What the model calls it, or the title in the map. */
  title: string
  isOwnTitle: boolean
  /** Null: it is worked out of several of them, or its lines are amounts in different currencies. */
  how: HowMade | null
  kind: ColumnKind
  /** `EUR`, `%`, `days` */
  unit: string | null
  /** So many digits behind the point, when the query says it. */
  digits: number | null
  isPersonal: boolean
  /** The number with one meaning that stands here. */
  number: string | null
  /** The place of a key, or a formula over the functions `sum`, `average`, `min`, `max`, `count` and `count_different`. */
  from: { key: number } | { formula: Expr }
}
export interface CheckedTable {
  /** `t0`, `t1`, … */
  as: string
  id: string
  /** Its rows stay away without taking the others with them. */
  isOptional: boolean
  /** Absent for the first one. The columns that are equal, and what else holds then. */
  on: {
    pairs: Array<readonly [own: string, other: string]>
    only: Expr | null
    /** Of a thing that lies in several sources: the two rows belong together when these keys are the same, and `pairs` only names the fields. */
    keys?: { own: CommonKey; other: CommonKey }
    /** With `keys`: each row leads to one of these rows, also when its source has two with the same key. Then one of them counts. */
    isOne?: true
  } | null
}
/** Rows of other tables that a row of the question must have, or must not have. They choose among its rows, and never make two of one. */
export interface CheckedChoice {
  isNot: boolean
  /** The first one belongs to a table of the question, and each other one to one before it. None of them is optional. */
  tables: CheckedTable[]
  where: Expr | null
}
export interface CheckedQuestion {
  /**
   * One source of several is asked, and a program goes on with the rows (`packages/data-across/src/plan`). Each number has all its digits, each text is as it stands there, and the lines
   * have no order.
   */
  isPart?: true
  tables: CheckedTable[]
  where: Expr | null
  /** Only in a question that may go to several sources: `EXISTS`. Each of them has to hold, beside `where`. */
  chosen?: CheckedChoice[]
  keys: CheckedKey[]
  /** One line for each group. Without it, one line for each row. */
  isGrouped: boolean
  columns: CheckedColumn[]
  /** Comparisons of formulas. */
  having: Expr | null
  order: Array<{ by: { key: number } | { formula: Expr }; isDescending: boolean }>
  limit: number
  /** The day that "today" was, for a period and for the rows of a person. */
  today: string
  /** `partly`: the tables of which the person who asks may see only some rows. */
  used: { numbers: string[]; links: string[]; periods: PeriodUsed[]; partly: string[] }
  /** For whoever reads the answer, and for the model. */
  notes: string[]
}
export type QuestionCheck = { ok: true; question: CheckedQuestion } | { ok: false; problems: QueryProblem[] }

export interface QuestionOptions {
  /** Year-month-day. As a function: by the clock of the first table of the query, or by that of the company when the table names none. */
  today: string | ((zone: string | null) => string)
  /** The most rows of an answer. */
  limit: number
}

/** The tables of a question and those that only choose among its rows. Each `as` is there once. */
export const everyTableOf = ({ tables, chosen = [] }: Pick<CheckedQuestion, 'tables' | 'chosen'>): CheckedTable[] => [...tables, ...chosen.flatMap((one) => one.tables)]

const FUNCTIONS: Readonly<Record<string, HowMade>> = {
  sum: 'sum', total: 'sum', avg: 'average', average: 'average', mean: 'average', min: 'min', minimum: 'min', max: 'max', maximum: 'max', count: 'count', count_big: 'count', count_if: 'count', countif: 'count',
  count_distinct: 'count_different', count_different: 'count_different', approx_count_distinct: 'count_different', approx_distinct: 'count_different',
}
/** `measure(turnover)`: some systems have a word for a number with one meaning. */
const MEASURES = new Set(['measure', 'number', 'metric', 'aggregate', 'agg'])
/** The ways to write the month of a day as a text. */
const PATTERNS: Readonly<Record<string, DayPart>> = { 'yyyy-mm': 'month', '%y-%m': 'month', yyyy: 'year', '%y': 'year', 'yyyy-mm-dd': 'day', '%y-%m-%d': 'day', 'yyyy-"q"q': 'quarter', 'yyyy-q': 'quarter' }
const TO_TEXT = new Set(['to_char', 'date_format', 'format_date', 'strftime', 'format', 'to_varchar'])
const PART_OF: Readonly<Record<string, DayPart>> = { year_of: 'year', quarter_of: 'quarter_of_year', month_of: 'month_of_year', day_of: 'day_of_month', weekday_of: 'weekday' }
/** A Monday, from which days are counted as numbers. */
export const FIRST_MONDAY = '1900-01-01'
const MOST_PROBLEMS = 5
/** Of a rule about rows, so that it fits into a note. */
const LONGEST_RULE = 400

interface Outside {
  expr: Expr
  money: Money | null
  isWhole: boolean
  isDay: boolean
  unit: string | null
  title: string | null
  number: AskableNumber | null
  digits: number | null
}

const madeBy = (expr: Expr): HowMade | null => (expr.kind === 'call' && Object.values(FUNCTIONS).includes(expr.name as HowMade) ? (expr.name as HowMade) : null)
const bare = (expr: unknown): string => JSON.stringify(expr, (key, value: unknown) => (key === 'from' || key === 'to' ? undefined : value))
const isSame = (a: unknown, b: unknown): boolean => bare(a) === bare(b)

export function checkQuestion(text: string, askable: Askable, options: QuestionOptions): QuestionCheck {
  const parsed = parseQuery(text, { mayChoose: askable.isAcross === true })
  if (!parsed.ok) return { ok: false, problems: [parsed.problem] }
  const first = new Check(text, parsed.query, askable, options, null).run()
  if (!first.ok || first.always === null) return first
  // what holds for every number of the query is a condition of its rows, so that an index can help and no group stands there with nothing in it
  return new Check(text, parsed.query, askable, options, first.always).run()
}

class Check {
  private readonly text: string
  private readonly query: AskedQuery
  private readonly options: QuestionOptions
  private readonly scope: Scope
  private readonly today: () => string
  private readonly rows: Rows
  private readonly problems: QueryProblem[] = []
  /** The condition of the numbers that stands in WHERE already. */
  private readonly pushed: Expr | null
  /** For each function the condition of its number, or null when the model wrote it itself. */
  private readonly conditions: Array<Expr | null> = []
  private readonly numbers = new Set<AskableNumber>()
  private readonly notes = new Set<string>()
  private readonly multiplied = new Set<UsedTable>()
  /** Tables with a row for each value of this column, such as names in each language, of which the query takes all. */
  private readonly splitBy = new Map<UsedTable, { name: string; first: string }>()
  /** The tables that only choose among the rows, and how those of each choice belong to the others. */
  private readonly choosing: Scope[] = []
  private readonly choosingBy: JoinedBy[] = []
  private readonly periods: PeriodUsed[] = []
  private keys: CheckedKey[] = []
  private keyColumns: Array<Omit<CheckedColumn, 'title' | 'isOwnTitle'> & { title: string }> = []
  private items: Array<{ as: string | null; asked: AskedExpr; made: Outside }> = []
  private fixed: ReadonlyMap<string, string> = new Map()

  constructor(text: string, query: AskedQuery, askable: Askable, options: QuestionOptions, pushed: Expr | null) {
    this.text = text
    this.query = query
    this.options = options
    this.pushed = pushed
    this.scope = new Scope(askable)
    const { today } = options
    this.today = typeof today === 'string' ? () => today : () => today(this.scope.used[0]?.table.zone ?? null)
    this.rows = new Rows(this.scope, this.today, () => this.dayOfNumbers())
  }

  private fail(code: QueryCode, message: string, { from, to }: Spot): never {
    throw new QueryError(code, message, from, to)
  }
  /** Goes on after a mistake, so that the model hears of all of them at once. */
  private attempt<T>(work: () => T): T | null {
    try {
      return work()
    } catch (error) {
      if (!(error instanceof QueryError)) throw error
      if (this.problems.length < MOST_PROBLEMS && !this.problems.some(({ message }) => message === error.message)) this.problems.push(error.problem)
      return null
    }
  }

  run(): QuestionCheck & { always: Expr | null } {
    const { query } = this
    const tables = this.attempt(() => this.tables())
    if (tables === null) return { ok: false, problems: this.problems, always: null }
    // "currency = 'EUR' AND amount > 100": the first part says in which currency the second one counts
    this.rows.fixed = this.textsIn(this.scope, query.where)
    const parts = query.where === null ? [] : partsOfAnd(query.where)
    const where = both(parts.filter((part) => choiceIn(part) === null).map((part) => this.attempt(() => this.rows.condition(part))).filter((one) => one !== null))
    const chosen = parts.map((part) => choiceIn(part)).filter((one) => one !== null).map((one) => this.attempt(() => this.chosen(one))).filter((one) => one !== null)
    this.fixed = this.rows.fixed = new Map([...fixedOf(this.pushed), ...fixedOf(where)])
    this.countSeveral(tables, where)
    const isGrouped = query.isDistinct || query.groupBy.length > 0 || query.having !== null || [...query.items, ...query.orderBy].some(({ expr }) => this.isOverRows(expr))
    if (query.groupBy.length > 0) this.attempt(() => this.groupsOf(query.groupBy))
    const isOpen = query.groupBy.length === 0
    const columns = query.items.map((item) => this.attempt(() => this.column(item, isGrouped, isOpen)))
    if (isGrouped) for (const [key, column] of this.keyColumns.entries()) if (!columns.some((one) => one !== null && 'key' in one.from && one.from.key === key)) columns.push({ ...column, isOwnTitle: false })
    const having = query.having === null ? null : this.attempt(() => this.having(query.having!))
    const order = query.orderBy.map((one) => this.attempt(() => ({ by: this.orderBy(one.expr, isGrouped, columns), isDescending: one.isDescending })))
    if (query.isDistinct && this.conditions.length > 0) this.attempt(() => this.fail('not_allowed', 'SELECT DISTINCT and sums do not go together. Use GROUP BY.', query.items[0]!))
    const always = this.alwaysOfAll()
    if (this.problems.length > 0) return { ok: false, problems: this.problems, always: null }

    const good = columns.filter((one) => one !== null)
    const sorted = order.filter((one) => one !== null)
    // the same question gives the same order each time
    if (sorted.length === 0 && isGrouped) sorted.push(...this.keys.map((_, key) => ({ by: { key }, isDescending: false })))
    this.hints()
    const partly = this.onlySomeRows()
    return {
      ok: true, always,
      question: {
        tables, where: both([where, this.pushed].filter((one) => one !== null)), ...(chosen.length > 0 && { chosen }), keys: this.keys, isGrouped, columns: good, having, order: sorted, limit: Math.min(query.limit ?? this.options.limit, this.options.limit), today: this.today(),
        used: { numbers: [...this.numbers].map(({ id }) => id), links: [...new Set([...[this.scope, ...this.choosing].flatMap(({ joins }) => [...joins.values()]), ...this.choosingBy].map(({ link }) => link.id))], periods: [...this.rows.periods, ...this.periods], partly },
        notes: [...this.notes],
      },
    }
  }

  /** Without a word about it, somebody takes the sum of their own region for that of the company. */
  private onlySomeRows(): string[] {
    const partly = new Map([this.scope, ...this.choosing].flatMap(({ used }) => used).flatMap(({ table }) => (table.seen?.where ? [[table.id, { title: table.title, rule: table.seen.rule }] as const] : [])))
    for (const { title, rule } of partly.values()) {
      const those = rule === undefined || rule.length > LONGEST_RULE ? '' : `: those with ${rule}`
      this.notes.add(`The person who asks may see only some rows of "${title}"${those}. This answer is about those rows alone. Say so in a few words, so that nobody takes it for all of "${title}".`)
    }
    return [...partly.keys()]
  }

  private textsIn(scope: Scope, where: AskedExpr | null): Map<string, string> {
    return new Map((where === null ? [] : partsOfAnd(where)).flatMap((part) => {
      if (part.kind !== 'compare' || part.op !== '=' || part.left.kind !== 'name' || part.right.kind !== 'text') return []
      const { table, name } = part.left
      const used = scope.used.filter((one) => Object.hasOwn(one.table.fields, name) && (table === null || wordOf(one.called) === wordOf(table)))
      return used.length === 1 ? [[`${used[0]!.as}.${name}`, part.right.value] as const] : []
    }))
  }

  private tables(): CheckedTable[] {
    const { query } = this
    if (query.from === null) {
      const numbers = query.items.flatMap(({ expr }) => this.numbersIn(expr))
      const [first] = numbers
      if (!first) return this.fail('unexpected', 'FROM is missing: it names the table.', query.items[0]!)
      this.scope.add({ name: this.scope.askable.tables.find(({ id }) => id === first.table)!.name, as: null, from: query.items[0]!.from, to: query.items[0]!.to })
      return [{ as: 't0', id: first.table, isOptional: false, on: null }]
    }
    const { table } = this.scope.add(query.from)
    const all: CheckedTable[] = [{ as: 't0', id: table.id, isOptional: false, on: null }]
    for (const join of query.joins) all.push(this.joined(join, this.scope, this.rows))
    return all
  }
  private joined(join: AskedJoin, scope: Scope, rows: Rows): CheckedTable {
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
      return { as: own.as, id: own.table.id, isOptional: join.isLeft, on: this.onOf(own, by, others.map((one) => rows.condition(one)), join) }
  }
  private onOf(own: UsedTable, by: JoinedBy, others: readonly Expr[], spot: Spot): NonNullable<CheckedTable['on']> {
    const when = by.link.when === null ? [] : [this.when(by.link.from.table === own.table.id ? own : by.other, by.link.when, spot)]
    return { pairs: by.pairs.map(([mine, theirs]) => [`${own.as}.${mine}`, `${by.other.as}.${theirs}`] as const), only: both([...when, ...others]), ...(by.keys && { keys: by.keys }) }
  }
  private when(used: UsedTable, { field, equals }: { field: string; equals: string | number | boolean }, spot: Spot): Expr {
    const own = refTo({ used, name: field, field: used.table.fields[field]!, path: `${used.as}.${field}` }, spot)
    if (typeof equals === 'boolean') return equals ? own : not(own)
    return compare('==', own, typeof equals === 'number' ? { kind: 'literal', type: 'whole', value: String(equals), ...spotOf(spot) } : { kind: 'literal', type: 'text', value: equals, ...spotOf(spot) }, spot)
  }

  /**
   * `EXISTS (SELECT 1 FROM ticket t WHERE t.customer = c.id AND t.state = 'open')`, or `c.id IN (SELECT t.customer FROM ticket t WHERE t.state = 'open')`. The two have to be equal along a link of
   * the map, as in a JOIN, and everything else inside is about its own tables.
   */
  private chosen({ of, query, isNot, from, to }: Choice): CheckedChoice {
    const spot = { from, to }
    const inner = new Scope(this.scope.askable, [this.scope, ...this.choosing].reduce((sum, { used }) => sum + used.length, 0))
    this.choosing.push(inner)
    const rows = new Rows(inner, this.today, () => null)
    for (const { as, name, ...at } of [query.from!, ...query.joins]) {
      const called = as ?? name
      if (this.scope.used.some((one) => wordOf(one.called) === wordOf(called))) this.fail('two_meanings', `"${called}" is a table of the query outside already. Give the one inside a name of its own: FROM ${name} AS a.`, at)
    }
    inner.add(query.from!)
    const joined = query.joins.map((join) => this.joined(join, inner, rows))
    rows.fixed = this.textsIn(inner, query.where)

    const columnAt = (side: NamedColumn): { column: UsedColumn; isInner: boolean } => {
      const isInner = inner.has(side.table, side.name) || !this.scope.has(side.table, side.name)
      return { column: (isInner ? inner : this.scope).column(side.table, side.name, side), isInner }
    }
    const pairs: Array<readonly [UsedColumn, UsedColumn]> = []
    const conditions: Expr[] = []
    for (const part of query.where === null ? [] : partsOfAnd(query.where)) {
      if (part.kind === 'compare' && part.op === '=' && part.left.kind === 'name' && part.right.kind === 'name') {
        const [left, right] = [columnAt(part.left), columnAt(part.right)]
        if (left.isInner !== right.isInner) { pairs.push(left.isInner ? [left.column, right.column] : [right.column, left.column]); continue }
      }
      const outside = namesIn(part).find(({ table, name }) => !inner.has(table, name) && this.scope.has(table, name))
      if (outside) this.fail('not_allowed', `Inside of EXISTS and IN the two are brought together by "=" along a link of the map, and every other condition is about the tables inside. Put the one with "${outside.table === null ? '' : `${outside.table}.`}${outside.name}" outside.`, outside)
      conditions.push(rows.condition(part))
    }
    if (of !== null) {
      const [item, ...more] = query.items
      if (more.length > 0 || item!.expr.kind !== 'name') return this.fail('wrong_arguments', 'Behind IN stands SELECT with one column: customer IN (SELECT customer FROM ticket WHERE …).', item!)
      pairs.push([inner.column(item!.expr.table, item!.expr.name, item!.expr), this.scope.column(of.table, of.name, of)])
    }
    // the table inside that the link names. Without one the sentence says which links there are
    const own = pairs[0]?.[0].used ?? inner.used[0]!
    const by = this.scope.link(own, pairs, spot)
    this.choosingBy.push(by)
    this.periods.push(...rows.periods)
    const on = this.onOf(own, by, [], spot)
    const tables = rooted([{ as: inner.used[0]!.as, id: inner.used[0]!.table.id, isOptional: false, on: null }, ...joined], own.as, conditions)
    return { isNot, tables: [{ ...tables[0]!, on }, ...tables.slice(1)], where: both(conditions) }
  }

  /** The tables of which one row stands in several lines when all are brought together. */
  private countSeveral(tables: readonly CheckedTable[], where: Expr | null): void {
    const { used, joins } = this.scope
    const always = new Set([where, this.pushed, ...tables.map(({ on, isOptional }) => (on && !isOptional ? on.only : null))].flatMap(onlyOneIn))
    // `product_name` has a row for each language. With `language = 'E'` a product has one name
    const isMany = (to: UsedTable, own: UsedTable, by: JoinedBy): boolean => {
      const names = new Set([...(by.keys ? [] : by.pairs.map(([mine, theirs]) => (to === own ? mine : theirs))), ...[...always, ...onlyOneIn(tables.find(({ as }) => as === own.as)?.on?.only ?? null)].filter((path) => path.startsWith(`${to.as}.`)).map((path) => path.slice(to.as.length + 1))])
      const open = to.table.key.filter((name) => !names.has(name))
      const field = to.table.fields[open[0]!]
      if (open.length === 1 && to.table.key.length > 1 && field && 'enum' in field && field.enum) this.splitBy.set(to, { name: open[0]!, first: field.type === 'string' ? `'${String(field.enum[0])}'` : String(field.enum[0]) })
      return to.table.key.length === 0 || open.length > 0
    }
    const next = (from: UsedTable): Array<{ to: UsedTable; isMany: boolean }> => [...joins].flatMap(([own, by]) => [
      ...(own === from ? [{ to: by.other, isMany: by.isManyOther && isMany(by.other, own, by) }] : []),
      ...(by.other === from ? [{ to: own, isMany: by.isManyOwn && isMany(own, own, by) }] : []),
    ])
    const hasMany = (from: UsedTable, before: UsedTable | null): boolean => next(from).some(({ to, isMany }) => to !== before && (isMany || hasMany(to, from)))
    for (const one of used) if (hasMany(one, null)) this.multiplied.add(one)
  }

  // which part of the query goes through many rows

  private isOverRows(expr: AskedExpr): boolean {
    if (expr.kind === 'call' && (Object.hasOwn(FUNCTIONS, expr.name) || MEASURES.has(expr.name))) return true
    if (this.numberOf(expr) !== null) return true
    switch (expr.kind) {
      case 'call': return expr.args.some((arg) => this.isOverRows(arg))
      case 'math':
      case 'compare':
      case 'logic': return this.isOverRows(expr.left) || this.isOverRows(expr.right)
      case 'minus':
      case 'not': return this.isOverRows(expr.of)
      default: return false
    }
  }
  private numbersIn(expr: AskedExpr): AskableNumber[] {
    const own = this.numberOf(expr)
    if (own) return [own]
    if (expr.kind === 'call') return expr.args.flatMap((arg) => this.numbersIn(arg))
    if (expr.kind === 'math') return [...this.numbersIn(expr.left), ...this.numbersIn(expr.right)]
    return expr.kind === 'minus' ? this.numbersIn(expr.of) : []
  }
  /** `turnover`, `turnover()`, `measure(turnover)`, `order.turnover`. A column of this name comes first, and with both it is a question back. */
  private numberOf(expr: AskedExpr): AskableNumber | null {
    if (expr.kind === 'call') {
      if (MEASURES.has(expr.name) && expr.args.length === 1) { const [of] = expr.args; return of!.kind === 'name' || of!.kind === 'text' ? this.scope.numberNamed(of!.kind === 'name' ? of!.name : of!.value) : null }
      return expr.args.length === 0 && !Object.hasOwn(FUNCTIONS, expr.name) ? this.scope.numberNamed(expr.name) : null
    }
    if (expr.kind !== 'name') return null
    const number = this.scope.numberNamed(expr.name)
    if (!number || this.scope.used.length === 0) return number
    if (expr.table !== null && this.scope.usedNamed(expr.table, expr).table.id !== number.table) return null
    const column = this.scope.used.flatMap(({ table }) => Object.keys(table.fields)).find((name) => wordOf(name) === wordOf(expr.name))
    if (column === undefined) return number
    // a column of the very same name
    if (wordOf(number.name) === wordOf(expr.name)) return expr.table === null ? this.fail('two_meanings', `"${expr.name}" is a column and a number of the company. Write ${number.name}() for the number, or the table in front of the column.`, expr) : null
    return null
  }
  private dayOfNumbers(): UsedColumn | null {
    const { query } = this
    const numbers = [...query.items.map(({ expr }) => expr), ...query.orderBy.map(({ expr }) => expr), ...(query.having ? [query.having] : [])].flatMap((expr) => this.numbersIn(expr))
    const [first] = numbers
    if (!first || first.day === null || numbers.some((one) => one.table !== first.table || one.day !== first.day)) return null
    const used = this.scope.used.find(({ table }) => table.id === first.table)
    return used ? { used, name: first.day, field: used.table.fields[first.day]!, path: `${used.as}.${first.day}` } : null
  }

  // groups and rows

  private groupsOf(asked: AskedExpr[]): void {
    for (const one of asked) {
      const item = this.itemOf(one)
      const expr = item ?? one
      if (this.isOverRows(expr)) this.fail('not_allowed', 'A sum or a count is no group. GROUP BY names what each line of the answer stands for.', one)
      this.key(expr, true)
    }
  }
  /** What a number (`GROUP BY 1`) or a name behind AS means. */
  private itemOf(expr: AskedExpr): AskedExpr | null {
    const { items } = this.query
    if (expr.kind === 'number') {
      const item = /^\d{1,3}$/.test(expr.value) ? items[Number(expr.value) - 1] : undefined
      return item ? item.expr : this.fail('unexpected', `There is no column ${expr.value}. The query has ${items.length}.`, expr)
    }
    if (expr.kind !== 'name' || expr.table !== null) return null
    const named = items.find((item) => item.as !== null && wordOf(item.as) === wordOf(expr.name))
    // `order_day as order_day`, or a name that is a column too: the column itself
    if (!named || (named.expr.kind === 'name' && wordOf(named.expr.name) === wordOf(expr.name))) return null
    return named.expr
  }

  /** The place of a key, a new one when it is not there yet. */
  private key(expr: AskedExpr, isGroup: boolean): number {
    const { key, ...column } = this.keyOf(expr, isGroup)
    const at = this.keys.findIndex((one) => isSame(one, key))
    if (at >= 0) return at
    this.keyColumns.push({ ...column, how: null, digits: null, number: null, from: { key: this.keys.length } })
    return this.keys.push(key) - 1
  }

  private keyOf(expr: AskedExpr, isGroup: boolean): { key: CheckedKey } & Pick<CheckedColumn, 'title' | 'kind' | 'unit' | 'isPersonal'> {
    const right = isGroup ? 'group' : 'show'
    if (expr.kind === 'case') return { key: this.choice(expr), title: '', kind: 'text', unit: null, isPersonal: false }
    const part = this.partOf(expr)
    if (part) {
      const { name, field, path } = this.scope.may(part.column, right, expr)
      return { key: { kind: 'part', part: part.part, field: path }, title: field.title ?? name, kind: part.part, unit: null, isPersonal: field.personal === true }
    }
    if (expr.kind === 'name') {
      const column = this.scope.column(expr.table, expr.name, expr)
      const { name, field, path, used } = this.mayStand(column, isGroup, expr)
      const type = typeOf(field, used) ?? this.fail('not_allowed', `"${name}" holds several values in one row, and a line of an answer has one.`, expr)
      const kind = type.is === 'day' ? (field.type === 'string' && field.format === 'date-time' && !isGroup ? 'time' : 'day') : type.is === 'number' ? (type.isWhole ? 'whole' : 'number') : type.is
      const unit = type.is === 'number' ? (type.money?.currency ?? (type.money?.holder != null ? (this.fixed.get(type.money.holder) ?? null) : null)) : null
      return { key: kind === 'day' ? { kind: 'part', part: 'day', field: path } : { kind: 'field', field: path }, title: field.title ?? name, kind, unit, isPersonal: field.personal === true }
    }
    if (isGroup) return this.fail('not_allowed', 'A line stands for a column, for a part of a day such as date_trunc(\'month\', order_day), or for a CASE with texts.', expr)
    const { expr: made, type } = this.rows.numberIn(expr)
    for (const path of columnsIn(made)) this.scope.may(this.columnAt(path), 'show', expr)
    const isPersonal = columnsIn(made).some((path) => this.columnAt(path).field.personal === true)
    return { key: { kind: 'number', expr: made }, title: '', kind: type.isWhole ? 'whole' : 'number', unit: type.money?.currency ?? null, isPersonal }
  }
  /** Without a right to group, one line for each value would show every value. The sentence says what helps. */
  private mayStand(column: UsedColumn, isGroup: boolean, spot: Spot): UsedColumn {
    return this.scope.may(column, isGroup ? 'group' : 'show', spot)
  }
  private columnAt(path: string): UsedColumn {
    const [as, name] = [path.slice(0, path.indexOf('.')), path.slice(path.indexOf('.') + 1)]
    const used = this.scope.used.find((one) => one.as === as)!
    return { used, name, field: used.table.fields[name]!, path }
  }

  /** `date_trunc('month', d)`, `year(d)`, `to_char(d, 'YYYY-MM')`, `date(d)` */
  private partOf(expr: AskedExpr): { part: DayPart; column: UsedColumn } | null {
    if (expr.kind !== 'call') return null
    const begin = this.rows.beginOf(expr)
    if (begin) return { part: begin.unit, column: begin.column }
    const { name, args } = expr
    if (name === 'date' && args.length === 1) return { part: 'day', column: this.rows.dayColumn(args[0]!) }
    if (name === 'week' && args.length === 1) return this.fail('not_allowed', 'A week without its year means several weeks. Write date_trunc(\'week\', order_day).', expr)
    if (Object.hasOwn(DAY_PARTS, name) && args.length === 1) return { part: PART_OF[DAY_PARTS[name]!]!, column: this.rows.dayColumn(args[0]!) }
    if (TO_TEXT.has(name) && args.length === 2) {
      const [of, pattern] = args[0]!.kind === 'text' ? [args[1]!, args[0]!] : [args[0]!, args[1]!]
      const part = pattern.kind === 'text' && Object.hasOwn(PATTERNS, pattern.value.toLowerCase()) ? PATTERNS[pattern.value.toLowerCase()]! : null
      return part === null ? this.fail('not_allowed', 'Write date_trunc(\'month\', order_day). The answer writes the months itself.', expr) : { part, column: this.rows.dayColumn(of) }
    }
    return null
  }

  private choice({ cases, otherwise }: Extract<AskedExpr, { kind: 'case' }>): CheckedKey {
    const label = (expr: AskedExpr): string => (expr.kind === 'text' || expr.kind === 'number' ? expr.value : this.fail('not_allowed', 'Behind THEN and ELSE stands a text that names the group.', expr))
    return { kind: 'choice', cases: cases.map(({ when, then }) => ({ when: this.rows.condition(when), then: label(then) })), otherwise: otherwise === null || otherwise.kind === 'nothing' ? null : label(otherwise) }
  }

  private column({ expr, as }: AskedQuery['items'][number], isGrouped: boolean, isOpen: boolean): CheckedColumn {
    const title = as === null ? null : (as.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 80) || null)
    if (expr.kind === 'all') return this.fail('unexpected', `Name the columns that you need, and not all of them. ${this.scope.used.map((one) => `${one.called} has ${listOf(Object.keys(one.table.fields).filter((name) => (one.table.fields[name]!.agents_may as readonly string[] | undefined)?.includes('show')))}`).join('. ')}.`, expr)
    if (isGrouped && this.isOverRows(expr)) {
      const made = this.outside(expr)
      this.items.push({ as, asked: expr, made })
      const kind = made.isDay ? 'day' : made.isWhole && made.digits === null ? 'whole' : 'number'
      return { title: title ?? made.title ?? this.written(expr), isOwnTitle: title !== null, how: made.money?.currency === null ? null : madeBy(made.expr), kind, unit: made.unit, digits: made.digits, isPersonal: this.isPersonal(made.expr), number: made.number?.id ?? null, from: { formula: made.expr } }
    }
    const before = this.keys.length
    const at = this.key(expr, isGrouped)
    if (isGrouped && !isOpen && at >= before) { this.keys.pop(); this.keyColumns.pop(); return this.fail('not_allowed', 'This column has another value in each row of a group. Put it into GROUP BY, or say what to make of it, such as sum(…).', expr) }
    const column = this.keyColumns[at]!
    return { ...column, title: title ?? (column.title || this.written(expr)), isOwnTitle: title !== null }
  }
  /** What nobody has a name for is called what it is. */
  private written({ from, to }: Spot): string {
    const words = this.text.slice(from, to).replace(/\s+/g, ' ').trim()
    return words.length > 60 ? `${words.slice(0, 57)}...` : words
  }
  private isPersonal(expr: Expr): boolean {
    // how many there are says nothing about one of them
    return [...partsOf(expr)].some((part) => part.kind === 'call' && (part.name === 'min' || part.name === 'max') && columnsIn(part.args[0]!).some((path) => this.columnAt(path).field.personal === true))
  }

  // what is made of many rows

  private outside(expr: AskedExpr): Outside {
    const { from, to } = expr
    const plain = { money: null, isWhole: false, isDay: false, unit: null, title: null, number: null, digits: null }
    const own = this.numberOf(expr)
    if (own) return this.named(own, expr)
    switch (expr.kind) {
      case 'number': return { ...plain, expr: { kind: 'literal', type: expr.value.includes('.') ? 'decimal' : 'whole', value: expr.value, from, to }, isWhole: !expr.value.includes('.') }
      case 'minus': { const of = this.outside(expr.of); return { ...of, expr: { kind: 'minus', of: of.expr, from, to }, title: null, number: null } }
      case 'math': return this.workedOut(expr)
      case 'name': {
        const item = this.itemOf(expr)
        if (item && this.isOverRows(item)) return this.outside(item)
        return this.fail('wrong_type', `"${expr.name}" has another value in each row. Say what to make of them, such as sum(${expr.name}).`, expr)
      }
      case 'call': return this.function(expr)
      default: return this.fail('wrong_type', 'A sum, a count or a number has to stand here.', expr)
    }
  }

  private workedOut(expr: Extract<AskedExpr, { kind: 'math' }>): Outside {
    const { op, from, to } = expr
    const [left, right] = [this.outside(expr.left), this.outside(expr.right)]
    const [a, b] = [left.money, right.money]
    if (left.isDay || right.isDay) this.fail('wrong_type', 'With days nothing is worked out here.', expr)
    if (op === '*' && a && b) this.fail('wrong_type', 'Two amounts of money are never multiplied.', expr)
    if ((op === '+' || op === '-' || op === '/') && a && b && a.currency !== b.currency) this.fail('wrong_currency', 'These amounts are in different currencies, and nothing is converted.', expr)
    const isPlain = (one: Outside) => one.expr.kind === 'literal'
    const money = op === '/' ? (a && b ? null : a) : (a ?? b)
    // a sum of things with one unit keeps it. 100 * a / b has none that somebody would know
    const unit = money?.currency ?? (op === '+' || op === '-' ? (left.unit === right.unit ? left.unit : isPlain(left) ? right.unit : isPlain(right) ? left.unit : null) : null)
    return { expr: { kind: 'math', op, left: left.expr, right: right.expr, from, to }, money, isWhole: op !== '/' && left.isWhole && right.isWhole, isDay: false, unit, title: null, number: null, digits: null }
  }

  private function(expr: Extract<AskedExpr, { kind: 'call' }>): Outside {
    const { name, args } = expr
    if (MEASURES.has(name)) return this.fail('unknown_function', `The company has no number of this name. It has ${listOf(this.scope.askable.numbers.map((one) => one.name)) || 'none'}.`, expr)
    if (name === 'round' && (args.length === 1 || args.length === 2)) {
      const digits = args.length === 1 ? 0 : args[1]!.kind === 'number' && /^[0-6]$/.test(args[1]!.value) ? Number(args[1]!.value) : this.fail('wrong_arguments', 'Numbers are rounded to 0 to 6 digits.', expr)
      return { ...this.outside(args[0]!), digits }
    }
    // a sum of nothing is 0 already, and what is divided by zero is empty
    if (['coalesce', 'ifnull', 'nvl', 'zeroifnull'].includes(name) && args.length > 0 && (args.length === 1 || (args.length === 2 && isZero(args[1]!)))) {
      const of = this.outside(args[0]!)
      const parts = [...partsOf(of.expr)]
      if (parts.some((part) => (part.kind === 'math' && part.op === '/') || (part.kind === 'call' && !['sum', 'count', 'count_different'].includes(part.name)))) return this.fail('not_allowed', 'What cannot be worked out stays empty, and is not 0. Take this function out.', expr)
      return of
    }
    if (name === 'nullif' && args.length === 2 && isZero(args[1]!)) return this.outside(args[0]!)
    if (!Object.hasOwn(FUNCTIONS, name)) return this.fail('unknown_function', `There is no function "${name}" here. Over many rows there are sum, avg, min, max, count and count(DISTINCT …), each of them with FILTER (WHERE …), and round and + - * / between them.`, expr)
    return this.overRows(FUNCTIONS[name]!, expr)
  }

  /** One function over the rows. `sum(CASE WHEN a THEN b END)` is `sum(b) FILTER (WHERE a)`. */
  private overRows(how: HowMade, expr: Extract<AskedExpr, { kind: 'call' }>): Outside {
    const { name, args, isDistinct } = expr
    const conditions = expr.only === null ? [] : [this.rows.condition(expr.only)]
    if (args.length > 1) this.fail('wrong_arguments', `"${name}" takes one value.`, expr)
    let of: AskedExpr | undefined = args[0]
    if ((name === 'count_if' || name === 'countif') && of) { conditions.push(this.rows.condition(of)); of = undefined }
    let isCounted = how === 'count'
    if (of?.kind === 'case' && !isDistinct) {
      const [first, ...more] = of.cases
      const rest = of.otherwise
      const isNothing = rest === null || rest.kind === 'nothing' || (how === 'sum' && isZero(rest))
      if (more.length > 0 || !isNothing) this.fail('not_allowed', `Write ${name}(value) FILTER (WHERE condition).`, of)
      conditions.push(this.rows.condition(first!.when))
      of = first!.then
      // sum(case when … then 1 else 0 end) counts
      if (of.kind === 'number' && Number(of.value) === 1 && (how === 'sum' || how === 'count')) [of, isCounted] = [undefined, true]
    } else if (of?.kind === 'case') {
      const [first, ...more] = of.cases
      if (more.length > 0 || (of.otherwise !== null && of.otherwise.kind !== 'nothing')) this.fail('not_allowed', 'Write count(DISTINCT column) FILTER (WHERE condition).', of)
      conditions.push(this.rows.condition(first!.when))
      of = first!.then
    }
    if (isCounted && !isDistinct) {
      if (of && of.kind !== 'all' && of.kind !== 'number' && of.kind !== 'text') {
        if (of.kind !== 'name') this.fail('wrong_arguments', 'count takes a column, or nothing: count(*).', of)
        else conditions.push(not(call('is_missing', [refTo(this.scope.column(of.table, of.name, of), of)], of)))
      }
      const table = of?.kind === 'name' ? this.scope.column(of.table, of.name, of).used : this.counted(expr)
      this.once(table, 'count', expr)
      conditions.push(...this.isThere(table, expr))
      return this.made('count', null, conditions, expr, { isWhole: true, title: table.table.title })
    }
    if (of === undefined || of.kind === 'all') return this.fail('wrong_arguments', `"${name}" needs a column: ${name}(net_amount).`, expr)
    if (isDistinct || how === 'count_different') {
      if (how !== 'count' && how !== 'count_different') this.fail('not_allowed', `${name}(DISTINCT …) is not possible: two equal amounts can be two things.`, expr)
      if (of.kind !== 'name') return this.fail('wrong_arguments', 'Different values are counted of one column: count(DISTINCT customer).', of)
      const column = this.scope.column(of.table, of.name, of)
      return this.made('count_different', refTo(column, of), conditions, expr, { isWhole: true, title: column.field.title ?? column.name })
    }
    if (how === 'sum' && of.kind === 'call' && ['coalesce', 'ifnull', 'nvl'].includes(of.name) && of.args.length === 2 && isZero(of.args[1]!)) of = of.args[0]!
    return this.ofValue(how, of, conditions, expr)
  }

  private ofValue(how: HowMade, of: AskedExpr, conditions: Expr[], expr: AskedExpr): Outside {
    const value = this.rows.value(of)
    const title = value.column ? (value.column.field.title ?? value.column.name) : null
    if (how === 'min' || how === 'max') {
      if (value.column && value.column.field.agents_may !== undefined && !['show', 'group', 'add_up'].some((right) => (value.column!.field.agents_may as readonly string[]).includes(right))) this.scope.may(value.column, 'show', of)
      if (value.type.is === 'day') return this.made(how, call('days_between', [day(FIRST_MONDAY, of), value.expr], of), conditions, expr, { isDay: true, title })
    }
    if (value.type.is !== 'number') return this.fail('wrong_type', `${value.column ? `"${value.column.name}"` : 'This'} is no number, so "${how}" makes nothing of it.${value.type.is === 'text' ? ' Different texts are counted with count(DISTINCT …).' : ''}`, of)
    const columns = columnsIn(value.expr).map((path) => this.columnAt(path))
    if (how === 'sum' || how === 'average') {
      if (value.column) this.scope.may(value.column, 'add_up', of)
      else for (const column of columns) if (!['show', 'add_up'].some((right) => (column.field.agents_may as readonly string[]).includes(right))) this.scope.may(column, 'add_up', of)
      for (const path of this.repeated(value.expr)) this.once(this.columnAt(path).used, how, expr)
      if (columns.length === 0) this.fail('wrong_arguments', `"${how}" needs a column.`, expr)
    }
    let { money } = value.type
    if (money !== null && money.currency === null) {
      const { holder } = money
      const currency = holder === null ? undefined : (this.fixed.get(holder) ?? fixedOf(both(conditions)).get(holder))
      const isKey = this.keys.some((key) => key.kind === 'field' && key.field === holder)
      if (currency === undefined && !isKey) {
        const name = holder!.slice(holder!.indexOf('.') + 1)
        this.fail('wrong_currency', `These amounts are in the currency that "${name}" names in each row, and two currencies are never added up. Write WHERE ${name} = 'EUR', or GROUP BY ${name}.`, of)
      }
      money = { currency: currency ?? null, holder }
    }
    return this.made(how, value.expr, conditions, expr, { money, isWhole: value.type.isWhole && how !== 'average', title, unit: money?.currency ?? null })
  }

  private made(how: HowMade, value: Expr | null, conditions: Expr[], spot: Spot, { money = null, isWhole = false, isDay = false, title = null, unit = null }: Partial<Outside>): Outside {
    this.conditions.push(null)
    const when = both(conditions)
    return { expr: call(how, [...(value ? [value] : []), ...(when ? [when] : [])], spot), money, isWhole, isDay, unit, title, number: null, digits: null }
  }

  /** The table whose rows are the lines of all tables together. */
  private counted(spot: Spot): UsedTable {
    const { used } = this.scope
    if (used.length === 1) return used[0]!
    return used.find((one) => !this.multiplied.has(one)) ?? this.fail('counted_twice', 'Nobody knows here what a line is: rows of two tables stand beside each other, each of them several times. Ask about each table in a query of its own.', spot)
  }
  /** After LEFT JOIN a line can stand there without a row of this table, and nobody counts what is not there. */
  private isThere(used: UsedTable, spot: Spot): Expr[] {
    const by = used.isOptional ? this.scope.joins.get(used) : undefined
    return by ? [not(call('is_missing', [{ kind: 'reference', reference: { root: 'row', path: [`${used.as}.${by.pairs[0]![0]}`] }, from: spot.from, to: spot.to }], spot))] : []
  }
  /**
   * The columns whose value would count once for each line in which its row stands. The price of a part is none beside the pieces of a line: `l.pieces * p.price` belongs to that line,
   * whereas `l.pieces + p.price` takes the price again for each of them.
   */
  private repeated(value: Expr): string[] {
    if (value.kind === 'math') {
      const [left, right] = [this.repeated(value.left), this.repeated(value.right)]
      if (value.op !== '*' && value.op !== '/') return [...left, ...right]
      const isOfLine = (side: Expr) => columnsIn(side).some((path) => !this.multiplied.has(this.columnAt(path).used))
      return [...(isOfLine(value.right) ? [] : left), ...(isOfLine(value.left) ? [] : right)]
    }
    // the days from an order to one of its parcels belong to that parcel, also when the order has several
    if (value.kind === 'call' && value.name === 'days_between' && columnsIn(value).some((path) => !this.multiplied.has(this.columnAt(path).used))) return []
    return columnsIn(value)
  }
  private once(used: UsedTable, how: string, spot: Spot): void {
    if (!this.multiplied.has(used)) return
    const many = this.scope.used.filter((one) => one !== used && !this.multiplied.has(one)).map((one) => one.called)
    this.fail('counted_twice', `One row of ${used.called} stands here in several lines, because it is joined with ${many.length > 0 ? many.join(' and ') : 'tables that have several rows for it'}. ${how === 'count' ? `Write count(DISTINCT ${used.called}.${used.table.key[0] ?? 'column'}).` : 'Its amounts would count several times. Ask about them in a query of their own.'}${this.splitHelp() || this.choosesHelp(used, many[0])}`, spot)
  }

  /** A join with the names of the products in all languages counts each product once for each of them. */
  private splitHelp(): string {
    return [...this.splitBy].map(([{ called }, { name, first }]) => ` ${called} has a row for each ${name}. Take one of them with ${called}.${name} = ${first}.`).join('')
  }
  /** "What did customers with an open complaint buy": the complaints only say which customers are meant. */
  private choosesHelp(used: UsedTable, many: string | undefined): string {
    const by = many === undefined || this.scope.askable.isAcross !== true ? undefined : this.scope.joins.get(this.scope.used.find((one) => one.called === many)!)
    if (!by) return ''
    const pairs = by.pairs.map(([own, other]) => `${many}.${own} = ${by.other.called}.${other}`).join(' AND ')
    return ` When ${many} only says which rows count, take it out of JOIN and write WHERE EXISTS (SELECT 1 FROM ${this.scope.used.find((one) => one.called === many)!.table.name} ${many} WHERE ${pairs} AND …).`
  }

  /** A number with one meaning: its own formula and its own condition, whatever else the query asks. */
  private named(number: AskableNumber, expr: AskedExpr): Outside {
    const of = this.scope.used.filter(({ table }) => table.id === number.table)
    const table = expr.kind === 'name' && expr.table !== null ? this.scope.usedNamed(expr.table, expr) : of[0]
    if (!table || table.table.id !== number.table) return this.fail('unknown_table', `"${number.name}" is worked out from ${this.scope.askable.tables.find(({ id }) => id === number.table)!.name}, which is not in this query. Take it into FROM or JOIN.`, expr)
    if (of.length > 1 && !(expr.kind === 'name' && expr.table !== null)) this.fail('two_meanings', `"${number.name}" can be ${of.map((one) => `${one.called}.${number.name}`).join(' or ')}.`, expr)
    this.once(table, 'sum', expr)
    this.numbers.add(number)
    const own = (tree: Expr): Expr => withNames(tree, (name) => `${table.as}.${name}`)
    const where = number.where && own(number.where)
    const only = expr.kind === 'call' && expr.only !== null ? this.rows.condition(expr.only) : null
    const isPushed = where !== null && this.pushed !== null && isSame(where, this.pushed)
    const conditions = [...(where && !isPushed ? [where] : []), ...(only ? [only] : []), ...this.isThere(table, expr)]
    // in WHERE it would take away the lines that LEFT JOIN keeps
    const made = withCondition(own(number.formula), both(conditions), () => this.conditions.push(table.isOptional ? null : where))
    const isWhole = made.kind === 'call' && (made.name === 'count' || made.name === 'count_different')
    return { expr: made, money: number.currency === null ? null : { currency: number.currency, holder: null }, isWhole, isDay: false, unit: number.unit, title: number.title, number, digits: null }
  }

  /** The condition that all functions of the query have in common, when each of them belongs to a number. */
  private alwaysOfAll(): Expr | null {
    if (this.pushed !== null) return null
    const [first] = this.conditions
    return first && this.conditions.every((one) => isSame(one, first)) ? first : null
  }

  private having(expr: AskedExpr): Expr {
    const { from, to } = expr
    switch (expr.kind) {
      case 'logic': return { kind: 'logic', op: expr.op, left: this.having(expr.left), right: this.having(expr.right), from, to }
      case 'not': return not(this.having(expr.of))
      case 'between': return both([this.having({ kind: 'compare', op: '>=', left: expr.of, right: expr.low, from, to }), this.having({ kind: 'compare', op: '<=', left: expr.of, right: expr.high, from, to })])!
      case 'compare': {
        if (!this.isOutside(expr.left) && !this.isOutside(expr.right)) return this.fail('not_allowed', 'HAVING compares sums and counts. A condition about single rows belongs to WHERE.', expr)
        const [left, right] = [this.outside(expr.left), this.outside(expr.right)]
        if (left.isDay || right.isDay) this.fail('not_allowed', 'HAVING compares numbers.', expr)
        return compare(({ '=': '==', '<>': '!=' } as Record<string, '==' | '!='>)[expr.op] ?? (expr.op as '<'), left.expr, right.expr, expr)
      }
      default: return this.fail('wrong_type', 'HAVING needs a comparison: HAVING count(*) > 10.', expr)
    }
  }
  /** Also by the name that a sum has behind AS. */
  private isOutside(expr: AskedExpr): boolean {
    if (this.isOverRows(expr)) return true
    if (expr.kind === 'math') return this.isOutside(expr.left) || this.isOutside(expr.right)
    const item = expr.kind === 'name' ? this.itemOf(expr) : null
    return item !== null && this.isOverRows(item)
  }

  private orderBy(expr: AskedExpr, isGrouped: boolean, columns: ReadonlyArray<CheckedColumn | null>): CheckedQuestion['order'][number]['by'] {
    const { items } = this.query
    const place = expr.kind === 'number' ? Number(expr.value) - 1 : expr.kind === 'name' && expr.table === null ? items.findIndex((item) => item.as !== null && wordOf(item.as) === wordOf(expr.name)) : -1
    if (expr.kind === 'number') this.itemOf(expr)
    const column = columns[place]
    if (place >= 0 && column) return column.from
    if (isGrouped && this.isOutside(expr)) return { formula: this.outside(expr).expr }
    if (!isGrouped) return { key: this.key(expr, false) }
    const before = this.keys.length
    const at = this.key(expr, true)
    if (at < before) return { key: at }
    this.keys.pop()
    this.keyColumns.pop()
    return this.fail('not_allowed', 'ORDER BY names a column of the answer.', expr)
  }

  /** The company has a number for this, and the model wrote a sum of its own. */
  private hints(): void {
    for (const { made } of this.items) {
      if (made.number !== null) continue
      for (const number of this.scope.askable.numbers) {
        // how many customers there are is another question than how many are new
        if (columnsIn(number.formula).length === 0) continue
        const used = this.scope.used.find(({ table }) => table.id === number.table)
        if (used && isSame(made.expr, withNames(number.formula, (name) => `${used.as}.${name}`))) this.notes.add(`The company has a number of its own for this: ${number.name} (${number.title}).${number.written.where === null ? '' : ` It counts only rows with ${number.written.where}, and this query counts all.`}`)
      }
    }
  }
}

type NamedColumn = Extract<AskedExpr, { kind: 'name' }>
type Choice = Extract<AskedExpr, { kind: 'rows' }> & { isNot: boolean }
/** `EXISTS (…)`, `NOT EXISTS (…)`, `a IN (SELECT …)` and `a NOT IN (SELECT …)`. */
function choiceIn(part: AskedExpr, isNot = false): Choice | null {
  return part.kind === 'not' ? choiceIn(part.of, !isNot) : part.kind === 'rows' ? { ...part, isNot } : null
}
function namesIn(expr: unknown): NamedColumn[] {
  if (typeof expr !== 'object' || expr === null) return []
  return (expr as { kind?: unknown }).kind === 'name' ? [expr as NamedColumn] : Object.values(expr).flatMap(namesIn)
}
/** The same tables with another one as the first. All of them are brought together by JOIN, so it does not matter which one begins: what stands behind ON is a condition of all of them. */
function rooted(tables: readonly CheckedTable[], root: string, conditions: Expr[]): CheckedTable[] {
  if (tables[0]!.as === root) return [...tables]
  const made: CheckedTable[] = [{ ...tables.find(({ as }) => as === root)!, on: null }]
  const isIn = (as: string): boolean => made.some((one) => one.as === as)
  const open = tables.filter(({ on }) => on !== null)
  while (open.length > 0) {
    const at = open.findIndex(({ as, on }) => isIn(as) || isIn(on!.pairs[0]![1].split('.')[0]!))
    const [{ as, id, on }] = open.splice(at, 1) as [CheckedTable & { on: NonNullable<CheckedTable['on']> }]
    if (on.only) conditions.push(on.only)
    const other = on.pairs[0]![1].split('.')[0]!
    if (isIn(as)) made.push({ as: other, id: tables.find((one) => one.as === other)!.id, isOptional: false, on: { pairs: on.pairs.map(([own, one]) => [one, own] as const), only: null, ...(on.keys && { keys: { own: on.keys.other, other: on.keys.own } }) } })
    else made.push({ as, id, isOptional: false, on: { ...on, only: null } })
  }
  return made
}

const spotOf = ({ from, to }: Spot): Spot => ({ from, to })
const isZero = (expr: AskedExpr): boolean => expr.kind === 'number' && Number(expr.value) === 0
const partsOfAnd = (expr: AskedExpr): AskedExpr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...partsOfAnd(expr.left), ...partsOfAnd(expr.right)] : [expr])

/** The columns that have one text in every row for which this holds. */
function fixedOf(expr: Expr | null): Map<string, string> {
  const fixed = new Map<string, string>()
  for (const part of expr ? allOf(expr) : []) {
    if (part.kind === 'compare' && part.op === '==' && part.left.kind === 'reference' && part.left.reference.root === 'row' && part.right.kind === 'literal' && part.right.type === 'text') fixed.set(part.left.reference.path[0]!, part.right.value)
  }
  return fixed
}

/** The columns that have one and the same value in every row for which this holds, of whatever type. */
const onlyOneIn = (expr: Expr | null): string[] => (expr ? allOf(expr) : []).flatMap((part) => (part.kind === 'compare' && part.op === '==' && part.left.kind === 'reference' && part.left.reference.root === 'row' && part.right.kind === 'literal' ? [part.left.reference.path[0]!] : []))

/** The same tree with other names for its columns. */
export function withNames(expr: Expr, name: (own: string) => string): Expr {
  switch (expr.kind) {
    case 'reference': return expr.reference.root === 'row' ? { ...expr, reference: { root: 'row', path: [name(expr.reference.path[0]!)] } } : expr
    case 'not':
    case 'minus': return { ...expr, of: withNames(expr.of, name) }
    case 'compare':
    case 'math':
    case 'logic': return { ...expr, left: withNames(expr.left, name), right: withNames(expr.right, name) }
    case 'call': return { ...expr, args: expr.args.map((arg) => withNames(arg, name)) }
    default: return expr
  }
}

/** Every function of a formula goes through these rows alone, beside its own condition. */
function withCondition(formula: Expr, condition: Expr | null, onFunction: () => void): Expr {
  switch (formula.kind) {
    case 'minus': return { ...formula, of: withCondition(formula.of, condition, onFunction) }
    case 'math': return { ...formula, left: withCondition(formula.left, condition, onFunction), right: withCondition(formula.right, condition, onFunction) }
    case 'call': {
      onFunction()
      const values = formula.name === 'count' ? [] : formula.args.slice(0, 1)
      const own = formula.args[values.length]
      const when = both([...(condition ? [condition] : []), ...(own ? [own] : [])])
      return { ...formula, args: [...values, ...(when ? [when] : [])] }
    }
    default: return formula
  }
}
