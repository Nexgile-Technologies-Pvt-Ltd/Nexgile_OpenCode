/**
 * Reads a query of the model. The language is a small part of SQL, over the names of the business map and never over those of a database: one
 * SELECT over approved tables, with conditions, groups and an order. Nothing of its text ever reaches a database. A program writes the query
 * that is asked from this tree, after `check.ts` has looked at each table, column, function and join of it.
 */
import type { Share, Spot } from '../expr/tree.ts'
import { sayTorn, tornApart } from './brackets.ts'
import { withoutEmpty } from './empty.ts'
import { FUNCTIONS, MEASURES } from './functions.ts'
import { OF_OTHER_ROWS, type WholeAsked, wholeOf, wholeOfLines } from './of-the-whole.ts'
import { QueryError, type QueryProblem } from './problem.ts'
import { tokensOf, type Token } from './tokens.ts'
import { isMadeOfAll, mapped, within } from './walk.ts'

export type CompareSign = '=' | '<>' | '<' | '<=' | '>' | '>='
export type AskedExpr = Spot &
  (
    | { kind: 'text' | 'number' | 'day'; value: string }
    | { kind: 'flag'; value: boolean }
    | { kind: 'nothing' }
    /** `interval '3 months'` */
    | { kind: 'span'; count: number; unit: string }
    | { kind: 'name'; table: string | null; name: string; isQuoted?: boolean }
    | { kind: 'all'; table: string | null }
    | { kind: 'call'; name: string; args: AskedExpr[]; isDistinct: boolean; /** FILTER (WHERE …) */ only: AskedExpr | null; /** Of `percentile`. Without it `median` is the one in the middle. */ share?: Share }
    | { kind: 'compare'; op: CompareSign; left: AskedExpr; right: AskedExpr }
    | { kind: 'math'; op: '+' | '-' | '*' | '/'; left: AskedExpr; right: AskedExpr }
    | { kind: 'logic'; op: 'and' | 'or'; left: AskedExpr; right: AskedExpr }
    | { kind: 'not' | 'minus'; of: AskedExpr }
    | { kind: 'between'; of: AskedExpr; low: AskedExpr; high: AskedExpr }
    | { kind: 'in'; of: AskedExpr; values: AskedExpr[] }
    | { kind: 'like'; of: AskedExpr; pattern: string }
    | { kind: 'missing'; of: AskedExpr }
    | { kind: 'case'; cases: Array<{ when: AskedExpr; then: AskedExpr }>; otherwise: AskedExpr | null }
    /** `EXISTS (SELECT 1 FROM b WHERE …)`, and with `of` `a IN (SELECT b FROM c WHERE …)`. Only where `mayChoose` is given. */
    | { kind: 'rows'; of: Extract<AskedExpr, { kind: 'name' }> | null; query: AskedQuery }
    /** `sum(turnover) OVER (PARTITION BY region ORDER BY month)`: out of several lines of the answer. `of`: null for `count(*)`. Only where `mayWorkOn` is given. */
    | { kind: 'over'; name: string; share?: Share; of: AskedExpr | null; isDistinct: boolean; by: AskedExpr[]; upTo: { expr: AskedExpr; isDescending: boolean } | null }
    /** `rank() OVER (PARTITION BY region ORDER BY turnover DESC)`: the place of a line among those of its region. Only where `mayWorkOn` is given. */
    | { kind: 'place'; name: string; by: AskedExpr[]; order: Array<{ expr: AskedExpr; isDescending: boolean }> }
    /** `level(g.title, 1)`, out of the rows above (`inside.ts`). No query has it. `of` and `keys`: the value and the key of the row itself, of the one in which it lies, and so on. */
    | { kind: 'level'; level: number; of: Array<Extract<AskedExpr, { kind: 'name' }>>; keys: Array<Extract<AskedExpr, { kind: 'name' }>> }
  )

export interface AskedItem extends Spot {
  expr: AskedExpr
  as: string | null
}
export interface AskedTableName extends Spot {
  name: string
  as: string | null
}
export interface AskedJoin extends AskedTableName {
  isLeft: boolean
  /** Null: along the only link between the two. */
  on: AskedExpr | null
  /** No JOIN names it: a column with this table in front of it brought it along (`beside.ts`). */
  isBeside?: true
  /** It is the row in which the one before it lies (`inside.ts`), and not that row itself: some say of the highest group that it lies in itself. */
  isAbove?: true
}
/** What stands around a SELECT. `isOne`: one line comes out of all of them. `before`: what stands between the two. */
export interface AskedAround { items: AskedItem[]; where: AskedExpr | null; orderBy: AskedQuery['orderBy']; limit: number | null; isOne: boolean; before?: AskedAround }
export interface AskedQuery {
  isDistinct: boolean
  items: AskedItem[]
  /** Null: the table of the numbers that are asked for. */
  from: AskedTableName | null
  joins: AskedJoin[]
  where: AskedExpr | null
  groupBy: AskedExpr[]
  having: AskedExpr | null
  orderBy: Array<Spot & { expr: AskedExpr; isDescending: boolean }>
  limit: number | null
  /** `QUALIFY rank() OVER (…) <= 3`: which of its lines stay, when all of them are there. Only where `mayWorkOn` is given. */
  kept?: AskedExpr
  /** `SELECT avg(turnover) FROM (this query)`: what is made of its lines, or which of them are chosen. Only where `mayWorkOn` is given. */
around?: AskedAround
}

/** So deep may one thing stand in another. */
const MAX_DEPTH = 30
const MAX_LIST = 200
export const MAX_ITEMS = 30
export const MAX_JOINS = 6

/** Words that are never a name without quotes or a table in front. */
const KEPT = new Set('select from where having limit offset fetch join left right inner outer full cross natural on using as and or not in between like ilike is null case when then else end union intersect except minus with distinct asc desc window over'.split(' '))
/** What people know from SQL and what is not possible here, with what helps instead. */
const CHANGING = new Set('insert update delete merge replace upsert drop create alter truncate rename grant revoke comment copy call do execute exec prepare deallocate declare set reset show describe desc explain analyze vacuum refresh lock begin start commit rollback savepoint use attach detach pragma load import export put get list unload optimize restore backup kill shutdown listen notify values table handler'.split(' '))
const SIGNS: Readonly<Record<string, CompareSign>> = { '=': '=', '==': '=', '<>': '<>', '!=': '<>', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }
const FLIPPED_CASTS = new Set('numeric decimal number int integer bigint smallint float double real int64 float64 bignumeric number'.split(' '))
/** What says of a row whether it counts, and is no value of it. */
const CONDITIONS: ReadonlySet<AskedExpr['kind']> = new Set(['compare', 'logic', 'not', 'between', 'in', 'like', 'missing'])
const CALLED_CONDITIONS = new Set(['during', 'is_missing', 'one_of', 'contains', 'starts_with', 'startswith', 'inside'])
const isCondition = (expr: AskedExpr): boolean => CONDITIONS.has(expr.kind) || (expr.kind === 'call' && CALLED_CONDITIONS.has(expr.name))
const UNITS: Readonly<Record<string, string>> = { day: 'day', days: 'day', week: 'week', weeks: 'week', month: 'month', months: 'month', quarter: 'quarter', quarters: 'quarter', year: 'year', years: 'year' }
export const unitOf = (word: string): string | null => (Object.hasOwn(UNITS, word.toLowerCase()) ? UNITS[word.toLowerCase()]! : null)

