/**
 * A query about numbers that are made of several sources (#2462): `SELECT c.region, claims_per_1000_orders FROM customer c WHERE during('this year') GROUP BY c.region`. Each of them
 * brings its own rows, its own conditions and its own day, and the map knows how they belong to the customer. So the tables of the query only name what the numbers are split by, and
 * which of their rows count: nothing here joins anything.
 *
 * Whatever would count a row twice, or leave a source out without a word, is refused with the reason.
 */
import { startOf } from '../cut/index.ts'
import type { Expr, Spot } from '../expr/tree.ts'
import { type AcrossNumber, type AskedNumber, taxOf, checkAcross, type ChosenRows, columnsIn, daysOfPart, isCycle, linesBack, MOST_LINES_BACK, type WantedOf, type DaySpan, type DaySplit, type FieldAt, isNever, isWay, type LevelOf, mapColumns, mapOfOne, placeId, Reach, rightsOf, type Step, whyIn, whyNotSplit } from '../meanings/index.ts'
import { type Askable, type AskableNumber, type AskableTable, objectsOfNumber, objectsOnWay, type OverThings, queryName } from './askable.ts'
import type { Checked, CheckedChoice, CheckedColumn, CheckedKey, CheckedQuestion, CheckedTable, HowMade, QuestionOptions } from './check.ts'
import { TODAY, unitIn } from './days.ts'
import { withTrees } from './inside.ts'
import { dayPartOf, digitsOf, FUNCTIONS, inUnits, isZero, MEASURES, onlySomeRows, type Outside, OWN_DAY, partOfOwnDay, partsOfAnd, plainNumber, textsIn, workedOut } from './outside.ts'
import { namesMoney } from '../names/index.ts'
import type { PackageNumber } from '../schema/numbers.ts'
import { CENTS, centsOfNumber, isKeptInCents, unitOr } from './cents.ts'
import { type Choice, choiceIn, Choices } from './choice.ts'
import type { AskedExpr, AskedJoin, AskedQuery } from './parse.ts'
import { QueryError, type QueryCode, type QueryProblem } from './problem.ts'
import { both, compare, countOf, day, not, onlyOneIn, Rows, typeOf, wordsUsed } from './rows.ts'
import { found, listOf, outOfEach, Scope, type UsedColumn, type UsedTable, wordOf } from './scope.ts'
import { idOfThing, objectsOf, openNote, placeOf, renamed } from './things.ts'
import { type ByLines, byLines } from './by-lines.ts'
import { type ByItsLines, handedOver } from './own-words.ts'
import { oneOfEach } from './ways.ts'
import { saysTax } from './tax.ts'
import { within } from './walk.ts'
import { saysUnit } from './units.ts'
import { wordsFor, wordsOf } from './words.ts'

/** So many sums are asked for one question. Each of them is a question to a source, and some are two. */
const MOST_SUMS = 24
const MOST_PROBLEMS = 5
const AT = { from: 0, to: 0 } as const

/** `ofField`: no number of the map, but the largest or the smallest value of a field, which stands beside one. */
type Mentioned = Pick<AskableNumber, 'id' | 'name' | 'title' | 'unit'> & { table: string | null; ofField?: true }
interface Entry {
  key: string
  number: AcrossNumber
  /** Its own FILTER. */
  spans: readonly DaySpan[] | null
  only: Expr | null
  chosen: readonly Chosen[]
}
/** `asked`: as it stands in the query. */
type Chosen = Pick<ChosenRows, 'at' | 'choice'> & { asked: CheckedChoice; title: string; objects: ReadonlySet<string>; spot: Spot }
interface Conditions { spans: DaySpan[] | null; only: Expr | null; chosen: Chosen[] }
/** For each sum the way to each object. Two parts of a question that need another one to the same object cannot both have it. */
interface Ways extends Leads { ways: ReadonlyMap<string, Map<string, readonly Step[]>> }
/** What leads where, for the rows that the question takes: of names in several languages only one for each thing, when it takes one language. */
type Leads = Pick<OverThings, 'map' | 'reach'>
type Key = { key: CheckedKey; of: 'own day' | (FieldAt & { title: string; by?: DaySplit; level?: LevelOf }); spot: Spot }

/** Without the places in the text. The days of a span and the two ends of a step are called `from` and `to` as well, and they count. */
const bare = (value: unknown): string => JSON.stringify(value, (key, inside: unknown) => ((key === 'from' || key === 'to') && typeof inside === 'number' ? undefined : inside))
const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)

/** Null: it asks for none of them, and is an ordinary query. */
export function checkNumbers(text: string, query: AskedQuery, askable: Askable, options: QuestionOptions): Checked | null {
  const { overThings } = askable
  if (!overThings || overThings.numbers.length === 0) return null
  const check = new Numbers(text, query, askable, overThings, options)
  return check.isAboutOne() ? check.run() : null
}

/**
 * Numbers of several tables beside each other, such as the turnover and the claims of each region. An ordinary query refuses them, because its tables are joined before anything is added up. Here each
 * of them brings its own rows. `plain` is what the ordinary check has said, and stays when this is about something else.
 */
export function checkBeside(text: string, query: AskedQuery, askable: Askable, options: QuestionOptions, plain: Checked): Checked {
  const { overThings } = askable
  if (plain.ok || !overThings) return plain
  const check = new Numbers(text, query, askable, overThings, options)
  const tables = check.tablesOfOthers()
  const beside = tables.size === 0 ? plain : check.run()
  // a number of a table that is not in the query is split by the tables that are, and EXISTS behind a number is for this check alone: the ordinary one knows neither, and its advice would lead away
  return beside.ok || tables.size > 1 || (!check.hasOneOf(tables) && !check.hasOwnSum()) || check.hasChoiceBehind() ? beside : plain
}

/** `count()`, and nothing else: how many orders there are. */
const isCountOfRows = ({ parts }: AcrossNumber): boolean => parts.length === 1 && parts[0]!.calls.length === 1 && parts[0]!.calls[0]!.name === 'count' && parts[0]!.calls[0]!.args.length === 0

class Numbers {
  private readonly text: string
  private query: AskedQuery
  private readonly options: QuestionOptions
  private readonly over: OverThings
  private readonly scope: Scope
  private readonly rows: Rows
  private readonly objects: ReadonlyMap<string, AskableTable>
  private readonly problems: QueryProblem[] = []
  private readonly notes = new Set<string>()
  /** Each number of the query, once. */
  private readonly numbers = new Map<string, AcrossNumber>()
  private readonly entries: Entry[] = []
  private readonly keys: Key[] = []
  private readonly keyColumns: Array<Omit<CheckedColumn, 'isOwnTitle'>> = []
  private readonly links = new Set<string>()
  private readonly asked = new Set<string>()
  private readonly choices: Choices
  /** Each EXISTS once, also when it stands behind two numbers, or is looked at again for ORDER BY. */
  private readonly chosen = new Map<string, Chosen>()
  /** The largest and smallest values of fields that stand beside the numbers, each under its name in `numbers`. */
  private readonly ofFields = new Set<string>()
  /** What the last refusal of a split has with it. */
  private handed: ByItsLines | null = null
  /** Of the groups above one (`inside.ts`): how many levels they lie above it. */
  private readonly above = new Map<UsedTable, number>()
  /** Names behind AS that are looked up right now. */
  private readonly lookedUp = new Set<AskedExpr>()

  constructor(text: string, query: AskedQuery, askable: Askable, over: OverThings, options: QuestionOptions) {
    this.text = text
    this.query = query
    this.options = options
    this.over = over
    this.scope = new Scope(askable)
    this.scope.isCounted = options.isCounted === true
    this.scope.mayWorkOn = options.overLines !== undefined
    this.objects = objectsOf(askable.tables)
    this.rows = new Rows(this.scope, () => this.today(), () => this.fail('not_allowed', 'during without a column is about the own day of each number. It stands alone in WHERE or in FILTER, or with AND beside other conditions. For a number at two times give each of them its own FILTER: turnover FILTER (WHERE during(\'2026-12\')) AS now, turnover FILTER (WHERE during(\'2025-12\')) AS before.', query.where ?? query.items[0]!))
    this.choices = new Choices(this.scope, () => this.today())
  }

  private today(): string {
    const { today } = this.options
    return typeof today === 'string' ? today : today(this.scope.used[0]?.table.zone ?? null)
  }
  private fail(code: QueryCode, message: string, { from, to }: Spot): never {
    throw new QueryError(code, message, from, to)
  }
  private attempt<T>(work: () => T): T | null {
    try {
      return work()
    } catch (error) {
      if (!(error instanceof QueryError)) throw error
      // `SELECT machine.class, turnover FROM customer`: the machines are missing, and no JOIN brings them to the customers
      const alone = error.code === 'unknown_table' ? this.aloneIn() : ''
      const message = alone === '' ? error.message : `${error.message.replace(/ Bring .+ in with JOIN\.$/, '')}${alone}`
      if (this.problems.length < MOST_PROBLEMS && !this.problems.some((one) => one.message === message)) {
        const problem = { ...error.problem, message }
        this.problems.push(problem)
        if (this.handed !== null && message.endsWith(this.handed.tail)) handedOver.set(problem, this.handed)
      }
      return null
    }
  }

