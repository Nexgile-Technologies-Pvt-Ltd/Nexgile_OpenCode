/**
 * What a query says about each row: its conditions, and the values that are worked out in each of them. It makes trees of the same language as the conditions
 * of a package, so that one program writes both for every database. A column stands in them as `t0.region`.
 */
import { startOf } from '../cut/index.ts'
import { changedBy, rateOfMath, type RateType, sayWrongRate } from '../expr/rates.ts'
import type { CompareOp, Expr, Spot } from '../expr/tree.ts'
import { allOf, isOpenUnit, looksLikeRate, openUnit, rateOf, rightsOf, taxOfField, type TaxOf, unitOfField, type UnitOf, type UnitSide, unitWith, WORKING_DAYS, workingDaysOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import { sameWord } from '../schema/questions.ts'
import { DAYS_OF_LINE, daysCounted, ONLY_BEHIND_SELECT, type SaidDays, whyNoWorkingDays, writeWorkingDays } from '../working-days/index.ts'
import type { Askable, AskableAcross, AskableNumber, AskableTable } from './askable.ts'
import { dayIn, unitIn } from './days.ts'
import { AS_THEY_STAND, type AskedExpr, type CompareSign } from './parse.ts'
import { QueryError, type QueryCode } from './problem.ts'
import { whyNoYear, yearOf } from './business-year.ts'
import { type Days, isOfBusinessYear, PERIOD_HELP, periodOf, type PeriodUnit, unitAround } from './periods.ts'
import { neverThere } from './on-another-day.ts'
import { listOf, refTo, type Scope, type UsedColumn, type UsedTable } from './scope.ts'
import { howToChoose } from './units.ts'

/** `holder`: the column with the currency of each row, when the amounts have several. */
export interface Money {
  currency: string | null
  holder: string | null
}
export type RowType = { is: 'text' } | { is: 'day' } | { is: 'flag' } | { is: 'number'; isWhole: boolean; money: Money | null; tax: TaxOf | null; measure: UnitOf | null; /** It is the exchange rate of its row, or something times it. */ rate?: RateType }
export interface RowValue {
  type: RowType
  expr: Expr
  /** Nothing but this column. */
  column: UsedColumn | null
  /** `lower(name)`: big and small letters are the same. */
  isAnyCase?: boolean
  /** `trim(name)`: a blank before or behind it does not count either. */
  isTrimmed?: boolean
}
/** Functions of a day that give a number, as they are called in the trees. */
export const DAY_PARTS: Readonly<Record<string, string>> = { year: 'year_of', quarter: 'quarter_of', month: 'month_of', day: 'day_of', dayofmonth: 'day_of', day_of_month: 'day_of', dow: 'weekday_of', isodow: 'weekday_of', weekday: 'weekday_of', dayofweek: 'weekday_of', dayofweekiso: 'weekday_of' }
/** How long a span each part can be read from. A week lies in two months, and in two years. */
const SPANS: readonly PeriodUnit[] = ['day', 'month', 'quarter', 'year']
const LONGEST: Readonly<Record<string, PeriodUnit>> = { weekday_of: 'day', weekday: 'day', day_of: 'day', day_of_month: 'day', day: 'day', month_of: 'month', month_of_year: 'month', month: 'month', quarter_of: 'quarter', quarter_of_year: 'quarter', quarter: 'quarter', year_of: 'year', year: 'year' }
const TRUNCS = new Set(['date_trunc', 'datetrunc', 'trunc'])
/** `month(date_trunc('month', d))` is `month(d)`, and small models ask so for the month of the year. 'own day': no column stands in the span. Null: this is no span, or one that is too long for the part. */
export function insideOfSpan(expr: AskedExpr, part: string): AskedExpr | 'own day' | null {
  if (expr.kind !== 'call' || !TRUNCS.has(expr.name)) return null
  const [first, second] = expr.args
  const [unit, of] = unitIn(first) !== null ? [unitIn(first), second] : [unitIn(second), first]
  const longest = LONGEST[part]
  return unit === null || longest === undefined || !SPANS.includes(unit) || SPANS.indexOf(unit) > SPANS.indexOf(longest) ? null : (of ?? 'own day')
}
/** `date_trunc('month')`, of the day by which a number counts. */
export const isOwnSpan = (expr: AskedExpr): expr is Extract<AskedExpr, { kind: 'call' }> => expr.kind === 'call' && TRUNCS.has(expr.name) && expr.args.length === 1 && unitIn(expr.args[0]) !== null
/** The last one of each: a comparison with a number that is none of them finds nothing, or everything. */
const LAST_PART: Readonly<Record<string, number>> = { quarter_of: 4, month_of: 12, day_of: 31, weekday_of: 7 }
const WEEKDAYS = 'weekday(…) counts from Monday, which is 1, to Sunday, which is 7'
/** Their first day is a Sunday or a Monday, and it is 0 or 1, as the maker of each database likes. */
const OTHER_WEEKDAYS = new Set(['dow', 'dayofweek'])
const SAME_CASE = new Set(['lower', 'upper', 'trim', 'btrim', 'ltrim', 'rtrim', 'lcase', 'ucase', 'initcap'])
/** TRUE and FALSE, as people write them too. */
const YES_NO: ReadonlyMap<string, boolean> = new Map([['true', true], ['yes', true], ['1', true], ['false', false], ['no', false], ['0', false]])
/** So many days are named to whoever did not say which one is meant. */
const MOST_DAYS = 6
const DIFFERENCES = new Set(['days_between', 'datediff', 'date_diff', 'timestampdiff'])
/** Between two times. `hours_between` is the minutes of 60 each, so that an hour and a half is 1.5. */
/** What makes another text out of one. */
const MAKES_TEXT = new Set(['replace', 'regexp_replace', 'translate', 'lpad', 'rpad', 'left', 'right', 'substring', 'substr', 'mid', 'concat', 'split_part', 'format', 'to_char'])
/** As spreadsheets and other databases call it. They count the first day too, or only leave out the weekends. */
/** What other programs call it. */
export const LIKE_WORKING_DAYS: ReadonlySet<string> = new Set(['networkdays', 'networkdays_intl', 'workdays_between', 'business_days_between', 'businessdays_between', 'weekdays_between', 'workday_diff', 'business_days', 'workdays', 'bus_days', 'working_day_of'])
const TIMES_BETWEEN = new Set(['minutes_between', 'hours_between'])
const isMinute = (expr: AskedExpr | undefined): boolean => (expr?.kind === 'text' ? /^(?:mi|minutes?)$/i.test(expr.value) : expr?.kind === 'name' && expr.table === null && /^(?:mi|minutes?)$/i.test(expr.name))
const TREE_OP: Readonly<Record<CompareSign, CompareOp>> = { '=': '==', '<>': '!=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }
const TURNED: Readonly<Record<CompareSign, CompareSign>> = { '=': '=', '<>': '<>', '<': '>', '<=': '>=', '>': '<', '>=': '<=' }

export const text = (value: string, { from, to }: Spot): Expr => ({ kind: 'literal', type: 'text', value, from, to })
export const day = (value: string, { from, to }: Spot): Expr => ({ kind: 'literal', type: 'date', value, from, to })
export const number = (value: string, { from, to }: Spot): Expr => ({ kind: 'literal', type: value.includes('.') ? 'decimal' : 'whole', value, from, to })
export const call = (name: string, args: Expr[], { from, to }: Spot): Expr => ({ kind: 'call', name, args, from, to })
export const both = (parts: readonly Expr[]): Expr | null => (parts.length === 0 ? null : parts.reduce((left, right) => ({ kind: 'logic', op: 'and', left, right, from: left.from, to: right.to })))
export const not = (of: Expr): Expr => ({ kind: 'not', of, from: of.from, to: of.to })
export const compare = (op: CompareOp, left: Expr, right: Expr, { from, to }: Spot): Expr => ({ kind: 'compare', op, left, right, from, to })
/** In halves, and not one around the other: of 45 names in a list the last one stood inside of 44 brackets, and the reader of the statement gave up at the number 40 or so, while 200 are allowed (#2481). */
const either = (parts: readonly Expr[]): Expr => {
  if (parts.length === 1) return parts[0]!
  const half = Math.ceil(parts.length / 2)
  const [left, right] = [either(parts.slice(0, half)), either(parts.slice(half))]
  return { kind: 'logic', op: 'or', left, right, from: left.from, to: right.to }
}

type HasHolders = Pick<Scope, 'used' | 'joins' | 'askable'>
/**
 * Where the currency or the unit of each row stands. One of another table, `order.currency`, is known only where that table stands in the query,
 * joined to this one, and where a row leads to one of it in one way: otherwise it means no column, and nothing is added up.
 */
function holderOf(holder: string, used: UsedTable, { used: all, joins, askable }: HasHolders): string {
  const [name, field] = holder.split('.') as [string, string?]
  if (field === undefined) return `${used.as}.${holder}`
  const isOfRow = (one: UsedTable): boolean => {
    const [mine, theirs] = [joins.get(used), joins.get(one)]
    return (mine?.other === one && !mine.isManyOther) || (theirs?.other === used && !theirs.isManyOwn)
  }
  const there = all.filter(({ table }) => table.id.replaceAll('-', '_') === name && Object.hasOwn(table.fields, field))
  const ways = askable.links.filter(({ from, to }) => there.some(({ table: { id } }) => (from.table === used.table.id && to.table === id) || (to.table === used.table.id && from.table === id)))
  return there.length === 1 && ways.length === 1 && isOfRow(there[0]!) ? `${there[0]!.as}.${field}` : `${used.as}.${holder}`
}

export const typeOf = (field: ObjectField, used: UsedTable, scope: HasHolders): RowType | null => {
  const called = field.title ?? Object.entries(used.table.fields).find(([, one]) => one === field)?.[0] ?? ''
  const measure = unitOfField(field, called, (holder) => holderOf(holder, used, scope))
  if (field.type === 'integer') return { is: 'number', isWhole: true, money: null, tax: null, measure }
  if (field.type === 'boolean') return { is: 'flag' }
  if (field.type !== 'string') return null
  if (field.format === 'date' || field.format === 'date-time') return { is: 'day' }
  if (field.format !== 'decimal') return { is: 'text' }
  const money = field.currency !== undefined ? { currency: field.currency, holder: null } : field.currency_field !== undefined ? { currency: null, holder: holderOf(field.currency_field, used, scope) } : null
  const rate = rateOf(field, used.table.fields, (name) => `${used.as}.${name}`)
  return { is: 'number', isWhole: false, money, tax: taxOfField(field, used.as, called), measure, ...(rate !== null && { rate }) }
}

export interface PeriodUsed extends Days {
  words: string
  /** The column with the day, such as `t0.order_day`. */
  field: string
}

/** The numbers of the company that count the rows of a table, each row once. Those that nobody may ask here are none of them. */
export const numbersOfRows = ({ numbers, overThings }: Askable, { id }: AskableTable): Array<AskableNumber | AskableAcross> =>
  [...numbers, ...(overThings?.numbers ?? []).filter(({ number }) => number !== null)].filter(({ table, written }) => table === id && written.formula === 'count()')
/** The one that counts the rows of a table of this query, all of them if there is one. */
export function countOf({ askable, used }: Scope): { name: string; table: string } | null {
  const of = used.flatMap(({ table }) => numbersOfRows(askable, table).map(({ name, written }) => ({ name, table: table.id, where: written.where })))
  return of.find(({ where }) => where === null) ?? of[0] ?? null
}

const BY_YEAR = "Lines cannot be split by the business year. Ask for each one as a column of its own: turnover FILTER (WHERE during('this business year')) AS this_year, turnover FILTER (WHERE during('last business year')) AS last_year. Or choose one and split it by month: WHERE during('this business year') GROUP BY date_trunc('month', order_day)."

/** The words of the map on which its days rest, when a question asks for a business year, and those by which it counts working days. */
export function wordsUsed(of: ReadonlyArray<Pick<Rows, 'words' | 'workingDays'>>, numbers: Iterable<{ days?: ReadonlyArray<SaidDays | null> }>): { words?: string[]; days?: Array<SaidDays | null> } {
  const words = [...new Set(of.flatMap((one) => [...one.words]))]
  const days = new Map([...of.flatMap(({ workingDays }) => [...workingDays]), ...[...numbers].flatMap((one) => one.days ?? [])].map((one) => [one?.id, one]))
  return { ...(words.length > 0 && { words }), ...(days.size > 0 && { days: [...days.values()] }) }
}

/** The ids of all words of the map on which a question rests, for the record. */
export const wordsBehind = ({ words = [], days = [] }: { words?: readonly string[]; days?: ReadonlyArray<SaidDays | null> }): string[] => [...new Set([...words, ...days.flatMap((one) => one?.id ?? [])])]

export class Rows {
  /** The days that words stand for, so that an answer can name them. */
  readonly periods: PeriodUsed[] = []
  /** The words of the map that say when the business year begins, as far as days rest on them. */
  readonly words = new Set<string>()
  /** The words of the map that say which days are working days, as far as something is counted by them. Null: nobody has said it. */
  readonly workingDays = new Set<SaidDays | null>()

  readonly scope: Scope
  private readonly today: () => string
  private readonly dayOfNumbers: () => UsedColumn | null

  /** `dayOfNumbers`: the day column of the numbers that are asked for, when they have the same one. */
  constructor(scope: Scope, today: () => string, dayOfNumbers: () => UsedColumn | null) {
    this.scope = scope
    this.today = today
    this.dayOfNumbers = dayOfNumbers
  }

  fail(code: QueryCode, message: string, { from, to }: Spot): never {
    throw new QueryError(code, message, from, to)
  }

  condition(expr: AskedExpr): Expr {
    const { from, to } = expr
    switch (expr.kind) {
      case 'logic': {
        const never = expr.op === 'and' ? neverThere(expr) : null
        if (never !== null) this.fail('not_allowed', never, expr)
        return { kind: 'logic', op: expr.op, left: this.condition(expr.left), right: this.condition(expr.right), from, to }
      }
      case 'not': return not(this.condition(expr.of))
      case 'flag': return { kind: 'literal', type: 'boolean', value: expr.value, from, to }
      case 'compare': return this.compared(expr.op, expr.left, expr.right, expr)
      case 'between': return both([this.compared('>=', expr.of, expr.low, expr), this.compared('<=', expr.of, expr.high, expr)])!
      case 'in': return either(expr.values.map((value) => this.compared('=', expr.of, value, expr)))
      case 'missing': return call('is_missing', [this.bare(expr.of, 'IS NULL')], expr)
      case 'like': return this.like(expr)
      case 'name': {
        const value = this.value(expr)
        if (value.type.is !== 'flag') this.fail('wrong_type', `"${expr.name}" alone is no condition. Compare it with a value.`, expr)
        return value.expr
      }
      case 'call': return this.called(expr)
      case 'rows': return this.fail('not_allowed', `EXISTS and IN (SELECT …) stand in WHERE, with AND before and behind them, and never inside of OR, CASE, FILTER or ON. NOT EXISTS is true for a row whose column is empty too, so it needs no OR for these.${this.besideFilter()}`, expr)
      default: return this.fail('wrong_type', 'A condition has to stand here, such as region = \'DE\'.', expr)
    }
  }

  /** A share of the rows that have another row: only a number of the company takes EXISTS behind it. */
  private besideFilter(): string {
    // who counts rows is told the number that counts them, and not one that adds up something else
    const name = (countOf(this.scope) ?? this.scope.askable.numbers.find(({ table }) => this.scope.used.some((used) => used.table.id === table)))?.name
    return name === undefined ? '' : ` Only a number of the company takes it in its FILTER: ${name} FILTER (WHERE EXISTS (…)) / ${name}.`
  }

  private called(expr: Extract<AskedExpr, { kind: 'call' }>): Expr {
    const { name, args } = expr
    switch (name) {
      case 'during': return this.during(expr)
      case 'is_missing': if (args.length === 1) return call('is_missing', [this.bare(args[0]!, 'is_missing')], expr); break
      case 'one_of': if (args.length > 1) return either(args.slice(1).map((value) => this.compared('=', args[0]!, value, expr))); break
      case 'contains':
      case 'starts_with':
      case 'startswith': {
        const [of, part] = args
        if (args.length === 2 && part!.kind === 'text' && part.value.trim() !== '') return this.holds(name === 'contains' ? 'holds_word' : 'begins_word', of!, part.value, expr)
        break
      }
    }
    if (['sum', 'avg', 'count', 'min', 'max', 'median', 'percentile'].includes(name)) this.fail('not_allowed', `"${name}" goes through many rows, and WHERE looks at one of them. Put it into HAVING.`, expr)
    return this.fail('unknown_function', `"${name}" is no condition. Beside comparisons there are IN, BETWEEN, LIKE, IS NULL and during(column, 'last month').`, expr)
  }

  /** `during(order_day, 'last month', 'last month, a year before')`: one of these spans. Without a column it is the day of the number. */
  private during(expr: Extract<AskedExpr, { kind: 'call' }>): Expr {
    const { args } = expr
    const isNamed = args[0] !== undefined && args[0].kind !== 'text'
    const column = isNamed ? this.dayOfDuring(args) : (this.dayOfNumbers() ?? this.fail('wrong_arguments', `Say which column holds the day: ${this.daysHere(args[0])}.`, expr))
    const spans = args.slice(isNamed ? 1 : 0)
    if (spans.length === 0) this.fail('wrong_arguments', 'Say which days: during(order_day, \'last month\').', expr)
    return either(spans.map((span) => this.within(column, this.daysOf(span, column.path), span)))
  }
  /** The column of `during(order_day, '2026')`. In `during(turnover, '2026')` a number stands there, which goes by a day of its own: a small model that only hears of a column that is not there looks for another one, for more than a minute. */
  dayOfDuring([of, span]: readonly AskedExpr[]): UsedColumn {
    const number = of!.kind === 'name' && this.scope.columnIfAny(of!.table, of!.name, of!) === null ? this.scope.numberInPlace(of!.table, of!.name, of!) : null
    if (number === null) return this.dayColumn(of!)
    const hasDay = 'number' in number ? number.number?.parts.every(({ day }) => day !== null) === true : number.day !== null
    return this.fail('not_allowed', `"${number.name}" is a number of the company and no day.${hasDay ? ` It goes by a day of its own: write during(${this.wordsOf(span)}), and leave its name out.` : ` Say which column holds the day: ${this.daysHere(span)}.`}`, of!)
  }
  private wordsOf(span: AskedExpr | undefined): string {
    return `'${span?.kind === 'text' ? startOf(span.value, 60).replaceAll("'", "''") : 'last month'}'`
  }
  /** `during(order.ordered_on, '2025')`, for each day by which the company counts what is asked here. Of a table that no number goes by, every day: whoever hears only of the day on which a machine was bought counts the invoices by it. */
  private daysHere(span: AskedExpr | undefined): string {
    const { numbers, overThings } = this.scope.askable
    const counted = [...numbers.map(({ table, day }) => ({ table, day })), ...(overThings?.numbers ?? []).flatMap(({ number }) => (number?.parts ?? []).map(({ day }) => ({ table: day?.object, day: day?.field ?? null })))]
    const days = this.scope.used.flatMap((used) => {
      const { id, fields } = used.table
      const own = counted.flatMap(({ table, day }) => (table === id && day !== null ? [day] : []))
      const all = own.length > 0 ? own : Object.keys(fields).filter((name) => rightsOf(fields[name]!).length > 0 && typeOf(fields[name]!, used, this.scope)?.is === 'day')
      return [...new Set(all)].map((name) => `${used.called}.${name}`)
    })
    return (days.length === 0 ? ['order_day'] : days.slice(0, MOST_DAYS)).map((one) => `during(${one}, ${this.wordsOf(span)})`).join(' or ')
  }
  /** The days that stand there in words, for the day in this place. */
  daysOf(span: AskedExpr, path: string): Days {
    if (span.kind !== 'text') return this.fail('wrong_arguments', `Days stand in quotes. There are ${PERIOD_HELP}`, span)
    const days = this.daysIn(span.value, span) ?? this.fail('bad_date', `Nobody knows which days "${startOf(span.value, 60)}" are. There are ${PERIOD_HELP}`, span)
    if (!this.periods.some(({ words, field }) => words === span.value && field === path)) this.periods.push({ words: span.value, field: path, ...days })
    return days
  }
  /** Null: these words name no days. A business year of which nobody knows the days is a mistake of its own. */
  daysIn(words: string, spot: Spot): Days | null {
    const { businessYears = [] } = this.scope.askable
    const days = periodOf(words, this.today(), yearOf(businessYears))
    if (days === null) { const why = whyNoYear(words, this.today(), businessYears); if (why !== null) this.fail('bad_date', why, spot) }
    else if (isOfBusinessYear(words)) for (const { id } of businessYears) this.words.add(id)
    return days
  }
  private within(column: UsedColumn, { from, to }: Days, spot: Spot): Expr {
    const own = refTo(column, spot)
    return from === to ? compare('==', own, day(from, spot), spot) : both([compare('>=', own, day(from, spot), spot), compare('<=', own, day(to, spot), spot)])!
  }

  /** `part`: what is taken of the day. */
  dayColumn(expr: AskedExpr, part?: string): UsedColumn {
    const inside = part === undefined ? null : insideOfSpan(expr, part)
    if (inside !== null && inside !== 'own day') return this.dayColumn(inside, part)
    const of = expr.kind === 'call' && expr.name === 'date' && expr.args.length === 1 ? expr.args[0]! : expr
    if (of.kind !== 'name') return this.fail('wrong_arguments', 'The name of a column with a day has to stand here.', of)
    const column = this.scope.column(of.table, of.name, of)
    if (typeOf(column.field, column.used, this.scope)?.is !== 'day') this.fail('wrong_type', `"${column.name}" holds no day.`, of)
    return column
  }

  /** A column alone. */
  private bare(expr: AskedExpr, what: string): Expr {
    if (expr.kind !== 'name') return this.fail('wrong_arguments', `${what} asks about one column.`, expr)
    return refTo(this.scope.column(expr.table, expr.name, expr), expr)
  }

  private like({ of, pattern, from, to }: Extract<AskedExpr, { kind: 'like' }>): Expr {
    const spot = { from, to }
    const [, begin, inside, end] = /^(%?)([^%]*)(%?)$/s.exec(pattern) ?? []
    if (inside === undefined || inside.includes('_')) return this.fail('bad_pattern', 'LIKE knows a beginning (\'Mu%\') and a part (\'%ler%\'), and no other pattern.', spot)
    if (inside.trim() === '') { const missing = call('is_missing', [this.textIn(of).expr], spot); return begin === '' && end === '' ? missing : not(missing) }
    if (begin === '' && end === '') return this.compared('=', { kind: 'call', name: 'lower', args: [of], isDistinct: false, only: null, from: of.from, to: of.to }, { kind: 'text', value: inside, ...spot }, spot)
    if (begin !== '' && end === '') this.fail('bad_pattern', `An end cannot be asked for alone. Write '%${startOf(inside, 40)}%' for a part.`, spot)
    return this.holds(begin === '' ? 'begins_word' : 'holds_word', of, inside, spot)
  }
  /** Big and small letters are the same here: who asks for a part of a name does not know how it is written. */
  private holds(how: 'begins_word' | 'holds_word', of: AskedExpr, part: string, { from, to }: Spot): Expr {
    return call(how, [this.textIn(of).expr, text(part, { from, to })], { from, to })
  }
  private textIn(of: AskedExpr): RowValue {
    const value = this.value(of)
    return value.type.is === 'text' ? value : this.fail('wrong_type', 'Only a text has a beginning and parts.', of)
  }

  /** `days_between(o.sent_on, o.sent_on) <= 14` holds for every row, and looks like the condition that was asked for. */
  private notItself(one: AskedExpr, other: AskedExpr, spot: Spot): void {
    const [a, b] = [one, other].map((side) => (side.kind === 'name' ? this.scope.columnIfAny(side.table, side.name, side) : null))
    if (a && b && a.path === b.path) this.fail('wrong_arguments', `Here "${a.name}" is held against itself, which says nothing about any row. Write the other column that is meant. When it is one of another table, bring this table along with JOIN.`, spot)
  }
  compared(op: CompareSign, left: AskedExpr, right: AskedExpr, spot: Spot): Expr {
    this.notItself(left, right, spot)
    if (left.kind === 'nothing' || right.kind === 'nothing') this.fail('wrong_type', 'Nothing is equal to NULL. Write IS NULL or IS NOT NULL.', spot)
    const [a, b] = [this.constant(left), this.constant(right)]
    if (a !== null && b !== null) return this.known(op, a, b, spot)
    return a !== null ? this.withValue(TURNED[op], right, left, spot) : b !== null ? this.withValue(op, left, right, spot) : this.twoColumns(op, left, right, spot)
  }

  /** What stands there without a column. A text can still be a day. */
  private constant(expr: AskedExpr): string | number | boolean | null {
    if (expr.kind === 'text') return expr.value
    if (expr.kind === 'number') return Number(expr.value)
    if (expr.kind === 'flag') return expr.value
    return dayIn(expr, this.today(), false)
  }
  /** `1 = 1`: some programs begin their conditions with it. */
  private known(op: CompareSign, a: string | number | boolean, b: string | number | boolean, spot: Spot): Expr {
    if (typeof a !== typeof b) this.fail('wrong_type', 'These two values can never be compared.', spot)
    const value = { '=': a === b, '<>': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b }[op]
    return { kind: 'literal', type: 'boolean', value, from: spot.from, to: spot.to }
  }

  private withValue(op: CompareSign, of: AskedExpr, given: AskedExpr, spot: Spot): Expr {
    const trunc = this.beginOf(of)
    if (trunc) return this.withBegin(op, trunc, given, spot)
    const value = this.value(of)
    switch (value.type.is) {
      case 'day': {
        const wanted = dayIn(given, this.today(), true)
        return wanted === null ? this.fail('wrong_type', 'A day has to stand beside a column that holds a day: \'2026-03-31\'.', given) : compare(TREE_OP[op], value.expr, day(wanted, given), spot)
      }
      case 'flag': {
        const isYes = given.kind === 'flag' ? given.value : given.kind === 'number' || given.kind === 'text' ? (YES_NO.get(given.value.trim().toLowerCase()) ?? null) : null
        if (isYes === null || (op !== '=' && op !== '<>')) return this.fail('wrong_type', 'This column says yes or no. Compare it with TRUE or FALSE.', given)
        return isYes === (op === '=') ? value.expr : not(value.expr)
      }
      case 'number': return this.withNumber(op, value, given, spot)
      default: return this.withText(op, value, given, spot)
    }
  }

  private withNumber(op: CompareSign, value: RowValue, given: AskedExpr, spot: Spot): Expr {
    const { column } = value
    const words = given.kind === 'text' && column ? this.valuesOf(column, given.value, given) : null
    if (words) return this.oneOf(op, value, words.map((one) => number(String(one), given)), spot)
    const part = value.expr.kind === 'call' ? LAST_PART[value.expr.name] : undefined
    const digits = given.kind === 'number' ? given.value : given.kind === 'text' && /^-?\d{1,18}(?:\.\d{1,9})?$/.test(given.value.trim()) ? given.value.trim() : null
    if (part !== undefined && (digits === null || Number(digits) < 1 || Number(digits) > part)) return this.fail('never_equal', `${part === 7 ? WEEKDAYS : `This counts from 1 to ${part}`}. Write one of these numbers beside it.`, given)
    if (digits === null) return this.fail('wrong_type', `${column ? `"${column.name}"` : 'This'} is a number. Write a number beside it, without quotes.`, given)
    if (value.type.is === 'number' && value.type.money?.currency === null) this.oneCurrency(value.type.money, given)
    const measure = value.type.is === 'number' ? unitWith(value.type.measure, this.fixed) : null
    if (isOpenUnit(measure) && Number(digits) !== 0) this.fail('wrong_unit', `${openUnit(measure)} ${howToChoose(this.scope.used, measure.holder, true)}`, given)
    // year(order_day) = 2026: the days of that year, which an index finds
    if (value.expr.kind === 'call' && value.expr.name === 'year_of' && op === '=' && /^\d{4}$/.test(digits) && digits !== '0000') {
      const own = value.expr.args[0]!
      return both([compare('>=', own, day(`${digits}-01-01`, given), spot), compare('<=', own, day(`${digits}-12-31`, given), spot)])!
    }
    if (column?.field.type === 'integer' && column.field.enum && op === '=' && !column.field.enum.includes(Number(digits))) this.fail('never_equal', `"${column.name}" has only these values: ${listOf(column.field.enum.map(String))}.`, given)
    return compare(TREE_OP[op], value.expr, number(digits, given), spot)
  }

  /** Two currencies are never compared. Its own table says which column names the currency. */
  private oneCurrency({ holder }: Money, spot: Spot): void {
    if (holder !== null && !this.fixed.has(holder)) this.fail('wrong_currency', `These amounts are in the currency that "${nameIn(holder)}" names in each row. Say which one is meant: ${nameIn(holder)} = 'EUR' AND ….`, spot)
  }
  /** The columns that have one text in every row that counts. */
  fixed: ReadonlyMap<string, string> = new Map()

  private withText(op: CompareSign, value: RowValue, given: AskedExpr, spot: Spot): Expr {
    if (op !== '=' && op !== '<>') return this.fail('wrong_type', 'Texts are equal or not. Nobody asks which one is greater.', spot)
    if (given.kind !== 'text' && given.kind !== 'number') return this.fail('wrong_type', 'A text has to stand beside this column.', given)
    const wanted = given.value
    if (wanted.trim() === '') { const missing = call('is_missing', [value.expr], spot); return op === '=' ? missing : not(missing) }
    const known = value.column ? this.valuesOf(value.column, wanted, given) : null
    if (known) return this.oneOf(op, value, known.map((one) => text(String(one), given)), spot)
    if (value.isAnyCase) {
      // a source whose texts are as long as they are, such as PostgreSQL, takes "Ulm " for another town than "Ulm"
      const ways = value.isTrimmed ? [wanted.trim(), `${wanted.trim()} `, ` ${wanted.trim()}`] : [wanted]
      const same = ways.map((one) => call('same_word', [value.expr, text(one, given)], spot)).reduce((left, right) => ({ kind: 'logic', op: 'or', left, right, from: spot.from, to: spot.to }))
      return op === '=' ? same : not(same)
    }
    return compare(TREE_OP[op], value.expr, text(wanted, given), spot)
  }
  private oneOf(op: CompareSign, { expr }: RowValue, values: Expr[], spot: Spot): Expr {
    if (op !== '=' && op !== '<>') {
      if (values.length > 1) this.fail('wrong_type', 'These are several values, and only one can be the greater one.', spot)
      return compare(TREE_OP[op], expr, values[0]!, spot)
    }
    const fits = values.length === 1 ? compare('==', expr, values[0]!, spot) : call('one_of', [expr, ...values], spot)
    return op === '=' ? fits : values.length === 1 ? compare('!=', expr, values[0]!, spot) : not(fits)
  }

  /** The values of a column that a word of people stands for, in the way in which the column writes them. Null: any value is possible, and this is one. */
  private valuesOf({ field, name }: UsedColumn, wanted: string, spot: Spot): ReadonlyArray<string | number> | null {
    if (field.type !== 'string' && field.type !== 'integer') return null
    const same = sameWord(wanted)
    const all: ReadonlyArray<string | number> = [...(field.enum ?? []), ...(field.examples ?? [])]
    const exact = all.find((one) => String(one) === wanted) ?? all.find((one) => sameWord(String(one)) === same)
    if (exact !== undefined) return [exact]
    const word = field.value_words?.find((one) => sameWord(one.word) === same)
    if (word) return word.values
    if (field.type === 'string' && field.enum) {
      const words = field.value_words?.map((one) => one.word) ?? []
      return this.fail('never_equal', `"${name}" never has this value. It has ${listOf(field.enum)}${words.length > 0 ? `, and people also say ${listOf(words)}` : ''}.`, spot)
    }
    return null
  }

  private twoColumns(op: CompareSign, left: AskedExpr, right: AskedExpr, spot: Spot): Expr {
    if (this.beginOf(left) || this.beginOf(right)) this.fail('not_allowed', 'date_trunc is compared with a fixed day here. For days in words write during(column, \'last month\').', spot)
    const [a, b] = [this.value(left), this.value(right)]
    if (a.type.is !== b.type.is) this.fail('wrong_type', 'These two hold different things, so they can never be compared.', spot)
    if (a.type.is === 'text' && op !== '=' && op !== '<>') this.fail('wrong_type', 'Texts are equal or not. Nobody asks which one is greater.', spot)
    if (a.type.is === 'flag' && op !== '=' && op !== '<>') this.fail('wrong_type', 'Yes and no are equal or not.', spot)
    if (a.type.is === 'number' && b.type.is === 'number') { this.sameMoney(a.type.money, b.type.money, spot); this.scope.tax('compare', a.type.tax, b.type.tax, spot); this.scope.unit('compare', this.inUnits(a), this.inUnits(b), spot, true) }
    return compare(TREE_OP[op], a.expr, b.expr, spot)
  }
  /** What its unit is, with the conditions that hold in every row. */
  private inUnits({ type, expr }: RowValue): UnitSide { return type.is === 'number' ? { unit: unitWith(type.measure, this.fixed), expr, isMoney: type.money !== null } : { unit: null, expr, isMoney: false } }
  /** The money of both, or a sentence about two currencies. An amount beside a plain number stays one. */
  private sameMoney(a: Money | null, b: Money | null, spot: Spot): Money | null {
    if (!a || !b) return a ?? b
    if (a.currency === null ? a.holder !== b.holder : a.currency !== b.currency) this.fail('wrong_currency', 'These amounts are in different currencies, and nothing is converted.', spot)
    return a
  }

  /** `date_trunc('month', order_day)` */
  beginOf(expr: AskedExpr): { unit: PeriodUnit; column: UsedColumn } | null {
    if (expr.kind !== 'call' || !TRUNCS.has(expr.name) || expr.args.length !== 2) return null
    const [first, second] = expr.args
    const [unit, of] = unitIn(first) !== null ? [unitIn(first), second!] : [unitIn(second), first!]
    if (unit === null && [first, second].some((one) => one?.kind === 'text' && isOfBusinessYear(one.value))) this.fail('not_allowed', BY_YEAR, expr)
    if (unit === null) return this.fail('wrong_arguments', 'Write date_trunc(\'month\', order_day), with day, week, month, quarter or year.', expr)
    return { unit, column: this.dayColumn(of) }
  }
  private withBegin(op: CompareSign, { unit, column }: { unit: PeriodUnit; column: UsedColumn }, given: AskedExpr, spot: Spot): Expr {
    const wanted = dayIn(given, this.today(), true)
    const around = wanted === null ? null : unitAround(wanted, unit)
    if (around === null || around.from !== wanted) return this.fail('wrong_type', `The first day of a ${unit} has to stand beside this.`, given)
    const own = refTo(column, spot)
    switch (op) {
      case '=': return this.within(column, around, spot)
      case '<>': return not(this.within(column, around, spot))
      case '>=': return compare('>=', own, day(around.from, given), spot)
      case '>': return compare('>', own, day(around.to, given), spot)
      case '<': return compare('<', own, day(around.from, given), spot)
      default: return compare('<=', own, day(around.to, given), spot)
    }
  }

  /** A value of each row. */
  value(expr: AskedExpr): RowValue {
    const { from, to } = expr
    const plain = (made: Expr, type: RowType): RowValue => ({ type, expr: made, column: null })
    switch (expr.kind) {
      case 'number': return plain(number(expr.value, expr), { is: 'number', isWhole: !expr.value.includes('.'), money: null, tax: null, measure: null })
      case 'name': {
        const column = this.scope.column(expr.table, expr.name, expr)
        const type = typeOf(column.field, column.used, this.scope) ?? this.fail('not_allowed', `"${column.name}" holds several values in one row, and a question compares one.`, expr)
        return { type, expr: refTo(column, expr), column }
      }
      case 'minus': {
        const of = this.numberIn(expr.of)
        return plain({ kind: 'minus', of: of.expr, from, to }, of.type)
      }
      case 'math': return this.worked(expr)
      case 'call': return this.function(expr)
      case 'text': return this.fail('wrong_type', 'A text stands here where a column is needed.', expr)
      case 'all': return this.fail('unexpected', 'Name the columns that you need, and not all of them.', expr)
      case 'case': return this.fail('not_allowed', 'CASE can stand for a group, or inside of sum and count. In a condition write AND and OR.', expr)
      case 'level': return this.fail('not_allowed', `level() says which group a line stands for, in SELECT and GROUP BY. For a condition write inside(${expr.of[0]!.kind === 'name' ? [expr.of[0].table, expr.of[0].name].filter(Boolean).join('.') : 'group.title'}, 'X'): it is true for X and everything below it.`, expr)
      default: return this.fail('wrong_type', 'The name of a column has to stand here.', expr)
    }
  }

  numberIn(expr: AskedExpr): RowValue & { type: Extract<RowType, { is: 'number' }> } {
    const value = this.value(expr)
    if (value.type.is !== 'number') return this.fail('wrong_type', `${value.column ? `"${value.column.name}"` : 'This'} is no number.`, expr)
    return { ...value, type: value.type }
  }

  private worked(expr: Extract<AskedExpr, { kind: 'math' }>): RowValue {
    const { op, from, to } = expr
    // what is divided by zero is empty here, with these words or without them
    const under = op === '/' && expr.right.kind === 'call' && expr.right.name === 'nullif' && expr.right.args.length === 2 && this.isZero(expr.right.args[1]!) ? expr.right.args[0]! : expr.right
    if (op === '-') {
      const days = [expr.left, expr.right].map((side) => this.dayValue(side))
      if (days[0] && days[1]) return { type: { is: 'number', isWhole: true, money: null, tax: null, measure: null }, expr: call('days_between', [days[1], days[0]], expr), column: null }
      if (days[0] || days[1]) this.fail('wrong_type', 'From a column with a day another day can be taken away: shipped_day - order_day. For a day so many days later, compare the difference: shipped_day - order_day > 14.', expr)
    }
    const [left, right] = [this.numberIn(expr.left), this.numberIn(under)]
    const [a, b] = [left.type.money, right.type.money]
    if (op === '*' && a && b) this.fail('wrong_type', 'Two amounts of money are never multiplied.', expr)
    if (op === '/' && b && !a) this.fail('wrong_type', 'A number is never divided by an amount of money.', expr)
    const made = op === '/' ? (a && b ? (this.sameMoney(a, b, expr), null) : a) : op === '*' ? (a ?? b) : this.sameMoney(a, b, expr)
    const [money, rate] = this.changed(op, made, [left, right], [expr.left, under], expr)
    return { type: { is: 'number', isWhole: op !== '/' && left.type.isWhole && right.type.isWhole, money, ...(rate !== null && { rate }), tax: this.scope.tax(op, left.type.tax, right.type.tax, expr, looksLikeRate(left.type.tax === null ? expr.left : under)), measure: this.scope.unit(op, this.inUnits(left), this.inUnits(right), expr, true) }, expr: this.scope.inFull({ kind: 'math', op, left: left.expr, right: right.expr, from, to }), column: null }
  }
  /** With the exchange rate of its row an amount is one in the other currency, and only one way round. */
  private changed(op: '+' | '-' | '*' | '/', money: Money | null, sides: readonly RowValue[], written: readonly AskedExpr[], spot: Spot): [Money | null, RateType | null] {
    const rates = sides.map(({ type }) => (type.is === 'number' ? (type.rate ?? null) : null))
    if (money === null) return [null, rateOfMath(op, rates[0]!, rates[1]!)]
    const at = rates.findIndex((rate) => rate !== null)
    if (at < 0 || (op !== '*' && op !== '/')) return [money, null]
    const of = { ...money, currency: money.currency ?? (money.holder === null ? null : (this.fixed.get(money.holder) ?? null)) }
    const made = changedBy(op, of, rates[at]!)
    if ('to' in made) return [made.to, null]
    return this.fail('wrong_currency', sayWrongRate(made.isWrong, { amount: asWritten(written[1 - at]!), by: asWritten(written[at]!), rate: rates[at]!, of }), spot)
  }
  private isZero(expr: AskedExpr): boolean {
    return expr.kind === 'number' && Number(expr.value) === 0
  }
  /** `working_days_between(ordered_on, shipped_on)`, and behind them the title of a word where the map has more than one kind of working days. */
  private inWorkingDays(expr: Extract<AskedExpr, { kind: 'call' }>): Expr {
    const [first, last, kind, more] = expr.args
    if (!first || !last || more || (kind && kind.kind !== 'text')) return this.fail('wrong_arguments', "Write working_days_between(first_day, last_day). Only where the map has more than one kind of working days, the name of one stands behind them in quotes.", expr)
    this.notItself(first, last, expr)
    const days = [first, last].map((arg) => this.dayValue(arg, true) ?? this.fail('wrong_type', 'A column with a day, or a day, has to stand here.', arg)) as [Expr, Expr]
    const { workingDays = [] } = this.scope.askable
    const named = kind?.kind === 'text' ? kind.value : null
    const counted = daysCounted(workingDays, named)
    if (counted === null) return this.fail('wrong_arguments', whyNoWorkingDays(named, workingDays), kind ?? expr)
    this.workingDays.add(counted.of)
    return workingDaysOf(days, writeWorkingDays(counted.days), expr)
  }
  /** A day of each row or a fixed one, or null when it is something else. */
  private dayValue(expr: AskedExpr, /** A text can only be a day here. */ isWanted = false): Expr | null {
    const fixed = dayIn(expr, this.today(), isWanted)
    if (fixed !== null) return day(fixed, expr)
    if (expr.kind !== 'name' && !(expr.kind === 'call' && expr.name === 'date')) return null
    if (expr.kind === 'call') return refTo(this.dayColumn(expr), expr)
    const column = this.scope.column(expr.table, expr.name, expr)
    return typeOf(column.field, column.used, this.scope)?.is === 'day' ? refTo(column, expr) : null
  }

  /** A column that holds a time, and not only its day. */
  private timeColumn(expr: AskedExpr): Expr {
    if (expr.kind !== 'name') return this.fail('wrong_type', 'The name of a column with a time has to stand here. For days write days_between(first_day, last_day).', expr)
    const column = this.scope.column(expr.table, expr.name, expr)
    if (column.field.type !== 'string' || column.field.format !== 'date-time') return this.fail('wrong_type', `"${expr.name}" holds no time. For days write days_between(first_day, last_day).`, expr)
    return refTo(column, expr)
  }

  private function(expr: Extract<AskedExpr, { kind: 'call' }>): RowValue {
    const { name, args } = expr
    const whole = (made: Expr): RowValue => ({ type: { is: 'number', isWhole: true, money: null, tax: null, measure: null }, expr: made, column: null })
    if (OTHER_WEEKDAYS.has(name) && args.length === 1) return this.fail('not_allowed', `"${name}" begins with another day in each database. ${WEEKDAYS}: write weekday(${args[0]!.kind === 'name' ? args[0]!.name : '…'}), and weekday(…) >= 6 for the weekend.`, expr)
    if (name === 'dayname' || name === 'monthname') return this.fail('not_allowed', `Write a number in place of the name. ${name === 'dayname' ? WEEKDAYS : 'month(…) counts from 1 to 12'}.`, expr)
    if (Object.hasOwn(DAY_PARTS, name) && args.length === 1) return whole(call(DAY_PARTS[name]!, [refTo(this.dayColumn(args[0]!, DAY_PARTS[name]), expr)], expr))
    if (SAME_CASE.has(name) && args.length === 1) {
      const value = this.value(args[0]!)
      if (value.type.is !== 'text') this.fail('wrong_type', `"${name}" takes a text.`, expr)
      return { ...value, isAnyCase: true, ...(name.endsWith('trim') && { isTrimmed: true }) }
    }
    if (name === 'date' && args.length === 1) return { type: { is: 'day' }, expr: refTo(this.dayColumn(args[0]!), expr), column: null }
    if (TIMES_BETWEEN.has(name) || (DIFFERENCES.has(name) && args.length === 3 && (isMinute(args[0]) || isMinute(args[2])))) {
      // date_diff(last, first, minute) of BigQuery
      const isTurned = !TIMES_BETWEEN.has(name) && !isMinute(args[0])
      const times = TIMES_BETWEEN.has(name) ? args : isTurned ? [args[1]!, args[0]!] : args.slice(1)
      if (times.length !== 2) return this.fail('wrong_arguments', `Write ${name}(first_time, last_time).`, expr)
      this.notItself(times[0]!, times[1]!, expr)
      const minutes = call('minutes_between', times.map((arg) => this.timeColumn(arg)), expr)
      if (name !== 'hours_between') return whole(minutes)
      return { type: { is: 'number', isWhole: false, money: null, tax: null, measure: null }, expr: { kind: 'math', op: '/', left: minutes, right: number('60', expr), from: expr.from, to: expr.to }, column: null }
    }
    if (name === WORKING_DAYS) return whole(this.inWorkingDays(expr))
    if (name === DAYS_OF_LINE) return this.fail('not_allowed', ONLY_BEHIND_SELECT, expr)
    if (LIKE_WORKING_DAYS.has(name)) return this.fail('unknown_function', `There is no function "${name}" here. Write working_days_between(first_day, last_day): from Friday to Monday it is 1. The first day does not count, so add 1 where both of them do. How many there are in the time of each line, such as a month, says working_days().`, expr)
    if (DIFFERENCES.has(name)) {
      const unit = args.length === 3 ? (unitIn(args[0]) ?? unitIn(args[2])) : 'day'
      if (args.length < 2 || args.length > 3 || unit !== 'day') return this.fail('wrong_arguments', 'Write days_between(first_day, last_day), and for columns with a time hours_between(first_time, last_time) or minutes_between(first_time, last_time).', expr)
      const two = args.length === 3 ? (unitIn(args[0]) !== null ? args.slice(1) : args.slice(0, 2)) : args
      this.notItself(two[0]!, two[1]!, expr)
      const days = two.map((arg) => this.dayValue(arg, true) ?? this.fail('wrong_type', 'A column with a day, or a day, has to stand here.', arg))
      // datediff(last, first) of MySQL, and date_diff(last, first, day) of BigQuery
      const isTurned = (name === 'datediff' && args.length === 2) || (name === 'date_diff' && unitIn(args[0]) === null)
      return whole(call('days_between', isTurned ? [days[1]!, days[0]!] : days, expr))
    }
    if (name === 'coalesce' || name === 'ifnull' || name === 'nvl' || name === 'isnull') return this.fail('not_allowed', 'An empty value stays empty, and a sum counts it as nothing by itself. Take this function out.', expr)
    if (['sum', 'avg', 'count', 'min', 'max', 'average', 'median', 'percentile'].includes(name)) return this.fail('not_allowed', `"${name}" goes through many rows, and here stands a value of one of them.`, expr)
    if (MAKES_TEXT.has(name)) return this.fail('unknown_function', `There is no function "${name}" here. Ask for the column itself. ${AS_THEY_STAND}`, expr)
    // `EXISTS (SELECT 1 FROM product p WHERE turnover FILTER (WHERE during('2026-12')) > 0)`
    const own = this.scope.numberInPlace(null, name, expr)
    if (own !== null) return this.fail('not_allowed', `"${own.name}" is a number of the company: it is worked out over many rows, and in WHERE and EXISTS stands a value of one of them. To choose lines by it, write GROUP BY … HAVING ${own.name} > 0. Who or what has none in a time is found by its rows: NOT EXISTS (SELECT 1 FROM … WHERE …), with the table of these rows and with their own day in during(…).`, expr)
    return this.fail('unknown_function', `There is no function "${name}" here. For each row there are days_between, working_days_between, hours_between, minutes_between, year, quarter, month, day, weekday, date_trunc, lower and + - * /.`, expr)
  }
}

/** For a sentence that gives a part of a query back. */
function asWritten(expr: AskedExpr): string {
  switch (expr.kind) {
    case 'name': return expr.table === null ? expr.name : `${expr.table}.${expr.name}`
    case 'number': return expr.value
    case 'minus': return `-${asWritten(expr.of)}`
    case 'math': return `${asWritten(expr.left)} ${expr.op} ${asWritten(expr.right)}`
    default: return 'this'
  }
}
const nameIn = (path: string): string => path.slice(path.indexOf('.') + 1)

/** The columns that have one and the same value in every row for which this holds, of whatever type. */
export const onlyOneIn = (expr: Expr | null): string[] => (expr ? allOf(expr) : []).flatMap((part) => (part.kind === 'compare' && part.op === '==' && part.left.kind === 'reference' && part.left.reference.root === 'row' && part.right.kind === 'literal' ? [part.left.reference.path[0]!] : []))