export interface ParseOptions {
  /** A condition may name rows of another table: `EXISTS (SELECT …)` and `IN (SELECT …)`. */
  mayChoose?: boolean
  /** Something may be worked out of the lines of the answer: `OVER (…)`, and `SELECT avg(x) FROM (SELECT …)` (over-lines.ts). */
  mayWorkOn?: boolean
}

/** The place of a whole among the columns until it is known what it is. No name can begin so. */
const WHOLE = '\0whole '

class Reader {
  private at = 0
  private depth = 0
  private isInside = false
  /** How many SELECTs stand around the one that is read. */
  private deep = 0
  /** What `WITH name AS (…)` has put there and nothing has taken yet. */
  private readonly selects = new Map<string, AskedQuery>()
  /** Those of them that only say what the whole is, as often as they are named. */
  private readonly looked = new Set<string>()
  /** `(SELECT sum(net) FROM bill)` in the columns that are read, each with its place among them. Null: none can stand here. */
  private wholes: WholeAsked[] | null = null
  private isInWhole = false

  private readonly tokens: readonly Token[]
  private readonly mayChoose: boolean
  private readonly mayWorkOn: boolean

  constructor(tokens: readonly Token[], { mayChoose = false, mayWorkOn = false }: ParseOptions) {
    this.tokens = tokens
    this.mayChoose = mayChoose
    this.mayWorkOn = mayWorkOn
  }

  private get next(): Token {
    return this.tokens[this.at]!
  }
  private ahead(by: number): Token {
    return this.tokens[Math.min(this.at + by, this.tokens.length - 1)]!
  }
  private take(): Token {
    const token = this.next
    if (token.kind !== 'end') this.at++
    return token
  }
  private fail(code: QueryProblem['code'], message: string, { from, to }: Spot = this.next): never {
    throw new QueryError(code, message, from, to)
  }

  private isWord(word: string, token = this.next): boolean {
    return token.kind === 'word' && !token.isQuoted && token.text === word
  }
  private isSign(text: string, token = this.next): boolean {
    return token.kind === 'sign' && token.text === text
  }
  private word(...words: string[]): boolean {
    if (!words.every((word, by) => this.isWord(word, this.ahead(by)))) return false
    this.at += words.length
    return true
  }
  private sign(text: string): boolean {
    if (!this.isSign(text)) return false
    this.at++
    return true
  }
  private shown(token = this.next): string {
    switch (token.kind) {
      case 'end': return 'the end of the query'
      case 'word': return `"${token.written}"`
      case 'text': return 'a text'
      case 'number': return 'a number'
      default: return `"${token.text}"`
    }
  }
  private need(what: 'word' | 'sign', text: string, why: string): void {
    if (!(what === 'word' ? this.word(text) : this.sign(text))) this.fail(this.next.kind === 'end' ? 'unfinished' : 'unexpected', `${why} Here stands ${this.shown()}.`)
  }
  private deeper<T>(work: () => T): T {
    if (++this.depth > MAX_DEPTH) this.fail('too_deep', `One thing stands in another more than ${MAX_DEPTH} times. Write it in a simpler way.`)
    try {
      return work()
    } finally {
      this.depth--
    }
  }

  query(): AskedQuery {
    const { next: first } = this
    if (first.kind === 'end') this.fail('empty', 'The query is empty.')
    const query = this.mayWorkOn && this.isWord('with') ? this.named() : this.select()
    while (this.isSign(';') && this.ahead(1).kind !== 'end') this.fail('more_than_one', 'One query at a time. Something stands behind the first one.', this.ahead(1))
    this.sign(';')
    this.end()
    return query
  }