  // which numbers it asks for

  /** Whether one of the numbers that are made of several sources stands where sums stand. */
  isAboutOne(): boolean { return this.standing((name) => this.scope.acrossNamed(name)).length > 0 }
  /** The tables of the other numbers that stand there. */
  tablesOfOthers(): Set<string> { return new Set(this.standing((name) => this.scope.numberNamed(name)).flatMap(({ table }) => table ?? [])) }

  /** Whether the query itself names one of these tables. */
  hasOneOf(tables: ReadonlySet<string>): boolean {
    const { from, joins } = this.query
    return [...(from ? [from] : []), ...joins].some(({ name }) => found(name, this.scope.askable.tables, [(one) => [one.name, one.id], (one) => [one.title, ...one.also]]).some(({ id }) => tables.has(id)))
  }
  /** `sum(pieces)`, which goes through the rows of a table. */
  hasOwnSum(): boolean { return this.query.items.some(({ expr }) => insideAll(expr).some((one) => one.kind === 'call' && Object.hasOwn(FUNCTIONS, one.name))) }
  /** `parcels FILTER (WHERE EXISTS (…))`, and no count of its own that takes one. */
  hasChoiceBehind(): boolean {
    const only = (expr: AskedExpr): AskedExpr[] => (expr.kind === 'call' && expr.only !== null ? [expr] : insideOf(expr).flatMap(only))
    const behind = this.query.items.flatMap(({ expr }) => only(expr)).filter((expr) => expr.kind === 'call' && partsOfAnd(expr.only!).some((part) => choiceIn(part) !== null))
    return behind.length > 0 && behind.every((expr) => calledIn(expr) !== null && !Object.hasOwn(FUNCTIONS, calledIn(expr)!))
  }

  private standing(named: (name: string) => Mentioned | null): Mentioned[] {
    const { items, having, orderBy, from, joins } = this.query
    const tables = new Map([...(from ? [from] : []), ...joins].flatMap(({ name, as }): Array<[string, AskableTable]> => {
      const hits = found(name, this.scope.askable.tables, [(one) => [one.name, one.id], (one) => [one.title, ...one.also]])
      return hits.length === 1 ? [[wordOf(as ?? name), hits[0]!]] : []
    }))
    const hasColumn = (table: AskableTable, name: string): boolean => Object.keys(table.fields).some((one) => wordOf(one) === wordOf(name))
    const oneOf = (expr: AskedExpr): Mentioned | null => {
      const called = calledIn(expr)
      if (called !== null) return named(called)
      if (expr.kind !== 'name') return null
      const number = named(expr.name)
      if (number === null) return null
      // a column that is called like the title of a number is that column. One with the very name of it is a question back
      if (expr.table === null) return wordOf(number.name) === wordOf(expr.name) || ![...tables.values()].some((table) => hasColumn(table, expr.name)) ? number : null
      const table = tables.get(wordOf(expr.table))
      return table !== undefined && table.id === number.table && !hasColumn(table, expr.name) ? number : null
    }
    const allIn = (expr: AskedExpr): Mentioned[] => { const one = oneOf(expr); return one ? [one] : insideOf(expr).flatMap(allIn) }
    // `sum(net) AS turnover … ORDER BY turnover` is about that column of the answer, also where the company has a number of this name
    const isOfAnswer = (expr: AskedExpr): boolean => expr.kind === 'name' && expr.table === null && items.some((item) => item.as !== null && wordOf(item.as) === wordOf(expr.name))
    const besideAnswer = (expr: AskedExpr): Mentioned[] => (isOfAnswer(expr) ? [] : oneOf(expr) ? [oneOf(expr)!] : insideOf(expr).flatMap(besideAnswer))
    return [...items.flatMap(({ expr }) => allIn(expr)), ...[...(having ? [having] : []), ...orderBy.map(({ expr }) => expr)].flatMap(besideAnswer)]
  }

  /** A number of the map, also one of a single table: beside the others it is worked out like them. */
  private numberOf(expr: AskedExpr): Mentioned | null {
    const named = (name: string): Mentioned | null => this.scope.acrossNamed(name) ?? this.scope.numberNamed(name)
    const called = calledIn(expr)
    if (called !== null) return named(called)
    if (expr.kind === 'call') return this.ofField(expr)
    if (expr.kind !== 'name') return null
    const number = named(expr.name)
    if (number === null) return null
    if (expr.table !== null && this.scope.usedNamed(expr.table, expr).table.id !== number.table) return null
    const isColumn = this.scope.named.some(({ table }) => Object.keys(table.fields).some((name) => wordOf(name) === wordOf(expr.name)))
    if (!isColumn) return number
    if (wordOf(number.name) !== wordOf(expr.name) || expr.table !== null) return null
    return this.fail('two_meanings', `"${expr.name}" is a column and a number of the company. Write ${number.name}() for the number, or the table in front of the column.`, expr)
  }
  private mentioned(expr: AskedExpr): Array<{ one: Mentioned; spot: Spot }> {
    const one = this.numberOf(expr)
    return one ? [{ one, spot: expr }] : insideOf(expr).flatMap((inside) => this.mentioned(inside))
  }
  /**
   * "Who owes more than their limit?": `HAVING overdue > max(credit_limit)`. The largest and the smallest value of a field are numbers like the others, only that nobody has written them down: each is
   * found in its own source, and comes to the lines on the same ways. No sum and no count: with another table in the query nobody could say how often a row counts in them.
   */
  private ofField(expr: Extract<AskedExpr, { kind: 'call' }>): Mentioned | null {
    const [of, ...more] = expr.args
    if ((expr.name !== 'max' && expr.name !== 'min') || of?.kind !== 'name' || more.length > 0 || this.numberOf(of) !== null) return null
    const column = this.scope.column(of.table, of.name, of)
    const { table } = column.used
    if (typeOf(column.field, column.used, this.scope)?.is !== 'number') return null
    if (!rightsOf(column.field).some((right) => right !== 'join')) this.scope.may(column, 'show', of)
    if (column.field.type === 'integer' || column.field.type === 'string') { const { unit_field: holder } = column.field; if (holder !== undefined) return this.fail('wrong_unit', `"${column.name}" is counted in the unit that "${holder}" names in each row, and the largest number among them need not be the most. Ask for ${expr.name}(${of.name}) in a query of its own, for one unit.`, expr) }
    if (column.field.currency_field !== undefined) return this.fail('wrong_currency', `"${column.name}" holds amounts in several currencies, and the largest number among them need not be the largest amount. Ask for ${expr.name}(${of.name}) in a query of its own, for one currency.`, expr)
    const id = `${expr.name}(${table.name}.${column.name})`
    if (!this.numbers.has(id)) {
      // in the rows of the one source that has the field: also those that no other source knows, as in the numbers beside it
      const { object, field } = this.fieldAt(column)
      const made = { title: id, object, formula: `${expr.name}(${field})` }
      const { number, problems } = checkAcross(id, { ...this.over.map, numbers: { ...this.over.map.numbers, [id]: made as unknown as PackageNumber } }, this.over.reach)
      if (number === null) return this.fail('not_allowed', problems[0]?.message ?? `"${id}" cannot stand beside a number of the company.`, expr)
      if (objectsOfNumber(number).some((object) => this.isClosed(object))) return this.fail('no_rows', `The person who asks may see no row of "${table.title}". Say so, and do not look for another way.`, expr)
      this.numbers.set(id, number)
      this.ofFields.add(id)
    }
    return { id, name: id, title: id, unit: null, table: table.id, ofField: true }
  }
  /** What it is made of, or why whoever asks gets none. */
  private made({ id, title }: Mentioned, spot: Spot): AcrossNumber {
    const before = this.numbers.get(id)
    if (before) return before
    const known = this.over.numbers.find((one) => one.id === id)
    const number = known ? known.number : checkAcross(id, this.over.map, this.over.reach).number
    if (number === null && !known) return this.fail('not_allowed', `"${title}" cannot stand beside numbers of other tables. Ask for it in a query of its own.`, spot)
    if (number !== null && !known && objectsOfNumber(number).some((object) => this.isClosed(object))) return this.fail('no_rows', `The person who asks may see no row of "${title}". Say so, and do not look for another way.`, spot)
    if (number === null || objectsOfNumber(number).some((object) => this.isClosed(object))) return this.fail('no_rows', `"${title}" is made of several sources, and the person who asks may not ask all of them. So there is no number for them: a part of it would look like the whole. Say so, and do not look for another way.`, spot)
    if (number.parts.some(({ calls }) => calls.some((call) => call.name === 'percentile'))) return this.fail('not_allowed', `"${title}" says which value lies at a place among all rows of its table, such as the one in the middle, and does not stand beside numbers of other tables. Ask for it in a query of its own.`, spot)
    this.numbers.set(id, number)
    return number
  }
  private isClosed(object: string): boolean { return (this.objects.get(object) ?? { seen: null }).seen === null }