  /** `isInner`: it stands in the brackets of another one, which makes something of its lines. */
  private select(isInner = false): AskedQuery {
    const { next: first } = this
    if (this.isWord('with')) this.fail('more_than_one', 'A query is one SELECT, without WITH. Take the tables directly, and ask twice when you need two results.')
    if (this.isSign('(')) this.fail('unexpected', 'A query begins with SELECT, without a bracket in front.')
    if (!this.isWord('select')) {
      if (first.kind === 'word' && CHANGING.has(first.text)) this.fail('not_allowed', 'Only SELECT is possible here. Nothing can be changed, and nothing about the database itself can be asked.')
      this.fail('unexpected', 'A query begins with SELECT.')
    }
    this.take()
    const isDistinct = this.word('distinct')
    if (this.isWord('on') && isDistinct) this.fail('not_allowed', 'DISTINCT ON is not possible. Group the rows with GROUP BY.')
    if (!isDistinct) this.word('all')
    let limit: number | null = null
    if (this.isWord('top') && (this.ahead(1).kind === 'number' || this.isSign('(', this.ahead(1)))) {
      this.take()
      const isIn = this.sign('(')
      limit = this.rows()
      if (isIn) this.need('sign', ')', 'The bracket after TOP has no end.')
    }
    const before = this.wholes
    this.wholes = this.mayWorkOn ? [] : null
    const read = this.list(() => this.item(), MAX_ITEMS, 'columns')
    const wholes = this.wholes ?? []
    this.wholes = before
    /** The columns, with what each whole is beside a line. */
    const settled = (made: (whole: WholeAsked) => AskedExpr | null): AskedItem[] => (wholes.length === 0 ? read : read.map((item) => ({ ...item, expr: mapped(item.expr, (one) => {
      const whole = one.kind === 'name' && one.name.startsWith(WHOLE) ? wholes[Number(one.name.slice(WHOLE.length))] : undefined
      return whole === undefined ? one : (made(whole) ?? this.fail('more_than_one', OF_OTHER_ROWS, whole.spot))
    }) })))
    const joins: AskedJoin[] = []
    let from: AskedTableName | null = null
    if (this.word('from')) {
      if (this.mayWorkOn && this.isSign('(') && this.isWord('select', this.ahead(1))) return this.around(settled(() => null), isDistinct, limit)
      from = this.table()
      const own = from.name.toLowerCase()
      const named = this.selects.get(own)
      if (named) { this.selects.delete(own); return this.aroundIt(named, settled((whole) => (!this.isWord('where') && !this.isWord('qualify') && whole.from.name.toLowerCase() === own && whole.joins.length === 0 && whole.where === null ? wholeOfLines(whole.expr) : null)), isDistinct, limit) }
      while (this.isJoin()) joins.push(this.join())
      if (joins.length > MAX_JOINS) this.fail('too_large', `A query joins at most ${MAX_JOINS} tables to the first one.`, joins[MAX_JOINS])
    }
    if (this.isWord('into', this.next)) this.fail('not_allowed', 'SELECT INTO writes a table, and nothing can be written here.')
    const where = this.word('where') ? this.expr() : null
    const groupBy = this.word('group', 'by') ? this.groups() : []
    const having = this.word('having') ? this.expr() : null
    const qualify = (): AskedExpr | null => (this.mayWorkOn && this.word('qualify') ? this.expr() : null)
    const chosen = qualify()
    const orderBy = this.word('order', 'by') ? this.list(() => this.order(), MAX_ITEMS, 'columns') : []
    // behind ORDER BY it chooses the same lines
    const kept = chosen ?? qualify()
    if (this.word('limit')) {
      if (!this.word('all')) limit = this.rows()
      if (this.isSign(',')) this.fail('not_allowed', 'Only the first rows can be asked for: LIMIT 10. There is no page after it.')
    }
    if (this.isWord('offset')) this.fail('not_allowed', 'Only the first rows can be asked for: LIMIT 10. There is no page after it.')
    if (this.word('fetch')) {
      if (!this.word('first')) this.need('word', 'next', 'Write LIMIT 10.')
      limit = this.rows()
      if (!this.word('rows')) this.need('word', 'row', 'Write LIMIT 10.')
      this.need('word', 'only', 'Write LIMIT 10.')
    }
    if (isInner && !this.isSign(')')) { this.end(); this.fail('unfinished', 'The SELECT inside of the query has no end.') }
    const items = settled((whole) => from && wholeOf(this.withNamed(whole), { from, joins, where }, { isGrouped: groupBy.length > 0, isNamed: joins.length > 0 || read.some(({ expr }) => within(expr).some((one) => one.kind === 'name' && one.table !== null)) }))
    if (wholes.length > 0 && having !== null) {
      // HAVING takes groups away before OVER looks at them, and the whole is made of all of them
      const both: AskedExpr = kept === null ? having : { kind: 'logic', op: 'and', left: having, right: kept, from: having.from, to: kept.to }
      return { isDistinct, items, from, joins, where, groupBy, having: null, orderBy, limit, kept: both }
    }
    return { isDistinct, items, from, joins, where, groupBy, having, orderBy, limit, ...(kept !== null && { kept }) }
  }

  /** `(SELECT sum(net) FROM bill WHERE …)` in a column, behind its first bracket. What it stands for is known when FROM and WHERE of the query itself are read. */
  private whole(begin: Token): AskedExpr {
    const wholes = this.wholes
    if (wholes === null) return this.fail('more_than_one', this.isInWhole ? OF_OTHER_ROWS : 'A query cannot stand in another one. Bring the tables together with JOIN, or ask twice. To hold a sum for each one against a column of it, JOIN its rows, GROUP BY its key, and write HAVING sum(…) > max(the column).')
    this.wholes = null
    this.isInWhole = true
    this.take()
    const { expr } = this.item()
    if (!this.word('from')) this.fail('more_than_one', OF_OTHER_ROWS, begin)
    const from = this.table()
    const joins: AskedJoin[] = []
    while (this.isJoin()) joins.push(this.join())
    const where = this.word('where') ? this.expr() : null
    const { next } = this
    if (!this.sign(')')) this.fail('more_than_one', OF_OTHER_ROWS, begin)
    this.wholes = wholes
    this.isInWhole = false
    const spot = { from: begin.from, to: next.to }
    return { kind: 'name', table: null, name: `${WHOLE}${wholes.push({ expr, from, joins, where, spot }) - 1}`, ...spot }
  }
  /** `WITH whole AS (SELECT sum(net) AS w FROM bill) SELECT …, (SELECT w FROM whole)`: what stands in WITH. */
  private withNamed(whole: WholeAsked): WholeAsked {
    const name = whole.from.name.toLowerCase()
    const named = this.selects.get(name)
    const item = named?.items.find(({ as }) => as !== null && whole.expr.kind === 'name' && whole.expr.name.toLowerCase() === as.toLowerCase())
    if (!named?.from || item === undefined || whole.joins.length > 0 || whole.where !== null || named.groupBy.length > 0 || named.having !== null || named.limit !== null || named.isDistinct || named.around || named.kept) return whole
    this.looked.add(name)
    return { expr: item.expr, from: named.from, joins: named.joins, where: named.where, spot: whole.spot }
  }

  /** `FROM (SELECT …)`: a program makes one line of its lines, or chooses among them. */
  private around(items: AskedItem[], isDistinct: boolean, limit: number | null): AskedQuery {
    const { next } = this
    this.take()
    if (++this.deep > MOST_AROUND) this.fail('more_than_one', ONE_INSIDE, next)
    const inner = this.select(true)
    this.take()
    this.name(this.word('as'))
    return this.aroundIt(inner, items, isDistinct, limit)
  }
  /** `WITH months AS (SELECT …) SELECT avg(turnover) FROM months`, which says the same. */
  private named(): AskedQuery {
    this.take()
    const begin = this.next
    do {
      const name = this.name(true)!
      this.need('word', 'as', 'Write WITH months AS (SELECT …) SELECT avg(turnover) FROM months.')
      this.need('sign', '(', 'Write WITH months AS (SELECT …) SELECT avg(turnover) FROM months.')
      this.selects.set(name.toLowerCase(), this.select(true))
      this.take()
    } while (this.sign(','))
    if (!this.isWord('select')) this.fail('unexpected', 'Behind WITH and its brackets stands SELECT.')
    const query = this.select(false)
    if ([...this.selects.keys()].some((name) => !this.looked.has(name))) this.fail('more_than_one', ONE_INSIDE, begin)
    return query
  }
  private aroundIt(inner: AskedQuery, items: AskedItem[], isDistinct: boolean, first: number | null): AskedQuery {
    const chosen = this.word('where') ? this.expr() : null
    if (chosen !== null && this.isWord('qualify')) this.fail('not_allowed', 'Around a SELECT stands either WHERE or QUALIFY. Write both conditions into one of them, with AND.')
    const where = this.word('qualify') ? this.expr() : chosen
    // one line comes out of all of them, so nothing of it is sorted, and LIMIT 1 takes nothing away
    const isOne = items.some(({ expr }) => isMadeOfAll(expr))
    if (isDistinct || this.isSign(',') || ['join', 'inner', 'left', 'group', 'having', ...(isOne ? ['order'] : [])].some((word) => this.isWord(word)) || (isOne && first !== null)) this.fail('not_allowed', ONE_LINE_OF_ALL)
    const orderBy = this.word('order', 'by') ? this.list(() => this.order(), MAX_ITEMS, 'columns') : []
    const limit = this.isWord('limit') && this.ahead(1).kind === 'number' && this.word('limit') ? this.rows() : first
    return { ...inner, around: { items, where, orderBy, limit: isOne ? null : limit, isOne, ...(inner.around && { before: inner.around }) } }
  }

  /** What stands where the query should be over. */
  private end(): void {
    const token = this.next
    if (token.kind === 'end') return
    if (token.kind === 'word' && !token.isQuoted) {
      if (['union', 'intersect', 'except', 'minus'].includes(token.text)) this.fail('more_than_one', `${token.text.toUpperCase()} is not possible: a query is one SELECT. Use GROUP BY or a condition with OR, or ask twice.`)
      if (token.text === 'for') this.fail('not_allowed', 'Rows cannot be locked here.')
      if (token.text === 'qualify' && this.mayWorkOn) this.fail('unexpected', 'QUALIFY stands once, behind GROUP BY and HAVING and before LIMIT.')
      if (token.text === 'window' || token.text === 'qualify') this.fail('not_allowed', 'Window functions are not possible. Sort with ORDER BY and take the first rows with LIMIT.')
      if (CHANGING.has(token.text)) this.fail('not_allowed', 'Only SELECT is possible here. Nothing can be changed.')
    }
    this.fail('unexpected', `This is not expected here: ${this.shown()}. A query has SELECT, FROM, JOIN, WHERE, GROUP BY, HAVING, ORDER BY and LIMIT, in this order.`)
  }

  /** What stands behind `EXISTS (` and `IN (`, and the bracket behind it. */
  private chosen(of: Extract<AskedExpr, { kind: 'name' }> | null, begin: number): AskedExpr {
    if (this.isInside) this.fail('more_than_one', 'Only one SELECT can stand inside of the query, and not another one in it. Bring its tables together with JOIN, or write the two beside each other, each with a link to the table outside: EXISTS (…) AND NOT EXISTS (…).')
    this.isInside = true
    this.take()
    const isDistinct = this.word('distinct')
    const items = this.list(() => this.item(), MAX_ITEMS, 'columns')
    this.need('word', 'from', 'Behind SELECT and its column stands FROM.')
    const from = this.table()
    const joins: AskedJoin[] = []
    while (this.isJoin()) joins.push(this.join())
    if (joins.length > MAX_JOINS) this.fail('too_large', `A query joins at most ${MAX_JOINS} tables to the first one.`, joins[MAX_JOINS])
    const [left] = joins.filter((one) => one.isLeft)
    if (left) this.fail('not_allowed', 'Inside of EXISTS and IN there is only JOIN, and no LEFT JOIN.', left)
    const where = this.word('where') ? this.expr() : null
    const { next } = this
    if (!this.isSign(')')) this.fail(next.kind === 'end' ? 'unfinished' : 'not_allowed', next.kind === 'end' ? 'The SELECT inside of the query has no end.' : `A SELECT inside of EXISTS or IN has only FROM, JOIN and WHERE. Here stands ${this.shown()}.${this.isWord('group') || this.isWord('having') ? ' To choose by a count or an average of other rows, bring their table in with JOIN, and let the whole query GROUP BY the name of what is counted, with HAVING: one row comes back for each that fits.' : ''}`)
    this.take()
    this.isInside = false
    return { kind: 'rows', of, query: { isDistinct, items, from, joins, where, groupBy: [], having: null, orderBy: [], limit: null }, from: begin, to: next.to }
  }

  private rows(): number {
    const token = this.take()
    if (token.kind !== 'number' || !/^\d{1,7}$/.test(token.value) || Number(token.value) === 0) this.fail('bad_number', 'Say how many rows with a whole number: LIMIT 10.', token)
    return Number(token.value)
  }

  private list<T>(one: () => T, most: number, what: string): T[] {
    const all: T[] = []
    do {
      if (all.length === most) this.fail('too_large', `At most ${most} ${what} can stand here.`)
      all.push(one())
    } while (this.sign(','))
    return all
  }

  private item(): AskedItem {
    const { from } = this.next
    const expr = this.expr()
    const as = this.name(this.word('as'))
    return { expr, as, from, to: this.tokens[this.at - 1]!.to }
  }

  /** A second name behind something. Without AS only when it can be nothing else. */
  private name(isNeeded: boolean): string | null {
    const token = this.next
    if (token.kind === 'word' && (token.isQuoted || isNeeded || !(KEPT.has(token.text) || this.isClause()))) { this.take(); return token.written }
    if (isNeeded && token.kind === 'text') { this.take(); return token.value }
    if (isNeeded) this.fail('unexpected', `A name has to stand behind AS. Here stands ${this.shown()}.`)
    return null
  }
  private isClause(): boolean {
    return ((this.isWord('group') || this.isWord('order')) && this.isWord('by', this.ahead(1))) || (this.next.kind === 'word' && !this.next.isQuoted && (['window', 'qualify', 'into', 'for', 'tablesample', 'pivot', 'unpivot', 'lateral'].includes(this.next.text) || CHANGING.has(this.next.text)))
  }

  private table(): AskedTableName {
    const token = this.next
    if (this.isSign('(')) this.fail('more_than_one', 'A query cannot stand in another one. Take the tables directly, and ask twice when you need two results.')
    if (token.kind !== 'word') this.fail('unexpected', `The name of a table has to stand here. Here stands ${this.shown()}.`)
    this.take()
    if (this.isSign('.')) this.fail('unknown_table', 'A table has one name, without a schema or a database in front. Take the names that the list of tables gives.', { from: token.from, to: this.ahead(1).to })
    if (this.isSign('(')) this.fail('not_allowed', 'A function cannot stand for a table.', token)
    const as = this.name(this.word('as'))
    return { name: token.written, as, from: token.from, to: this.tokens[this.at - 1]!.to }
  }