  run(): Checked {
    const query = this.attempt(() => withTrees(this.query, this.scope.askable))
    if (query === null) return { ok: false, problems: this.problems }
    this.query = query
    const { items, groupBy, having: asksHaving, orderBy, isDistinct } = query
    const extra = this.attempt(() => this.tables())
    if (extra === null) return { ok: false, problems: this.problems }
    for (const expr of [...items.map((one) => one.expr), ...(asksHaving ? [asksHaving] : []), ...orderBy.map((one) => one.expr)]) this.attempt(() => { for (const { one, spot } of this.mentioned(expr)) this.made(one, spot) })
    if (isDistinct) this.attempt(() => this.fail('not_allowed', 'SELECT DISTINCT and the numbers of the company do not go together. Use GROUP BY.', items[0]!))
    if (this.problems.length > 0) return { ok: false, problems: this.problems }

    this.rows.fixed = textsIn(this.scope, query.where)
    const where = this.attempt(() => this.conditions([...extra, ...(query.where === null ? [] : partsOfAnd(query.where))]))
    this.attempt(() => { for (const one of groupBy) { const expr = this.itemOf(one) ?? one; if (this.isNumber(expr)) this.fail('not_allowed', 'A number is no group. GROUP BY names what each line of the answer stands for.', one); this.key(expr) } })
    const columns = items.map((item) => this.attempt(() => this.column(item, groupBy.length === 0)))
    for (const [at, column] of this.keyColumns.entries()) if (!columns.some((one) => one !== null && 'key' in one.from && one.from.key === at)) columns.push({ ...column, isOwnTitle: false })
    const having = asksHaving === null ? null : this.attempt(() => this.having(asksHaving))
    const order = orderBy.map((one) => this.attempt(() => ({ by: this.orderBy(one.expr, columns), isDescending: one.isDescending })))
    const across = where === null || this.problems.length > 0 ? null : this.attempt(() => this.across(where))
    this.attempt(() => this.scope.allInFull())
    // with a number that was refused nobody knows which tables are there for it
    if (this.problems.length === 0) this.attempt(() => this.tablesThatSayNothing(where?.only ?? null))
    if (this.problems.length > 0 || !across || !where) return { ok: false, problems: this.problems }

    const keys = this.keys.map(({ key }) => key)
    const sorted = order.filter((one) => one !== null)
    // the same question gives the same order each time
    if (sorted.length === 0) sorted.push(...keys.map((_, key) => ({ by: { key }, isDescending: false })))
    const partly = this.onlySomeRows()
    const question: CheckedQuestion = {
      tables: this.named(), where: both([...(where.only ? [where.only] : []), ...(where.spans ? [inSpans(where.spans)] : [])]), keys, isGrouped: true, columns: columns.filter((one) => one !== null), having, order: sorted, ...(this.chosen.size > 0 && { chosen: [...this.chosen.values()].map(({ asked }) => asked) }),
      limit: Math.min(query.limit ?? this.options.limit, this.options.limit), today: this.today(),
      used: { numbers: [...this.numbers.keys()].filter((id) => !this.ofFields.has(id)), links: [...new Set([...this.links, ...this.choices.links()])], periods: [...this.rows.periods, ...this.choices.periods], partly, ...wordsUsed([this.rows, this.choices], this.numbers.values()) }, notes: [...this.notes, ...this.scope.unsaid], across,
    }
    return { ok: true, question }
  }

  private onlySomeRows(): string[] {
    return [...this.asked].filter((object) => { const note = onlySomeRows(this.objects.get(object)!); if (note !== null) this.notes.add(note); return note !== null })
  }

  // the tables

  /** What stands behind ON beside the two columns that are equal. */
  private tables(): AskedExpr[] {
    const { from, joins, items } = this.query
    if (from === null) {
      if (joins.length > 0) this.fail('unexpected', 'FROM is missing: it names the table.', joins[0]!)
      const number = items.flatMap(({ expr }) => insideAll(expr)).map((expr) => { const called = calledIn(expr) ?? (expr.kind === 'name' ? expr.name : null); return called === null ? null : this.scope.acrossNamed(called) }).find((one) => one !== null)
      const table = this.scope.askable.tables.find(({ id, seen }) => id === number?.table && seen !== null)
      if (table) this.scope.add({ name: table.name, as: null, from: items[0]!.from, to: items[0]!.to })
      return []
    }
    this.scope.add(from)
    return joins.flatMap((join) => this.joined(join))
  }
  private joined(join: AskedJoin): AskedExpr[] {
    const table = this.scope.add(join, join.isLeft)
    const pairs: Array<readonly [UsedColumn, UsedColumn]> = []
    const others: AskedExpr[] = []
    for (const part of join.on === null ? [] : partsOfAnd(join.on)) {
      if (part.kind === 'compare' && part.op === '=' && part.left.kind === 'name' && part.right.kind === 'name') pairs.push([part.left, part.right].map((side) => this.scope.column(side.table, side.name, side)) as [UsedColumn, UsedColumn])
      else others.push(part)
    }
    const by = this.linked(() => this.scope.link(table, join.on === null ? null : pairs, join))
    this.scope.joins.set(table, by)
    if (join.isAbove) this.above.set(table, (this.above.get(by.other) ?? 0) + 1)
    if (join.isLeft && others.length > 0) this.fail('not_allowed', 'Behind ON of a LEFT JOIN a condition would take nothing out. Write it in WHERE.', others[0]!)
    return others
  }
  /**
   * `FROM customer JOIN machine ON 1 = 1`, or `FROM customer` alone, for the turnover by class of machine: nobody asks anything of the customers, to whom the number belongs. Whoever only hears that no
   * link is there, or that the machines are missing, looks for a link, and gives up. Empty: it is not sure that everything is asked of one table.
   */
  private aloneIn(): string {
    const { from, joins, items, where, groupBy, having, orderBy } = this.query
    const all = [...items.map(({ expr }) => expr), ...(where ? [where] : []), ...groupBy, ...(having ? [having] : []), ...orderBy.map(({ expr }) => expr)].flatMap(within)
    const isNumber = ({ table, name }: Extract<AskedExpr, { kind: 'name' }>): boolean => {
      const number = this.scope.acrossNamed(name) ?? this.scope.numberNamed(name)
      return number !== null && (table === null || this.scope.used.some((one) => wordOf(one.called) === wordOf(table) && one.table.id === number.table))
    }
    const columns = all.flatMap((expr) => (expr.kind === 'name' && !isNumber(expr) && this.itemOf(expr) === null ? [expr.table] : []))
    const [only, ...others] = new Set(columns.map((table) => (table === null ? null : wordOf(table))))
    // a column without its table can be one of any of them, and so can what stands inside of EXISTS
    if (only === undefined || others.length > 0 || all.some(({ kind }) => kind === 'rows')) return ''
    const named = [...(from ? [from] : []), ...joins]
    const there = named.find(({ name, as }) => wordOf(as ?? name) === only) ?? this.scope.askable.tables.find(({ name }) => wordOf(name) === only)
    const idle = named.filter((one) => one !== there).map(({ as, name }) => as ?? name)
    if (there === undefined) return ''
    const write = `number of the company brings its own tables along: write FROM ${there.name}${'as' in there && there.as !== null ? ` ${there.as}` : ''}`
    return idle.length === 0 ? ` A ${write}.` : ` Nothing is asked of ${listOf(idle)} here, and a ${write} without ${idle.length === 1 ? 'it' : 'them'}.`
  }
  private linked<T>(link: () => T): T {
    try {
      return link()
    } catch (error) {
      if (!(error instanceof QueryError) || error.code !== 'unknown_link') throw error
      throw new QueryError(error.code, `${error.message}${this.aloneIn()}`, error.from, error.to)
    }
  }
  /** As they stand in the query, for whoever reads how it was asked. */
  private named(): CheckedTable[] {
    return this.scope.used.map((used) => {
      const by = this.scope.joins.get(used)
      return { as: used.as, id: used.table.id, isOptional: used.isOptional, ...(this.above.has(used) && { isAbove: true as const }), on: by ? { pairs: by.pairs.map(([mine, theirs]) => [`${used.as}.${mine}`, `${by.other.as}.${theirs}`] as const), only: null, ...(by.keys && { keys: by.keys }) } : null }
    })
  }
  /** A table that no number leads to would say nothing, and whoever wrote the query believes that it does. */
  private tablesThatSayNothing(where: Expr | null): void {
    if (this.scope.used.length < 2) return
    for (const used of this.scope.used) {
      if (this.above.has(used)) continue
      const inside = objectsIn(used.table)
      const all = this.entries.flatMap(({ number, only }) => { const leads = this.leadsFor(both([where, only].filter((one) => one !== null))); return number.parts.map((part) => ({ ...part, ...leads })) })
      if (all.some(({ object }) => inside.includes(object)) || this.scope.askable.overThings!.numbers.some(({ id, table }) => this.numbers.has(id) && table === used.table.id)) continue
      const over = used.table.thing ? used.table.id : undefined
      for (const part of all) {
        const why = whyIn(part.map, part.reach, part.object, inside[0]!, over)
        const spot = [this.query.from!, ...this.query.joins][this.scope.used.indexOf(used)]!
        if (why !== null) this.fail('unknown_link', `"${used.table.title}" takes no part in "${this.titleOf(part.number)}". ${why} Take ${used.called} out of the query.`, spot)
      }
    }
  }