  private isJoin(): boolean {
    if (this.isSign(',')) this.fail('unknown_link', 'Two tables are brought together with JOIN: FROM a JOIN b. The link between them is known.')
    for (const word of ['right', 'full', 'cross', 'natural'] as const) {
      // "left" and "right" are functions too, and none of them can stand here
      if (this.isWord(word)) this.fail('not_allowed', `${word.toUpperCase()} JOIN is not possible. Write JOIN, or LEFT JOIN when the rows of the first table have to stay without a partner.`)
    }
    return this.isWord('join') || this.isWord('inner') || this.isWord('left')
  }
  private join(): AskedJoin {
    const isLeft = this.word('left')
    if (isLeft) this.word('outer')
    else this.word('inner')
    this.need('word', 'join', 'JOIN has to stand here.')
    if (this.isWord('lateral')) this.fail('not_allowed', 'LATERAL is not possible.')
    const table = this.table()
    if (this.isWord('using')) this.fail('unexpected', 'Write ON with both columns, or JOIN alone: the link between the two tables is known.')
    return { ...table, isLeft, on: this.word('on') ? this.expr() : null }
  }

  private groups(): AskedExpr[] {
    if (this.isWord('all')) this.fail('not_allowed', 'Name the columns after GROUP BY.')
    for (const word of ['rollup', 'cube', 'grouping']) if (this.isWord(word)) this.fail('not_allowed', 'Totals of groups are not possible in one query. The answer says the total of its rows by itself.')
    return this.list(() => this.expr(), MAX_ITEMS, 'columns')
  }

  private order(): AskedQuery['orderBy'][number] {
    const { from } = this.next
    const expr = this.expr()
    const isDescending = this.word('desc')
    if (!isDescending) this.word('asc')
    // rows without a value come last in every database, because the program says so
    if (this.word('nulls') && !this.word('last')) this.fail('not_allowed', 'Rows without a value always come last.')
    return { expr, isDescending, from, to: this.tokens[this.at - 1]!.to }
  }

  expr(): AskedExpr {
    return this.deeper(() => this.either())
  }
  private either(): AskedExpr {
    /** What AND holds together on each side of OR, without brackets. */
    const sides: AskedExpr[][] = []
    const side = (): AskedExpr => this.both(sides[sides.push([]) - 1]!)
    let left = side()
    while (this.word('or')) { const right = side(); left = { kind: 'logic', op: 'or', left, right, from: left.from, to: right.to } }
    const torn = tornApart(sides)
    if (torn !== null) this.fail('unexpected', sayTorn(torn), left)
    return withoutEmpty(left)
  }
  private both(parts: AskedExpr[]): AskedExpr {
    let left = this.negated()
    parts.push(left)
    while (this.word('and')) { const right = this.negated(); parts.push(right); left = { kind: 'logic', op: 'and', left, right, from: left.from, to: right.to } }
    return left
  }
  private negated(): AskedExpr {
    const { from } = this.next
    if (!this.word('not')) return this.compared()
    const of = this.deeper(() => this.negated())
    return { kind: 'not', of, from, to: of.to }
  }

  private compared(): AskedExpr {
    const left = this.sum()
    const sign = this.next.kind === 'sign' && Object.hasOwn(SIGNS, this.next.text) ? SIGNS[this.next.text]! : null
    if (sign !== null) {
      this.take()
      if (this.isWord('any') || this.isWord('all') || this.isWord('some')) this.fail('not_allowed', 'Write a list with IN (…).')
      const right = this.sum()
      if (this.next.kind === 'sign' && Object.hasOwn(SIGNS, this.next.text)) this.fail('chained_comparison', 'Two comparisons cannot follow each other. Join them with AND.')
      return { kind: 'compare', op: sign, left, right, from: left.from, to: right.to }
    }
    if (this.word('is')) {
      const isNot = this.word('not')
      if (this.isWord('distinct')) this.fail('not_allowed', 'Write = or <>.')
      const token = this.take()
      const word = token.kind === 'word' ? token.text : ''
      const spot = { from: left.from, to: token.to }
      if (word === 'null' || word === 'unknown') return negatedIf(isNot, { kind: 'missing', of: left, ...spot })
      if (word === 'true' || word === 'false') return { kind: 'compare', op: isNot ? '<>' : '=', left, right: { kind: 'flag', value: word === 'true', from: token.from, to: token.to }, ...spot }
      this.fail('unexpected', 'Behind IS stands NULL or NOT NULL.', token)
    }
    const isNot = this.isWord('not') && ['in', 'between', 'like', 'ilike', 'similar', 'regexp', 'rlike'].some((word) => this.isWord(word, this.ahead(1)))
    if (isNot) this.take()
    if (this.word('between')) {
      this.word('symmetric')
      const low = this.sum()
      this.need('word', 'and', 'BETWEEN needs two values: BETWEEN 1 AND 5.')
      const high = this.sum()
      return negatedIf(isNot, { kind: 'between', of: left, low, high, from: left.from, to: high.to })
    }
    if (this.word('in')) {
      this.need('sign', '(', 'Behind IN stands a list in brackets.')
      if (this.isWord('select')) {
        if (!this.mayChoose) this.fail('more_than_one', 'A query cannot stand in another one. Bring the tables together with JOIN.')
        if (left.kind !== 'name') return this.fail('unexpected', 'In front of IN (SELECT …) stands a column.', left)
        return negatedIf(isNot, this.chosen(left, left.from))
      }
      const values = this.list(() => this.sum(), MAX_LIST, 'values')
      const { to } = this.next
      this.need('sign', ')', 'The list has no end.')
      return negatedIf(isNot, { kind: 'in', of: left, values, from: left.from, to })
    }
    if (this.word('like') || this.word('ilike')) {
      const token = this.take()
      if (token.kind !== 'text') this.fail('unexpected', 'Behind LIKE stands a text: LIKE \'Mu%\'.', token)
      if (this.isWord('escape')) this.fail('not_allowed', 'ESCAPE is not possible.')
      return negatedIf(isNot, { kind: 'like', of: left, pattern: token.value, from: left.from, to: token.to })
    }
    if (this.isWord('similar') || this.isWord('regexp') || this.isWord('rlike') || this.isSign('~')) this.fail('not_allowed', 'Patterns are not possible. LIKE knows a beginning (\'Mu%\') and a part (\'%ler%\').')
    return left
  }

  private sum(): AskedExpr {
    let left = this.product()
    for (;;) {
      if (this.isSign('||')) this.fail('not_allowed', `Texts are not put together in a query. Ask for both columns. ${AS_THEY_STAND}`)
      const op = this.isSign('+') ? '+' : this.isSign('-') ? '-' : null
      if (op === null) return left
      this.take()
      const right = this.product()
      left = { kind: 'math', op, left, right, from: left.from, to: right.to }
    }
  }
  private product(): AskedExpr {
    let left = this.signed()
    for (;;) {
      if (this.isSign('%')) this.fail('not_allowed', '% is not possible.')
      const op = this.isSign('*') ? '*' : this.isSign('/') ? '/' : null
      if (op === null) return left
      this.take()
      const right = this.signed()
      left = { kind: 'math', op, left, right, from: left.from, to: right.to }
    }
  }
  private signed(): AskedExpr {
    const { from } = this.next
    if (this.sign('+')) return this.signed()
    if (!this.sign('-')) return this.cast(this.one())
    const of = this.deeper(() => this.signed())
    return of.kind === 'number' && !of.value.startsWith('-') ? { ...of, value: `-${of.value}`, from } : { kind: 'minus', of, from, to: of.to }
  }