  // fields and conditions

  private titleOf(number: string): string { return own(this.over.map.numbers, number)?.title ?? number }
  /** Where the value of a column stands. */
  private fieldAt({ used, name, field }: UsedColumn): FieldAt & { title: string } {
    const title = field.title ?? name
    const note = openNote(used.table, name)
    if (note !== null) this.notes.add(note)
    return { ...placeOf(used.table, name), ...(used.table.thing && { over: used.table.id }), title }
  }
  private columnAt(path: string): UsedColumn {
    const at = path.indexOf('.')
    const used = this.scope.used.find((one) => one.as === path.slice(0, at))!
    const name = path.slice(at + 1)
    return { used, name, field: used.table.fields[name]!, path }
  }

  /** Whether the numbers count by this day. When only some of them do, its months would be those of an order for the one and nothing for the other. */
  private isOwnDay({ object, field, title }: FieldAt & { title: string }, example: string, spot: Spot, numbers: readonly AcrossNumber[]): boolean {
    const parts = numbers.flatMap((number) => number.parts)
    const other = parts.find((part) => part.day === null || part.day.object !== object || part.day.field !== field)
    if (!other) return true
    const mine = parts.find((part) => part.day?.object === object && part.day.field === field)
    if (mine) this.fail('two_meanings', `"${title}" is the day of "${this.titleOf(mine.number)}", and ${other.day === null ? `nobody has said on which day a row of "${this.titleOf(other.number)}" counts` : `"${this.titleOf(other.number)}" has another one`}. Write ${example} without a column: then each number counts by its own day.`, spot)
    return false
  }
  private needsDays(spot: Spot, numbers: readonly AcrossNumber[]): void {
    for (const number of numbers) {
      if (this.ofFields.has(number.id)) this.fail('not_allowed', `"${number.id}" has no day, so there are no months of it, and no time chooses its rows. Write the time behind the numbers that have one, as in orders FILTER (WHERE during('2026')), and leave it out of a list of months.`, spot)
      else if (number.noDays !== null) this.fail('not_allowed', `${number.noDays} ${this.withoutDays(number)}`, spot)
    }
  }
  /** What can be asked in place of the months of a number without a day: its rows by a day of their table that the query names, also beside other numbers. */
  private withoutDays({ id, parts }: AcrossNumber): string {
    const [first] = parts
    const tables = parts.length === 1 && first!.day === null ? this.scope.askable.tables.filter((one) => objectsIn(one).includes(first!.object)) : []
    const table = tables.find(({ thing }) => thing === undefined) ?? tables[0]
    const days = Object.entries(table?.fields ?? {}).flatMap(([name, field]) => (!isNever(field) && field.type === 'string' && (field.format === 'date' || field.format === 'date-time') ? [`${table!.name}.${name}`] : []))
    if (!table || days.length === 0) return 'Here, leave this number out and count over the tables: count(*), with EXISTS and NOT EXISTS over the days of another table.'
    const name = id.replaceAll('-', '_')
    return `Here, name the day that is meant: ${name} FILTER (WHERE during(${days[0]}, 'last month')), with ${table.name} in FROM or JOIN.${days.length > 1 ? ` Its days are ${listOf(days)}.` : ''} Without a time it counts all rows: ${name}.`
  }

  /** The program knows which days count for a number that looks back, and a condition over them would take some of them out. */
  private looksBackItself({ object, field, title }: FieldAt & { title: string }, spot: Spot, numbers: readonly AcrossNumber[]): void {
    const part = numbers.flatMap(({ parts }) => parts).find(({ looksBack, day }) => looksBack !== undefined && day?.object === object && day.field === field)
    if (part) this.fail('not_allowed', `"${this.titleOf(part.number)}" counts over the ${part.looksBack!} up to the day that is asked for. So name only that day, such as during('2026-12-31') for the last one of 2026, and take the condition about "${title}" out.`, spot)
  }

  /** `during('last month')` is about the own day of each number, and everything else about columns. Behind FILTER it is about one number, and the others of the query need no day for it. */
  private conditions(asked: readonly AskedExpr[], numbers: readonly AcrossNumber[] = [...this.numbers.values()]): Conditions {
    let spans: DaySpan[] | null = null
    const others: Expr[] = []
    const chosen: Chosen[] = []
    for (const part of asked) {
      const choice = choiceIn(part)
      if (choice) { chosen.push(this.chosenBy(choice)); continue }
      if (part.kind === 'call' && part.name === 'during') {
        const isNamed = part.args[0] !== undefined && part.args[0].kind !== 'text'
        if (!isNamed || this.isOwnDay(this.fieldAt(this.rows.dayOfDuring(part.args)), 'during(\'last month\')', part, numbers)) {
          this.needsDays(part, numbers)
          const days = part.args.slice(isNamed ? 1 : 0)
          if (days.length === 0) this.fail('wrong_arguments', 'Say which days: during(\'last month\').', part)
          spans = this.inBoth(spans, days.map((one) => { const { from, to } = this.rows.daysOf(one, OWN_DAY); return { from, to } }), part)
          continue
        }
      }
      const expr = this.rows.condition(part)
      for (const path of columnsIn(expr)) { const column = this.columnAt(path); if (typeOf(column.field, column.used, this.scope)?.is !== 'day') continue; this.looksBackItself(this.fieldAt(column), part, numbers); this.isOwnDay(this.fieldAt(column), 'during(\'last month\')', part, numbers) }
      others.push(expr)
    }
    return { spans, only: both(others), chosen }
  }
  /** `EXISTS (…)`: the row outside is that of an object to which each sum has its way, and the tables inside bring their own. */
  private chosenBy(part: Choice): Chosen {
    const before = this.chosen.get(bare(part))
    if (before) return before
    const asked = this.choices.chosen(part)
    const [first, ...others] = asked.tables as [CheckedTable, ...CheckedTable[]]
    const { pairs, only, keys, ...partner } = first.on!
    const { used, name } = this.columnAt(pairs[0]![1])
    const { object } = placeOf(used.table, name)
    const fieldOf = (own: string): string => placeOf(used.table, own).field
    const inner = new Map(this.choices.used().map((one) => [one.as, one.table]))
    const ofOutside = (path: string): string => { const at = path.indexOf('.'); return inner.has(path.slice(0, at)) ? path : fieldOf(path.slice(at + 1)) }
    const named = [...pairs.map(([own]) => own), ...asked.tables.flatMap(({ on }) => (on ? [...on.pairs.flat(), ...(on.only ? columnsIn(on.only) : [])] : [])), ...(asked.where ? columnsIn(asked.where) : [])]
    const made: Chosen = {
      asked, spot: part, title: used.table.title, at: { object, ...(used.table.thing && { over: used.table.id }) },
      objects: new Set([...asked.tables.map(({ as }) => inner.get(as)!).map((table) => table.thing?.parts[0]!.table.id ?? table.id), ...named.flatMap((path) => { const at = path.indexOf('.'); const table = inner.get(path.slice(0, at)); return table ? [placeOf(table, path.slice(at + 1)).object] : [] })]),
      choice: {
        ...asked, tables: [{
          ...first, on: {
            ...partner, only: only && mapColumns(only, ([path]) => [ofOutside(path!)]), pairs: pairs.map(([own, other]) => [own, ofOutside(other)] as const),
            ...(keys && { keys: { own: keys.own, other: { fields: keys.other.fields.map(fieldOf), rule: renamed(keys.other.rule, keys.other.fields, keys.other.fields.map(fieldOf)) } } }),
          },
        }, ...others].map((table) => (inner.get(table.as)!.thing ? { ...table, id: idOfThing(table.id) } : table)),
      },
    }
    this.chosen.set(bare(part), made)
    return made
  }

  /** Days that lie in one of the first spans and in one of the second ones. */
  private inBoth(one: readonly DaySpan[] | null, other: readonly DaySpan[], spot: Spot): DaySpan[] {
    if (one === null) return [...other]
    const spans = one.flatMap((a) => other.flatMap((b) => { const [from, to] = [a.from > b.from ? a.from : b.from, a.to < b.to ? a.to : b.to]; return from <= to ? [{ from, to }] : [] }))
    return spans.length > 0 ? spans : this.fail('never_equal', 'No day lies in all of these times. To compare two of them write both into one: during(\'this year\', \'last year\').', spot)
  }

  // what each line stands for