  /** `x::numeric` is `x`: numbers keep all their digits here. `'…'::date` is a day. */
  private cast(expr: AskedExpr): AskedExpr {
    let of = expr
    while (this.sign('::')) of = this.typed(of)
    return of
  }
  private typed(of: AskedExpr): AskedExpr {
    const token = this.take()
    if (token.kind !== 'word') this.fail('unexpected', `The name of a type has to stand here. Here stands ${this.shown(token)}.`, token)
    this.word('precision')
    if (this.sign('(')) {
      this.list(() => { const digits = this.take(); if (digits.kind !== 'number') this.fail('unexpected', 'Only numbers can stand here.', digits) }, 2, 'numbers')
      this.need('sign', ')', 'The type has no end.')
    }
    if (FLIPPED_CASTS.has(token.text)) return of
    if (token.text === 'date') return { kind: 'call', name: 'date', args: [of], isDistinct: false, only: null, from: of.from, to: token.to }
    this.fail('not_allowed', `Nothing can be turned into "${token.written}". Each column is what its table says.`, token)
  }

  private one(): AskedExpr {
    const token = this.take()
    const { from, to } = token
    switch (token.kind) {
      case 'number': return { kind: 'number', value: token.value, from, to }
      case 'text': return { kind: 'text', value: token.value, from, to }
      case 'end': return this.fail('unfinished', 'The query ends here, and something is missing.', token)
      case 'sign': {
        if (token.text === '*') return { kind: 'all', table: null, from, to }
        if (token.text !== '(') return this.fail('unexpected', ['?', ':', '@', '$'].includes(token.text) ? 'A value has no place holder. Write it out.' : `This is not expected here: ${this.shown(token)}.`, token)
        if (this.isWord('select')) return this.whole(token)
        const inside = this.expr()
        if (this.isSign(',')) this.fail('unexpected', 'A list stands behind IN alone.')
        const end = this.next
        this.need('sign', ')', 'This bracket has no end.')
        return { ...inside, from, to: end.to }
      }
      default: return this.word_(token)
    }
  }

  private word_(token: Extract<Token, { kind: 'word' }>): AskedExpr {
    const { from, to, text } = token
    if (this.isSign('.')) {
      this.take()
      const field = this.take()
      if (this.isSign('.')) {
        const own = this.ahead(1)
        // o.customer.is_test: the way over a link, as a package writes it
        const way = field.kind === 'word' && own.kind === 'word' ? ` For a column of another table bring it in with JOIN ${field.written} ON …, and write ${field.written}.${own.written}.` : ''
        this.fail('unknown_field', `A column has one name with its table in front: order.region. A schema or a database never stands there.${way}`, { from, to: field.to })
      }
      if (field.kind === 'sign' && field.text === '*') return { kind: 'all', table: token.written, from, to: field.to }
      if (field.kind !== 'word') this.fail('unexpected', 'The name of a column has to stand here.', field)
      if (this.isSign('(')) this.fail('not_allowed', 'A function has no schema in front.', { from, to: field.to })
      return { kind: 'name', table: token.written, name: field.written, from, to: field.to }
    }
    if (token.isQuoted) return this.isSign('(') ? this.call(token) : { kind: 'name', table: null, name: token.written, isQuoted: true, from, to }
    switch (text) {
      case 'true':
      case 'false': return { kind: 'flag', value: text === 'true', from, to }
      case 'null': return { kind: 'nothing', from, to }
      case 'case': return this.cases(token)
      case 'interval': if (this.next.kind === 'text' || this.next.kind === 'number' || this.isSign('-')) return this.span(token); break
      case 'date':
      case 'timestamp': {
        const { next } = this
        if (next.kind === 'text') { this.take(); return { kind: 'day', value: next.value, from, to: next.to } }
        break
      }
      case 'cast':
      case 'try_cast':
      case 'safe_cast': if (this.sign('(')) {
        const of = this.expr()
        this.need('word', 'as', 'CAST needs a type: CAST(x AS numeric).')
        const as = this.typed(of)
        const end = this.next
        this.need('sign', ')', 'CAST has no end.')
        return { ...as, from, to: end.to }
      } break
      case 'extract': if (this.sign('(')) {
        const unit = this.take()
        this.need('word', 'from', 'Write EXTRACT(YEAR FROM order_day).')
        const of = this.expr()
        const end = this.next
        this.need('sign', ')', 'EXTRACT has no end.')
        if (unit.kind !== 'word' && unit.kind !== 'text') this.fail('unexpected', 'Write EXTRACT(YEAR FROM order_day).', unit)
        return { kind: 'call', name: (unit.kind === 'word' ? unit.text : unit.value).toLowerCase(), args: [of], isDistinct: false, only: null, from, to: end.to }
      } break
      case 'exists':
      case 'array':
      case 'row':
      case 'unnest':
        if (text === 'exists' && this.mayChoose && this.isSign('(') && this.isWord('select', this.ahead(1))) { this.take(); return this.chosen(null, from) }
        if (this.isSign('(') || this.isSign('[')) this.fail('not_allowed', `${text.toUpperCase()} is not possible. Bring the tables together with JOIN.`, token)
    }
    if (this.isSign('(')) return this.call(token)
    if (KEPT.has(text)) this.fail('unexpected', `This is not expected here: "${token.written}". A name that is also a word of SQL stands in double quotes.`, token)
    // current_date and its relatives have no brackets
    if (['current_date', 'current_timestamp', 'localtimestamp', 'sysdate', 'systimestamp'].includes(text)) return { kind: 'call', name: 'today', args: [], isDistinct: false, only: null, from, to }
    if (['current_user', 'session_user', 'user', 'system_user', 'current_role', 'current_schema', 'current_catalog'].includes(text) && !this.isSign('.')) return { kind: 'name', table: null, name: token.written, from, to }
    // a number of the company with rows of its own: turnover FILTER (WHERE …)
    if (!this.isInSum && this.isWord('filter') && this.isSign('(', this.ahead(1)) && this.isWord('where', this.ahead(2))) { const only = this.filter(); return { kind: 'call', name: text, args: [], isDistinct: false, only, from, to: this.tokens[this.at - 1]!.to } }
    return { kind: 'name', table: null, name: token.written, from, to }
  }