  /** What a number (`GROUP BY 1`) or a name behind AS means. */
  private itemOf(expr: AskedExpr): AskedExpr | null {
    const { items } = this.query
    if (expr.kind === 'number') {
      const item = /^\d{1,3}$/.test(expr.value) ? items[Number(expr.value) - 1] : undefined
      return item ? item.expr : this.fail('unexpected', `There is no column ${expr.value}. The query has ${items.length}.`, expr)
    }
    if (expr.kind !== 'name' || expr.table !== null) return null
    const named = items.find((item) => item.as !== null && wordOf(item.as) === wordOf(expr.name))
    return !named || (named.expr.kind === 'name' && wordOf(named.expr.name) === wordOf(expr.name)) ? null : named.expr
  }
  /** Something that is worked out over many rows. */
  private isNumber(expr: AskedExpr): boolean {
    return this.numberOf(expr) !== null || (expr.kind === 'call' && (Object.hasOwn(FUNCTIONS, expr.name) || MEASURES.has(expr.name))) || (expr.kind !== 'case' && insideOf(expr).some((one) => this.isNumber(one)))
  }

  private key(expr: AskedExpr): number {
    const { column, ...made } = this.keyOf(expr)
    const at = this.keys.findIndex((one) => bare(one.key) === bare(made.key))
    if (at >= 0) return at
    const other = made.of === 'own day' ? this.keys.find(({ of }) => of === 'own day') : undefined
    if (other) this.fail('not_allowed', 'One line stands for one span of time here. A month names its year already: GROUP BY date_trunc(\'month\').', expr)
    this.keyColumns.push({ ...column, how: null, digits: null, number: null, from: { key: this.keys.length } })
    return this.keys.push({ ...made, spot: expr }) - 1
  }
  private keyOf(expr: AskedExpr): Omit<Key, 'spot'> & { column: Pick<CheckedColumn, 'title' | 'kind' | 'unit' | 'isPersonal' | 'words'> } {
    const ofOwnDay = (part: DaySplit): ReturnType<Numbers['keyOf']> => {
      this.needsDays(expr, [...this.numbers.values()])
      const name = part.split('_')[0]!
      return { key: { kind: 'part', part, field: OWN_DAY }, of: 'own day', column: { title: `${name[0]!.toUpperCase()}${name.slice(1)}`, kind: part, unit: null, isPersonal: false } }
    }
    const unit = expr.kind === 'call' && ['date_trunc', 'datetrunc', 'trunc'].includes(expr.name) && expr.args.length === 1 ? unitIn(expr.args[0]) : null
    const own = unit ?? partOfOwnDay(expr)
    if (own !== null) return ofOwnDay(own)
    const ofDay = (by: DaySplit, column: UsedColumn): ReturnType<Numbers['keyOf']> => {
      const at = this.fieldAt(column)
      if (this.isOwnDay(at, isCycle(by) ? `${by.split('_')[0]!}()` : `date_trunc('${by}')`, expr, [...this.numbers.values()])) return ofOwnDay(by)
      return { key: { kind: 'part', part: by, field: column.path }, of: { ...at, by }, column: { title: at.title, kind: by, unit: null, isPersonal: column.field.personal === true } }
    }
    const part = dayPartOf(this.rows, expr)
    if (part) return ofDay(part.part, this.scope.mayByTime(part.column, expr))
    if (expr.kind === 'level') {
      const { of, column } = this.keyOf(expr.of[0]!)
      if (of === 'own day' || (column.kind !== 'text' && column.kind !== 'whole')) return this.fail('wrong_type', 'A level is called by a text or a whole number of its row, such as its title.', expr)
      const paths = (all: ReadonlyArray<typeof expr.of[number]>): string[] => all.map((one) => this.scope.column(one.table, one.name, expr).path)
      return { key: { kind: 'level', level: expr.level, fields: paths(expr.of), keys: paths(expr.keys) }, of: { ...of, level: { level: expr.level, key: expr.keys[0]!.name } }, column }
    }
    if (expr.kind !== 'name') return this.fail('not_allowed', expr.kind === 'case' ? 'Groups of your own are not possible beside a number of several sources. Group by the column itself.' : 'A line stands for a column here, or for a part of a day such as date_trunc(\'month\').', expr)
    const column = this.scope.may(this.scope.column(expr.table, expr.name, expr), 'group', expr)
    const type = typeOf(column.field, column.used, this.scope) ?? this.fail('not_allowed', `"${column.name}" holds several values in one row, and a line of an answer has one.`, expr)
    if (type.is === 'day') return ofDay('day', column)
    const at = this.fieldAt(column)
    return { key: { kind: 'field', field: column.path }, of: at, column: { title: at.title, kind: type.is === 'number' ? (type.isWhole ? 'whole' : 'number') : type.is, unit: type.is !== 'number' ? null : type.money?.currency ?? type.measure?.unit ?? (isKeptInCents(column.name, column.field) ? CENTS : null), ...saysTax(type.is === 'number' ? type.tax : null), ...saysUnit(type.is === 'number' ? type.measure : null), isPersonal: column.field.personal === true, ...wordsFor(column.field) } }
  }

  private column({ expr, as, from, to }: AskedQuery['items'][number], isOpen: boolean): CheckedColumn {
    const title = as === null ? null : (startOf(as.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim(), 80) || null)
    const isOwnTitle = title !== null
    if (expr.kind === 'all') return this.fail('unexpected', 'Name the numbers and the columns that you need, and not all of them.', expr)
    if (this.isOutside(expr)) {
      const made = this.outside(expr)
      const words = this.text.slice(from, to).replace(/\s+/g, ' ').trim()
      return {
        title: title ?? made.title ?? (words.length > 60 ? `${startOf(words, 57)}...` : words), isOwnTitle, how: this.howMade(made.expr), kind: made.isWhole && made.digits === null ? 'whole' : 'number', unit: unitOr(made.unit, made.expr, this.centsAt), digits: made.digits, ...saysTax(made.tax), ...saysUnit(made.measure),
        isPersonal: false, number: made.number?.id ?? null, from: { formula: made.expr },
      }
    }
    const before = this.keys.length
    const at = this.key(expr)
    if (!isOpen && at >= before) { this.keys.pop(); this.keyColumns.pop(); return this.fail('not_allowed', 'This column has another value in each row of a group. Put it into GROUP BY, or take it out.', expr) }
    const column = this.keyColumns[at]!
    return { ...column, title: title ?? column.title, isOwnTitle }
  }

  // formulas over numbers

  /** `['number', id, place]` */
  private readonly centsAt = ([, , place]: readonly string[]): number =>
    (place === undefined ? 0 : centsOfNumber(this.entries[Number(place)]!.number, (object, field) => { const one = this.over.map.objects[object]?.fields[field]; return one !== undefined && isKeptInCents(field, one) }))

  private outside(expr: AskedExpr): Outside {
    const one = this.numberOf(expr)
    if (one) return this.ofNumber(one, expr)
    switch (expr.kind) {
      case 'number': return plainNumber(expr)
      case 'minus': { const of = this.outside(expr.of); return { ...of, expr: { kind: 'minus', of: of.expr, from: expr.from, to: expr.to }, title: null, number: null } }
      case 'math': return workedOut(expr, this.outside(expr.left), this.outside(expr.right), this.scope)
      case 'name': {
        const item = this.itemOf(expr)
        if (item && this.isNumber(item)) {
          if (this.lookedUp.has(item)) this.fail('unexpected', `"${expr.name}" is made of itself here.`, expr)
          this.lookedUp.add(item)
          try { return this.outside(item) } finally { this.lookedUp.delete(item) }
        }
        const column = this.scope.column(expr.table, expr.name, expr)
        const isHeld = typeOf(column.field, column.used, this.scope)?.is === 'number'
        return this.fail('wrong_type', `"${expr.name}" has another value in each row. Beside a number of the company stands another one, or a number that you write${isHeld ? `, or the largest or smallest value of a field. Write max(${expr.name}): where a line stands for one of them, this is its own value` : ''}.`, expr)
      }
      case 'call': {
        const { name, args } = expr
        if (MEASURES.has(name)) return this.fail('unknown_function', `The company has no number of this name. It has ${listOf([...this.over.numbers, ...this.scope.askable.numbers].map((known) => known.name))}.`, expr)
        if (name === 'round' && (args.length === 1 || args.length === 2)) { const digits = digitsOf(args, expr); return { ...this.outside(args[0]!), digits } }
        // divided by zero it is empty already
        if (name === 'nullif' && args.length === 2 && isZero(args[1]!)) return this.outside(args[0]!)
        if (['coalesce', 'ifnull', 'nvl', 'zeroifnull'].includes(name)) return this.fail('not_allowed', 'What cannot be worked out stays empty, and is not 0. Take this function out.', expr)
        const [first] = this.numbers.keys()
        const each = this.scope.mayWorkOn && first !== undefined && ['max', 'min', 'avg', 'median'].includes(name) ? outOfEach(this.scope.askable, first, name) : ''
        return this.fail('not_allowed', `"${name}" goes through the rows of a table, and "${this.titleOf(first ?? '')}" has brought its own rows and is worked out already. Only numbers of the company stand in one query with it, round and + - * / between them, and max(…) or min(…) of a field that holds a number. ${name === 'count' ? countedBy(this.scope) : ''}${each === '' ? '' : `Out of each of them: ${each}, with the WHERE inside. `}Ask for another sum in a query of its own.`, expr)
      }
      default: return this.fail('wrong_type', 'A number of the company has to stand here.', expr)
    }
  }
  private ofNumber(one: Mentioned, expr: AskedExpr): Outside {
    const number = this.made(one, expr)
    const only: Conditions = expr.kind === 'call' && expr.only !== null ? this.conditions(partsOfAnd(expr.only), [number]) : { spans: null, only: null, chosen: [] }
    const key = bare([one.id, only.spans, only.only, only.chosen.map(({ choice }) => choice)])
    let at = this.entries.findIndex((entry) => entry.key === key)
    if (at < 0) at = this.entries.push({ key, number, ...only }) - 1
    return {
      expr: { kind: 'reference', reference: { root: 'row', path: ['number', one.id, String(at)] }, from: expr.from, to: expr.to },
      tax: taxOf({ tax: number.tax, isAmount: number.currency !== null }, [...new Set(number.parts.map(({ object }) => object))].join(' '), one.title),
      measure: number.measure && { ...number.measure, called: one.title },
      money: number.currency === null ? null : { currency: number.currency, holder: null }, isWhole: isWhole(number), isDay: false, unit: number.unit, title: one.ofField ? null : one.title, number: one.ofField ? null : { id: one.id }, digits: null,
    }
  }
  /** Turnover by region adds up to the turnover, also where credit notes are taken off or cents are divided by 100. A share, and everything else that is worked out of several sums, does not. */
  private howMade(expr: Expr): HowMade | null {
    const place = pathOf(expr)?.[2]
    if (place === undefined) return null
    const { number } = this.entries[Number(place)]!
    const ofRows = (how: HowMade | null): how is 'sum' | 'count' => how === 'sum' || how === 'count'
    const callOf = (formula: Expr | undefined): HowMade | null => {
      if (formula?.kind === 'minus') return ofRows(callOf(formula.of)) ? 'sum' : null
      if (formula?.kind === 'math') {
        const { op, left, right } = formula
        const [a, b] = [callOf(left), callOf(right)]
        if (op === '+' || op === '-') return !ofRows(a) || !ofRows(b) ? null : a === 'count' && b === 'count' && op === '+' ? 'count' : 'sum'
        return (ofRows(a) && right.kind === 'literal') || (op === '*' && left.kind === 'literal' && ofRows(b)) ? 'sum' : null
      }
      const path = pathOf(formula)
      if (path === null) return null
      const [first, second] = path
      return first === 'number' ? callOf(number.values.find(({ name }) => name === second)?.formula) : ((number.parts.find(({ name }) => name === first)?.calls[Number(second)]?.name as HowMade | undefined) ?? null)
    }
    return callOf(number.values.at(-1)?.formula)
  }

  private noComparison(expr: AskedExpr): never { return this.fail('wrong_type', `HAVING needs a comparison: HAVING turnover > 1000.${ofTime(expr)}`, expr) }
  private having(expr: AskedExpr): Expr {
    const { from, to } = expr
    switch (expr.kind) {
      case 'logic': return { kind: 'logic', op: expr.op, left: this.having(expr.left), right: this.having(expr.right), from, to }
      case 'not': return not(this.having(expr.of))
      case 'between': return both([this.having({ kind: 'compare', op: '>=', left: expr.of, right: expr.low, from, to }), this.having({ kind: 'compare', op: '<=', left: expr.of, right: expr.high, from, to })])!
      case 'compare': {
        if (!this.isOutside(expr.left) && !this.isOutside(expr.right)) return this.fail('not_allowed', 'HAVING compares numbers of the company. A condition about single rows belongs to WHERE.', expr)
        const [left, right] = [this.outside(expr.left), this.outside(expr.right)]
        this.scope.tax('compare', left.tax, right.tax, expr)
        this.scope.unit('compare', inUnits(left), inUnits(right), expr, false)
        return compare(({ '=': '==', '<>': '!=' } as Record<string, '==' | '!='>)[expr.op] ?? (expr.op as '<'), left.expr, right.expr, expr)
      }
      // a sum of nothing is 0 here, and a share of nothing stays empty
      case 'missing': if (this.isOutside(expr.of) && ['sum', 'count', 'count_different'].includes(this.howMade(this.outside(expr.of).expr) ?? '')) return this.having({ kind: 'compare', op: '=', left: expr.of, right: { kind: 'number', value: '0', from, to }, from, to })
        return this.noComparison(expr)
      default: return this.noComparison(expr)
    }
  }
  /** Also by the name that a number has behind AS. */
  private isOutside(expr: AskedExpr): boolean {
    if (this.isNumber(expr)) return true
    if (expr.kind === 'math') return this.isOutside(expr.left) || this.isOutside(expr.right)
    const item = expr.kind === 'name' ? this.itemOf(expr) : null
    return item !== null && this.isNumber(item)
  }
  private orderBy(expr: AskedExpr, columns: ReadonlyArray<CheckedColumn | null>): CheckedQuestion['order'][number]['by'] {
    const { items } = this.query
    const place = expr.kind === 'number' ? Number(expr.value) - 1 : expr.kind === 'name' && expr.table === null ? items.findIndex((item) => item.as !== null && wordOf(item.as) === wordOf(expr.name)) : -1
    if (expr.kind === 'number') this.itemOf(expr)
    const column = columns[place]
    if (place >= 0 && column) return column.from
    if (this.isOutside(expr)) return { formula: this.outside(expr).expr }
    const before = this.keys.length
    const at = this.key(expr)
    if (at < before) return { key: at }
    this.keys.pop()
    this.keyColumns.pop()
    return this.fail('not_allowed', 'ORDER BY names a column of the answer.', expr)
  }

  // the ways of each number

  private across(where: Conditions): NonNullable<CheckedQuestion['across']> {
    const sums = this.entries.reduce((sum, { number }) => sum + number.parts.length, 0)
    let more = 0
    const few = (): void => { if (sums + more > MOST_SUMS) this.fail('too_large', `These numbers are made of ${sums + more} sums together, and one question takes ${MOST_SUMS}. Ask for fewer of them at once.`, this.query.items[0]!) }
    few()
    const splits = this.keys.filter(({ of }) => of !== 'own day')
    const asked = this.entries.map(({ number, spans, only, chosen }): AskedNumber => {
      const [day] = this.keys.flatMap(({ key, of }) => (of === 'own day' && key.kind === 'part' ? [key.part as DaySplit] : []))
      const expr = both([where.only, only].filter((one) => one !== null))
      for (const object of objectsOfNumber(number)) this.asked.add(object)
      const known: Ways = { ...this.leadsFor(expr), ways: new Map(number.parts.map((part) => [part.name, new Map(part.ways)])) }
      const days = where.spans === null || spans === null ? (spans ?? where.spans) : this.inBoth(where.spans, spans, this.query.where!)
      more += this.lookBack(number, { day: day ?? null, days })
      const choices = [...new Set([...where.chosen, ...chosen])].map((one) => this.choice(number, one, known))
      const wanted: AskedNumber['wanted'] = {
        splits: splits.map(({ of, spot }) => {
          const { title, by, level, ...at } = of as Exclude<Key['of'], 'own day'>
          // (that a day may be split by its months was looked at with its rights, in mayByTime)
          const why = whyNotSplit(known.map, number, at, known.reach, this.scope.isCounted || by !== undefined)
          if (why !== null) this.fail('counted_twice', `${why}${this.splitHelp(number, at, title, known, expr)}`, spot)
          return { ...at, name: `${at.object}.${at.field}`, title, ...(by !== undefined && { by }), ...(level && { level }), ways: new Map(number.parts.map((part) => [part.name, this.way(part, at, title, spot, known)])) }
        }),
        day: day ?? null, days, where: expr === null ? null : this.onlyWhere(number, expr, known), ...(choices.length > 0 && { chosen: choices }), known: false,
      }
      return { number, wanted }
    })
    few()
    let split = 0
    return { asked, places: this.keys.map(({ of }) => (of === 'own day' ? splits.length : split++)), objects: [...this.asked].sort() }
  }