  /** Inside of the brackets of `sum(…)`: a FILTER there is about the sum, and not about the name before it. In front of OVER it is about the name: `sum(turnover FILTER (WHERE …)) OVER ()`. */
  private isInSum = false
  /** Behind an opening bracket: whether OVER stands behind the one that closes it. */
  private isBeforeOver(): boolean {
    for (let at = this.at, open = 1; at < this.tokens.length; at += 1) {
      const token = this.tokens[at]!
      if (this.isSign('(', token)) open += 1
      if (this.isSign(')', token)) open -= 1
      if (open === 0) return this.tokens[at + 1] !== undefined && this.isWord('over', this.tokens[at + 1])
    }
    return false
  }
  private call(token: Extract<Token, { kind: 'word' }>): AskedExpr {
    this.need('sign', '(', 'A bracket has to stand here.')
    if (this.isWord('select')) this.fail('more_than_one', 'A query cannot stand in another one. Bring the tables together with JOIN, or ask twice.')
    const isDistinct = this.word('distinct')
    const isOverRows = Object.hasOwn(FUNCTIONS, token.text)
    const isInside = this.isInSum
    this.isInSum = isOverRows && !(this.mayWorkOn && this.isBeforeOver())
    const args = this.isSign(')') ? [] : this.list(() => this.expr(), 20, 'values')
    this.isInSum = isInside
    // `sum(net FILTER (WHERE …))`: one bracket too early, and it can mean nothing else
    const early = isOverRows && this.isWord('filter') && this.isSign('(', this.ahead(1)) ? this.filter() : null
    if (this.isWord('order') || this.isWord('separator') || this.isWord('within')) this.fail('not_allowed', 'The values inside a function have no order.')
    this.need('sign', ')', `The brackets of "${token.written}" have no end.`)
    const share = this.mayWorkOn && SHARES.has(token.text) ? this.share(token, args) : null
    const only = early ?? (this.isWord('filter') && this.isSign('(', this.ahead(1)) ? this.filter() : null)
    if (this.mayWorkOn && this.isWord('over') && this.isSign('(', this.ahead(1))) return this.over(token, share === null ? args : [share.of], isDistinct, only, share)
    if (this.isWord('over') || this.isWord('within') || this.isWord('ignore') || this.isWord('respect')) this.fail('not_allowed', 'Window functions are not possible. For the first ones, sort with ORDER BY and take LIMIT.')
    // what stands there and would be left out without a word makes another number than the one that was asked for
    if (isDistinct && !isOverRows) this.fail('not_allowed', `DISTINCT goes with count, and not with "${token.written}".`, token)
    if (only !== null && args.length > 0 && !isOverRows && share === null && !MEASURES.has(token.text)) this.fail('not_allowed', `FILTER stands behind a sum, a count or a number of the company, and not behind "${token.written}". A condition for all rows stands in WHERE.`, token)
    const spot = { from: token.from, to: this.tokens[this.at - 1]!.to }
    if (share !== null) return { kind: 'call', name: share.at === null ? 'median' : 'percentile', args: [share.of], isDistinct: false, only, ...(share.at && { share: share.at }), ...spot }
    // `sum(net, kind = 'R')`, as the map writes the formulas of its numbers, and a model reads them there
    if (isOverRows && only === null && args.length === 2 && isCondition(args[1]!)) return { kind: 'call', name: token.text, args: [args[0]!], isDistinct, only: args[1]!, ...spot }
    return { kind: 'call', name: token.text, args, isDistinct, only, ...spot }
  }

  /** `percentile_cont(0.9) WITHIN GROUP (ORDER BY days)`, and `quantile(days, 0.9)` as other databases write it. `at` is null for the one in the middle. */
  private share(token: Extract<Token, { kind: 'word' }>, args: AskedExpr[]): { of: AskedExpr; at: Share | null } {
    const isBehind = this.word('within', 'group')
    let isDescending = false
    let [of, part, ...more] = isBehind ? [undefined, ...args] : args
    if (isBehind) {
      this.need('sign', '(', SHARE_IS_WRITTEN)
      if (!this.word('order', 'by')) this.fail('unexpected', SHARE_IS_WRITTEN)
      ;({ expr: of, isDescending } = this.order())
      this.need('sign', ')', 'The brackets behind WITHIN GROUP have no end.')
    }
    if (of === undefined || more.length > 0 || part?.kind !== 'number') return this.fail('wrong_arguments', SHARE_IS_WRITTEN, token)
    const share = Number(part.value)
    if (!(share > 0 && share < 1)) return this.fail('wrong_arguments', `${share > 1 && share < 100 ? `${share} of a hundred is ${Number((share / 100).toFixed(12))}` : 'The share lies between 0 and 1'}. ${SHARE_IS_WRITTEN}`, part)
    const isOne = ONE_OF_THEM.test(token.text)
    return { of, at: share === 0.5 && !isOne ? null : { at: isDescending ? String(Number((1 - share).toFixed(12))) : part.value, isOne } }
  }