  /**
   * Turnover by product: an order has several, and each of its lines has one. A small model that hears only "it cannot be split" gives up, though the lines have an amount of their own. Only a table whose
   * key begins with the one that it belongs to is a part of it: a complaint leads to an order too, and its amount is no turnover. How many orders there are is no amount: their lines say which of them has one
   * of the product. An average or a share is neither.
   */
  private linesOf(number: AcrossNumber, { object, field, over }: FieldAt, { map, reach }: Ways): string {
    const [from, ...others] = [...new Set(number.parts.map((part) => part.object))]
    const calls = number.parts.flatMap((part) => part.calls)
    const isCount = isCountOfRows(number)
    for (const line of from === undefined || others.length > 0 || !(isCount || calls.every((call) => call.name === 'sum')) ? [] : this.scope.askable.tables) {
      const { id, name, fields, title } = line
      const [step, ...more] = ((way) => (isWay(way) ? way : []))(reach.to(id, from!))
      const key = map.objects[id]?.key ?? []
      const link = step === undefined || step.link === null || more.length > 0 ? undefined : map.links[step.link]
      const by = [link?.from, link?.to].find((side) => side?.object === id)?.fields ?? []
      if (by.length === 0 || by.length >= key.length || !by.every((field) => key.includes(field))) continue
      const way = reach.to(id, object, over)
      if (!isWay(way)) continue
      const added = Object.keys(fields).filter((field) => rightsOf(fields[field]!).includes('add_up'))
      const amount = added.find((field) => namesMoney(`${field} ${fields[field]!.title ?? ''}`)) ?? added[0]
      const mine = isCount && by.length === 1 && Object.hasOwn(fields, by[0]!) && rightsOf(fields[by[0]!]!).some((right) => right !== 'join') ? by[0]! : undefined
      if ((isCount ? mine : amount) === undefined) continue
      const [sum, rows] = [isCount ? `count(DISTINCT ${name}.${mine!})` : `sum(${name}.${amount!})`, this.fromOf(id, [step!, ...way])]
      const [split, called] = [`${this.nameOf(object)}.${field}`, `"${this.titleOf(number.id)}"`]
      const begins = ` Or ${isCount ? 'count them in' : 'add up the amounts of'} ${name} ("${title}"): each row there is a part of one "${map.objects[from!]!.title}" and has one of these.${isCount ? ` One that has several of them counts in each, so these lines are no parts of a whole.` : ''} Write `
      // with its rules written out, nobody has to find them: a small model forgets one of three
      const all = byLines(number, this.scope.askable.tables, { line, amount: amount ?? null, count: mine ?? null })
      const whole = all === null ? '' : this.fromOf(id, [step!, ...way, ...all.steps])
      if (all && whole !== '') {
        const [ends, time] = [`: that is ${called} by its lines.`, all.day === null ? '' : ` Its time stands in WHERE too, as in during(${all.day}, '2026').`]
        const tail = `SELECT ${split}, ${all.sum(null)}${whole}${all.where === null ? '' : ` WHERE ${all.where}`} GROUP BY ${split}${ends}${time}`
        this.handed = this.forOwnWords(number, id, [step!, ...way, ...all.steps], all, { tail, ends, time })
        return `${begins}${tail}`
      }
      return `${begins}${rows === '' ? sum : `SELECT ${split}, ${sum}${rows} GROUP BY ${split}`}, and into WHERE which rows ${called} leaves out.`
    }
    return ''
  }

  /** With the other tables that the question looks at. Null: it goes by another day than the number does, and would be another number without a word. */
  private forOwnWords(number: AcrossNumber, line: string, steps: readonly Step[], { sum, where, day }: ByLines, said: Pick<ByItsLines, 'tail' | 'ends' | 'time'>): ByItsLines | null {
    const { where: asked, items, having, orderBy } = this.query
    const all = [...items.map(({ expr }) => expr), ...(having ? [having] : []), ...orderBy.map(({ expr }) => expr)].flatMap(within)
    const rules = [...(asked ? within(asked) : []), ...all.flatMap((expr) => (expr.kind === 'call' && expr.only !== null ? within(expr.only) : []))]
    for (const expr of rules) {
      if (expr.kind !== 'name') continue
      const column = this.scope.columnIfAny(expr.table, expr.name, expr)
      if (column !== null && typeOf(column.field, column.used, this.scope)?.is === 'day' && `${column.used.table.name}.${column.name}` !== day) return null
    }
    const isAsked = ({ called }: UsedTable): boolean => [...rules, ...all, ...this.query.groupBy.flatMap(within)].some((expr) => expr.kind === 'name' && expr.table !== null && wordOf(expr.table) === wordOf(called))
    const more = this.scope.used.filter(isAsked).flatMap(({ table }) => {
      const way = this.over.reach.to(line, objectsIn(table)[0]!, table.thing ? table.id : undefined)
      return isWay(way) ? way : []
    })
    const ways = [...steps, ...more]
    // the town of whoever made the machine is not the town of whoever paid the bill
    if ([...this.scope.joins].some(([used, { other, link }]) => [used, other].some(isAsked) && !ways.some((step) => step.link === link.id))) return null
    const from = this.fromOf(line, ways)
    const name = this.scope.acrossNamed(number.id)?.name ?? this.scope.numberNamed(number.id)?.name ?? number.id
    return from === '' ? null : { ...said, name, sum, where, day, from, isNumber: (expr) => this.numberOf(expr)?.id === number.id, tables: new Map(this.scope.used.map(({ called, table }) => [wordOf(called), table.name])) }
  }

  private nameOf(id: string): string { return this.scope.askable.tables.find((table) => table.id === id)!.name }
  /** ` FROM line JOIN bill ON line.no = bill.no …`. Nothing where a step has no two columns that are always equal. */
  private fromOf(first: string, way: readonly Step[]): string {
    let text = ` FROM ${this.nameOf(first)}`
    const there = new Map<string, string | null>()
    for (const step of way) {
      const [here, next] = [placeId(step.from), placeId(step.to)]
      // the same table along another link is another row of it
      if (there.has(next)) { if (there.get(next) === step.link) continue; return '' }
      there.set(next, step.link)
      const link = this.scope.askable.links.find(({ id, from, to }) => id === step.link && [from.table, to.table].includes(here) && [from.table, to.table].includes(next))
      if (link === undefined || link.when !== null) return ''
      const { from, to } = link
      text += ` JOIN ${this.nameOf(next)} ON ${from.fields.map((field, at) => `${this.nameOf(from.table)}.${field} = ${this.nameOf(to.table)}.${to.fields[at]!}`).join(' AND ')}`
    }
    return text
  }

  /** One that looks back is asked from the last day of each line, so it needs to hear of which days somebody speaks. So many sums are asked beside those that it has anyway. */
  private lookBack({ parts }: AcrossNumber, wanted: Pick<WantedOf, 'day' | 'days'>): number {
    const { day, days } = wanted
    let more = 0
    for (const part of parts) {
      if (part.looksBack === undefined) continue
      const [title, spot] = [this.titleOf(part.number), this.query.where ?? this.query.items[0]!]
      const says = `"${title}" counts over the ${part.looksBack} up to the day that is asked for`
      if (day !== null && isCycle(day)) this.fail('not_allowed', `${says}, so nothing of it belongs to one ${day === 'weekday' ? 'day of the week' : `${day.split('_')[0]!} of every year`}. Ask for it with date_trunc('month').`, spot)
      const lines = linesBack(part, wanted, this.today())
      if (lines === null) {
        if ((days?.length ?? 0) > 1) this.fail('not_allowed', `${says}, so several times are several numbers. Write GROUP BY date_trunc('day'), which gives a line for each of them, or ask for each of them behind its own FILTER (WHERE during(…)).`, spot)
        const [{ from, to }] = daysOfPart(part, days, this.today()) as [DaySpan]
        this.notes.add(`"${title}" looks back ${part.looksBack}. It counts ${from} to ${to} here.`)
        continue
      }
      if (days === null) this.fail('not_allowed', `${says}, and here nobody says for which ${day!}s. Add them: WHERE during('this year').`, spot)
      if (lines.length > MOST_LINES_BACK) this.fail('too_large', `${says}, so each ${day!} is a question of its own, and one answer has ${MOST_LINES_BACK} of them at most. Ask for a shorter time, or for longer spans.`, spot)
      this.notes.add(`"${title}" looks back ${part.looksBack} from the last day of each line.`)
      more += Math.max(0, lines.length - 1)
    }
    return more
  }
  /** What else can be asked, when a number cannot be split by this. Of a table with a row for each language: one of them, unless that is said already or does not help. */
  private splitHelp(number: AcrossNumber, at: FieldAt, title: string, known: Ways, only: Expr | null): string {
    const fixed = this.fixedBy(only)
    const used = this.scope.used.find(({ table }) => table.id === at.object)
    const each = used && this.scope.askable.links.flatMap(({ from, to }) => [from, to]).flatMap(({ table, fields }) => (table === at.object ? (oneOfEach(used.table, fields) ?? []) : []))[0]
    const isOpen = each !== undefined && !fixed.get(at.object)?.has(each.name)
    const map = isOpen ? mapOfOne(known.map, fixed.set(at.object, new Set([...(fixed.get(at.object) ?? []), each.name]))) : known.map
    const reach = map === known.map ? known.reach : new Reach(map)
    const canSplit = (one: AcrossNumber): boolean => whyNotSplit(map, one, at, reach, this.scope.isCounted) === null
    const one = isOpen ? ` ${used!.called} has a row for each ${each.name}. Take one of them with ${used!.called}.${each.name} = ${each.first}.` : ''
    if (one !== '' && canSplit(number)) return one
    const others = this.alike(number.id).filter(({ made }) => isCountOfRows(made) === isCountOfRows(number) && canSplit(made)).slice(0, 3).map(({ name, title }) => `${name} ("${title}")`)
    return ` Ask for it without "${title}", or split it by something else.${others.length > 0 ? ` This can be split by it: ${others.join(', ')}.${one}` : this.linesOf(number, at, known)}`
  }
  /** The numbers of the company in the same unit whose title has a word of this one: "Turnover of products" beside "Turnover". */
  private alike(id: string): Array<{ name: string; title: string; made: AcrossNumber }> {
    const all = [...this.over.numbers, ...this.scope.askable.numbers]
    const own = all.find((one) => one.id === id)
    const words = new Set(own === undefined ? [] : wordsOf(own.title))
    return all.filter((one) => one.id !== id && one.unit === own?.unit && wordsOf(one.title).some((word) => word.length > 3 && words.has(word))).flatMap(({ id, name, title }) => {
      const over = this.over.numbers.find((one) => one.id === id)
      const made = over ? over.number : checkAcross(id, this.over.map, this.over.reach).number
      return made === null || objectsOfNumber(made).some((object) => this.isClosed(object)) ? [] : [{ name, title, made }]
    })
  }
  /** The fields of each object of which only one value counts. */
  private fixedBy(only: Expr | null): Map<string, Set<string>> {
    const fixed = new Map<string, Set<string>>()
    for (const path of onlyOneIn(only)) {
      const { used, name } = this.columnAt(path)
      const { object, field } = placeOf(used.table, name)
      fixed.set(object, (fixed.get(object) ?? new Set()).add(field))
    }
    return fixed
  }
  private leadsFor(only: Expr | null): Leads {
    const fixed = this.fixedBy(only)
    const map = mapOfOne(this.over.map, fixed)
    return map === this.over.map ? this.over : { map, reach: new Reach(map) }
  }
  /** Why the rows of a sum cannot be chosen by this, in words for whoever wrote the query. */
  private mayChoose(part: AcrossNumber['parts'][number], { object, over }: Pick<FieldAt, 'object' | 'over'>, title: string, spot: Spot, { map, reach }: Leads, help: () => string = () => ''): void {
    const why = whyIn(map, reach, part.object, object, over)
    if (why !== null) this.fail('counted_twice', `The rows of "${this.titleOf(part.number)}" cannot be chosen by "${title}". ${why}${help()}`, spot)
  }
  private choice(number: AcrossNumber, { at, choice, objects, title, spot }: Chosen, known: Ways): ChosenRows {
    for (const object of objects) this.asked.add(object)
    return { at, choice, ways: new Map(number.parts.map((part) => { this.mayChoose(part, at, title, spot, known); return [part.name, this.way(part, at, title, spot, known)] })) }
  }
  private onlyWhere(number: AcrossNumber, only: Expr, known: Ways): AskedNumber['wanted']['where'] {
    const columns = new Map(columnsIn(only).map((path) => { const column = this.columnAt(path); return [path, { ...this.fieldAt(column), above: this.above.get(column.used) }] }))
    const spot = this.query.where ?? this.query.items[0]!
    const ways = new Map(number.parts.map((part) => {
      const own = new Map<string, readonly Step[]>()
      for (const at of columns.values()) {
        this.mayChoose(part, at, at.title, spot, known, () => this.linesOf(number, at, known))
        own.set(at.object, this.way(part, at, at.title, spot, known))
      }
      return [part.name, own] as const
    }))
    return { expr: mapColumns(only, ([path]) => { const { object, field, above } = columns.get(path!)!; return above === undefined ? [object, field] : [object, field, String(above)] }), ways }
  }

  /** From the rows of a sum to the table with a field. */
  private way(part: AcrossNumber['parts'][number], { object, over }: Pick<FieldAt, 'object' | 'over'>, title: string, spot: Spot, known: Ways): readonly Step[] {
    const way = known.reach.to(part.object, object, over)
    if (!isWay(way)) throw new Error(`Nothing leads from "${part.object}" to "${object}".`)
    const own = known.ways.get(part.name)!
    const before = own.get(object)
    own.set(object, way)
    if (before !== undefined && bare(before) !== bare(way)) this.fail('two_meanings', `"${title}" stands in a table to which "${this.titleOf(part.number)}" leads in two ways, and only one of them can be meant in a question. Ask without it.`, spot)
    const objects = [object, ...objectsOnWay(way)]
    if (objects.some((one) => this.isClosed(one))) this.fail('no_rows', `"${this.titleOf(part.number)}" leads to "${title}" over a source that the person who asks may not ask. So there is no number for them. Say so, and do not look for another way.`, spot)
    for (const one of objects) this.asked.add(one)
    for (const { link } of way) if (link !== null) this.links.add(link)
    this.asWritten(part, object, way, title)
    return way
  }
  /** The query may bring the two together over other links than the map does for this number. */
  private asWritten(part: AcrossNumber['parts'][number], object: string, way: readonly Step[], title: string): void {
    const holds = (id: string) => this.scope.used.find(({ table }) => objectsIn(table).includes(id))
    const [first, last] = [holds(part.object), holds(object)]
    if (!first || !last || first === last) return
    const written = this.linksBetween(first, last)
    const taken = way.flatMap(({ link }) => link ?? [])
    if (written !== null && taken.length > 0 && !(written.every((link) => taken.includes(link)) && taken.every((link) => written.includes(link)))) {
      this.notes.add(`"${this.titleOf(part.number)}" finds its "${title}" over ${taken.map((link) => `"${link}"`).join(' and ')}, as the map says, and not over ${written.map((link) => `"${link}"`).join(' and ')}, as the query is written.`)
    }
  }
  private linksBetween(from: UsedTable, to: UsedTable, seen: readonly UsedTable[] = []): string[] | null {
    if (from === to) return []
    for (const [used, { other, link }] of this.scope.joins) {
      const next = used === from ? other : other === from ? used : null
      if (next === null || seen.includes(next)) continue
      const more = this.linksBetween(next, to, [...seen, from])
      if (more) return [link.id, ...more]
    }
    return null
  }
}

/** `claims()`, `measure(claims)`: the name of the number. Null: it is no number, or a function such as `count()` and `now()`. */
export function calledIn(expr: AskedExpr): string | null {
  if (expr.kind !== 'call') return null
  const [of, ...more] = expr.args
  if (of === undefined) return Object.hasOwn(FUNCTIONS, expr.name) || TODAY.has(expr.name) ? null : expr.name
  return MEASURES.has(expr.name) && more.length === 0 && (of.kind === 'name' || of.kind === 'text') ? (of.kind === 'name' ? of.name : of.value) : null
}
/** `count(*)` beside a number of the company: the company may have one that counts these very rows. */
function countedBy(scope: Scope): string {
  const number = countOf(scope)
  return number === null ? '' : `The rows of ${queryName(number.table)} are counted by ${number.name}: write that in place of count(*). `
}
/** `HAVING during('2026')` chooses rows, and no lines. */
export const ofTime = (expr: AskedExpr): string => (expr.kind === 'call' && expr.name === 'during' ? ' A time chooses rows: it stands in WHERE, before GROUP BY.' : '')
/** What stands directly in an expression. */
function insideOf(expr: AskedExpr): AskedExpr[] {
  switch (expr.kind) {
    case 'call': return expr.args
    case 'math':
    case 'compare':
    case 'logic': return [expr.left, expr.right]
    case 'minus':
    case 'not': return [expr.of]
    case 'between': return [expr.of, expr.low, expr.high]
    default: return []
  }
}
const pathOf = (expr: Expr | undefined): string[] | null => (expr?.kind === 'reference' && expr.reference.root === 'row' ? expr.reference.path : null)
/** An expression and all that stands in it. */
export const insideAll = (expr: AskedExpr): AskedExpr[] => [expr, ...insideOf(expr).flatMap(insideAll)]
const objectsIn = ({ id, thing }: AskableTable): string[] => (thing ? thing.parts.map((part) => part.table.id) : [id])

const inSpans = (spans: readonly DaySpan[]): Expr => {
  const own: Expr = { kind: 'reference', reference: { root: 'row', path: [OWN_DAY] }, ...AT }
  return spans.map(({ from, to }) => both([compare('>=', own, day(from, AT), AT), compare('<=', own, day(to, AT), AT)])!).reduce((left, right): Expr => ({ kind: 'logic', op: 'or', left, right, ...AT }))
}

/** Counts, and what is worked out of them without a division: it has nothing behind the point. */
function isWhole({ parts, values }: AcrossNumber): boolean {
  const isIn = (expr: Expr): boolean => {
    switch (expr.kind) {
      case 'literal': return expr.type === 'whole'
      case 'minus': return isIn(expr.of)
      case 'math': return expr.op !== '/' && isIn(expr.left) && isIn(expr.right)
      case 'reference': {
        const [first, second] = pathOf(expr)!
        return first === 'number' ? isIn(values.find(({ name }) => name === second)!.formula) : parts.find(({ name }) => name === first)!.calls[Number(second)]!.name.startsWith('count')
      }
      default: return false
    }
  }
  return isIn(values.at(-1)!.formula)
}