  /** What stands behind `sum(turnover)`. */
  private over(token: Extract<Token, { kind: 'word' }>, args: AskedExpr[], isDistinct: boolean, only: AskedExpr | null, share: { at: Share | null } | null): AskedExpr {
    // `sum(turnover) FILTER (WHERE …) OVER ()`: of the rows that fit, added up in each line first and over the lines then, it is the same
    const mayMove = only !== null && token.text === 'sum' && args.length === 1 && ((args[0]!.kind === 'name' && args[0]!.table === null) || (args[0]!.kind === 'call' && args[0]!.only === null && !isDistinct))
    const [of] = mayMove ? args.map((one): AskedExpr => (one.kind === 'call' ? { ...one, only } : { kind: 'call', name: one.kind === 'name' ? one.name : '', args: [], isDistinct: false, only, from: one.from, to: one.to })) : args
    const spot = { from: token.from, to: this.ahead(1).to }
    const isPlace = PLACES.has(token.text)
    if (!isPlace && !Object.hasOwn(FUNCTIONS, token.text) && share === null) this.fail('not_allowed', `Only sum, avg, min, max, median and count stand in front of OVER, and not "${token.written}". For the first ones, sort with ORDER BY and take LIMIT, and for the first ones of each group write ${BEST_OF_EACH}. How one time differs from the one before it, the answer says by itself.`, spot)
    if (only !== null && !mayMove) this.fail('not_allowed', 'OVER takes every line, so no FILTER stands in front of it. Put FILTER behind the number itself: sum(turnover FILTER (WHERE …)) OVER ().', spot)
    if (isPlace && (of !== undefined || isDistinct)) this.fail('wrong_arguments', `Nothing stands in the brackets of ${token.text}(): ${BEST_OF_EACH}.`, spot)
    if (!isPlace && (args.length > 1 || of === undefined)) this.fail('wrong_arguments', 'In front of OVER stands one number in brackets: sum(turnover) OVER ().', spot)
    this.at += 2
    const by = this.word('partition', 'by') ? this.list(() => this.expr(), MAX_ITEMS, 'columns') : []
    const order = this.word('order', 'by') ? this.list(() => this.order(), MAX_ITEMS, 'columns') : []
    if (isPlace && order.length === 0) this.fail('wrong_arguments', `Say what gives the first place: ${BEST_OF_EACH}.`, spot)
    if (!isPlace && order.length > 1) this.fail('not_allowed', 'Behind ORDER BY in OVER stands one column.', order[1])
    if (this.isWord('rows') || this.isWord('range') || this.isWord('groups')) this.untilHere()
    const end = this.next
    this.need('sign', ')', 'The brackets behind OVER have no end.')
    if (isPlace) return { kind: 'place', name: token.text, by, order: order.map(({ expr, isDescending }) => ({ expr, isDescending })), from: token.from, to: end.to }
    return { kind: 'over', name: share === null ? token.text : share.at === null ? 'median' : 'percentile', ...(share?.at && { share: share.at }), of: of!.kind === 'all' ? null : of!, isDistinct, by, upTo: order[0] ? { expr: order[0].expr, isDescending: order[0].isDescending } : null, from: token.from, to: end.to }
  }
  /** `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, which is what ORDER BY means without it. */
  private untilHere(): void {
    const begin = this.next
    this.take()
    const isBetween = this.word('between')
    const isSo = this.word('unbounded', 'preceding') && (!isBetween || (this.word('and', 'current', 'row') || this.word('and', 'current_row')))
    if (!isSo) this.fail('not_allowed', 'OVER takes all lines, or with ORDER BY all up to this one. A part of them, such as the last three, is not possible.', begin)
  }

  private filter(): AskedExpr {
    this.at += 2
    this.need('word', 'where', 'Write FILTER (WHERE …).')
    const only = this.expr()
    this.need('sign', ')', 'FILTER has no end.')
    return only
  }

  private cases(token: Token): AskedExpr {
    // case state when 'open' then …
    const of = this.isWord('when') ? null : this.expr()
    const cases: Array<{ when: AskedExpr; then: AskedExpr }> = []
    while (this.word('when')) {
      if (cases.length === 30) this.fail('too_large', 'CASE has at most 30 branches.')
      const when = this.expr()
      this.need('word', 'then', 'Behind WHEN and its condition stands THEN.')
      const then = this.expr()
      cases.push({ when: of ? { kind: 'compare', op: '=', left: of, right: when, from: when.from, to: when.to } : when, then })
    }
    if (cases.length === 0) this.fail('unexpected', 'CASE needs WHEN … THEN ….')
    const otherwise = this.word('else') ? this.expr() : null
    const { to } = this.next
    this.need('word', 'end', 'CASE has no END.')
    return { kind: 'case', cases, otherwise, from: token.from, to }
  }

  /** `interval '3 months'`, `interval 3 month`, `interval '3' month` */
  private span(token: Token): AskedExpr {
    const isLess = this.sign('-')
    const value = this.take()
    const [, count, inside] = /^\s*(-?\d{1,5})\s*([a-z]*)\s*$/i.exec(value.kind === 'text' || value.kind === 'number' ? value.value : '') ?? []
    let unit = inside === undefined || inside === '' ? null : unitOf(inside)
    const { next } = this
    if (count !== undefined && inside === '' && next.kind === 'word') { this.take(); unit = unitOf(next.text) }
    if (count === undefined || unit === null) this.fail('bad_date', 'Write INTERVAL \'3 months\', with days, weeks, months, quarters or years.', { from: token.from, to: value.to })
    return { kind: 'span', count: Number(count) * (isLess ? -1 : 1), unit, from: token.from, to: this.tokens[this.at - 1]!.to }
  }
}

/** More than the answer of any question takes: what is counted, the place of each line, and what is made of them. */
const MOST_AROUND = 3
const ONE_INSIDE = 'Two SELECTs never stand beside each other, and at most three around one: SELECT avg(turnover) FROM (SELECT date_trunc(\'month\', order_day) AS month, turnover FROM order GROUP BY 1). For a part and the whole of the same lines, write one of them: SELECT 100 * sum(turnover) FILTER (WHERE place <= 10) / sum(turnover) FROM (SELECT region, turnover, rank() OVER (ORDER BY turnover DESC) AS place FROM order GROUP BY region).'
const ONE_LINE_OF_ALL = 'Around another SELECT stands what is made of all its lines: SELECT avg(x) FROM (SELECT …), also with sum, min, max, median and count(*), or which of them stay: SELECT region, x FROM (SELECT …) WHERE x > 5. Joins, groups and the order stand inside.'
const PLACES: ReadonlySet<string> = new Set(['rank', 'dense_rank', 'row_number'])
/** The ways in which databases write the value below which a share of all lies. */
const SHARES: ReadonlySet<string> = new Set(['percentile_cont', 'percentile_disc', 'percentile', 'quantile', 'quantile_cont', 'quantile_disc', 'approx_percentile', 'approx_quantile', 'percentile_approx'])
const ONE_OF_THEM = /_disc$/
const SHARE_IS_WRITTEN = 'Write percentile_cont(0.9) WITHIN GROUP (ORDER BY days): nine of ten have at most so many.'
/** How the first ones of each group are asked for. */
export const BEST_OF_EACH = 'QUALIFY rank() OVER (PARTITION BY region ORDER BY turnover DESC) = 1, behind GROUP BY region, product'
/** A model takes signs and zeros off a number that people typed, so that it fits the one of another table. The link of the map does that. */
export const AS_THEY_STAND = 'When they have to fit a column of another table, write the two as they stand, such as ticket.customer = customer.number: the link of the map says how the two are made alike, such as without zeros or signs in front.'
const negatedIf = (isNot: boolean, of: AskedExpr): AskedExpr => (isNot ? { kind: 'not', of, from: of.from, to: of.to } : of)

export type ParsedQuery = { ok: true; query: AskedQuery } | { ok: false; problem: QueryProblem }

export function parseQuery(text: string, options: ParseOptions = {}): ParsedQuery {
  try {
    return { ok: true, query: new Reader(tokensOf(text), options).query() }
  } catch (error) {
    if (error instanceof QueryError) return { ok: false, problem: error.problem }
    throw error
  }
}
