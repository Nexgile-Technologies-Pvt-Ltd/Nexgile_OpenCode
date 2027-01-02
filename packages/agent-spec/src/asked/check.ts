/**
 * Holds a query of the model against the map of the company: each table, column, function and link of it. What comes out holds no word of the model that
 * could be anything but a value, a title or the name of something that the map knows, and a program writes the query of the database from it.
 */
import { startOf } from '../cut/index.ts'
import { parseDay } from '../expr/dates.ts'
import type { Expr, Share, Spot } from '../expr/tree.ts'
import type { RateType } from '../expr/rates.ts'
import { allOf, type AskedNumber, changedInRow, columnOf, columnsIn, fixedRate, isInWorkingDays, isOpenUnit, openUnit, partsOf, type RateAt, rightsOf, taxOf, type TaxSaid, type UnitOf, unitWith, withRates } from '../meanings/index.ts'
import type { Missing } from '../schema/missing.ts'
import type { Askable, AskableNumber } from './askable.ts'
import { withTablesBeside } from './beside.ts'
import { choiceIn, Choices, joined } from './choice.ts'
import { aboutCents, isKeptInCents, unitOr } from './cents.ts'
import { dayIn } from './days.ts'
import { countsItself, WITHOUT_NONE, withoutNone } from './fewest.ts'
import { parseQuery, type AskedExpr, type AskedQuery, type ParsedQuery } from './parse.ts'
import { misreadIn } from './misread.ts'
import { checkBeside, checkNumbers, insideAll, ofTime } from './numbers.ts'
import { fieldAt, type OverLines, overLinesOf, splitOff } from './over-lines.ts'
import { byValues } from './value-counts.ts'
import { dayPartOf, digitsOf, FUNCTIONS, inUnits, isZero, MEASURES, onlySomeRows, type Outside, partsOfAnd, plainNumber, textsIn, workedOut } from './outside.ts'
import { daysCounted, notesOfWorkingDays, type SaidDays, whyNoWorkingDays, writeWorkingDays } from '../working-days/index.ts'
import { aboutYear } from './business-year.ts'
import { askedByLines, handedOver } from './own-words.ts'
import { QueryError, type QueryCode, type QueryProblem } from './problem.ts'
import { saysRoundAbout } from './round-about.ts'
import { both, call, compare, day, LIKE_WORKING_DAYS, not, onlyOneIn, Rows, typeOf, wordsUsed, type Money, type PeriodUsed } from './rows.ts'
import type { CommonKey } from './things.ts'
import { sameTwice } from './same-twice.ts'
import { listOf, outOfEach, refTo, Scope, wordOf, type JoinedBy, type UsedColumn, type UsedTable } from './scope.ts'
import { historyOf, isOfOneTime } from './histories.ts'
import { atLastDays, sayLastDay } from './standings.ts'
import { byAllDays, changedIn, chosenBy, chosenByNothing, oneCurrency, ofAllDays, sharesOfAllDays, slipsIn, sortedAlone } from './slips.ts'
import { sumOfCases } from './sum-of-cases.ts'
import { columnsAsked, withNamesInHaving, withNamesInItems, withOneMeaning, withoutDoubleSums, withOwnCounts } from './sums.ts'
import { neverThere, standsInSeveral } from './on-another-day.ts'
import { withSumsOfSums } from './of-the-whole.ts'
import { aboutTax, saysTax } from './tax.ts'
import { aboutUnits, type ChosenUnits, howToChoose, inOrderOf, type InOrder, oneUnit, saysUnit, withNamesFor } from './units.ts'
import { inOwnWords } from './in-titles.ts'
import { withTrees } from './inside.ts'
import { lookedIn, ONE_CURRENCY } from './unexplained.ts'
import { columnsNamed, sayUnusual } from './usual.ts'
import { oneOfEach, withoutNumberInFrom, withWays } from './ways.ts'
import { wordsFor } from './words.ts'

export type DayPart = 'year' | 'quarter' | 'month' | 'week' | 'day' | 'quarter_of_year' | 'month_of_year' | 'weekday' | 'day_of_month'
/** What each row has, or each group of rows. */
export type CheckedKey =
  | { kind: 'field'; field: string }
  /** `field`: in a question about numbers over several sources it can be `OWN_DAY`. */
  | { kind: 'part'; part: DayPart; field: string }
  | { kind: 'choice'; cases: Array<{ when: Expr; then: string }>; otherwise: string | null }
  /** A number that is worked out in each row. Never for groups. */
  | { kind: 'number'; expr: Expr }
  /** The main group in which the group of the row lies, or the one of a level below it (`inside.ts`). `fields`: the value of the row itself, of the one above it, and so on. `keys`: their keys, without one where nothing is above. */
  | { kind: 'level'; level: number; fields: string[]; keys: string[] }
export type ColumnKind = 'text' | 'number' | 'whole' | 'flag' | 'time' | DayPart
/** What made a value out of many rows. Sums and counts of several lines can be added up, and nothing else can. */
/** `percentile`: the one in the middle, or the one below which nine of ten lie. No database is asked for it (`value-counts.ts`). */
export type HowMade = 'sum' | 'average' | 'min' | 'max' | 'count' | 'count_different' | 'percentile'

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
  /** Of an amount: whether the tax is in it, where the map says so. */
  tax?: TaxSaid
  /** In what it is counted, where the map says so. `unit` is what people call it, and can be a word of their own. */
  measure?: string
  /** Of a number whose lines have units of their own: the column that names them, such as `t0.uom`. */
  unitFrom?: string
  /** The same of an amount: the column that names the currency of each line, such as `t0.currency`. */
  currencyFrom?: string
  /** It is an exchange rate, which belongs to the amounts of its own row. */
  isRate?: true
  /** In the last step over several sources: a source has already changed this amount with the rate of its row, so it is shown with as many digits as where one source does all of it. */
  isChanged?: true
  /** Of a column that names the unit or the currency of another one in the same answer: what that one has in `unitFrom` or `currencyFrom`. */
  namesFor?: string
  /** The number with one meaning that stands here. */
  number: string | null
  /** The place of a key, or a formula over the functions `sum`, `average`, `min`, `max`, `count` and `count_different`. Once the lines are here it can have `percentile` too. */
  from: { key: number } | { formula: Expr }
  /** What people call its values, where the map has a word for one value alone: `web` for 10. For whoever reads the answer, and never for whoever works on with it. */
  words?: Readonly<Record<string, string>>
  /** It says how something stood on the last day of the time that was asked for, or of the one that each line stands for (`standings.ts`). Then nobody adds the lines up. */
  isLast?: 'of all' | 'of each'
}
export interface CheckedTable {
  /** `t0`, `t1`, … */
  as: string
  id: string
  /** Its rows stay away without taking the others with them. */
  isOptional: boolean
  /** With `isOptional`: it stays away together with the one before it. A line has a row of both, or of neither: `left join (a join b on …) on …`. */
  isWith?: true
  /** The row in which the one before it lies (`inside.ts`). Nobody has named this table, and it stands behind a group of the question. */
  isAbove?: true
  /** Absent for the first one. The columns that are equal, and what else holds then. */
  on: {
    pairs: Array<readonly [own: string, other: string]>
    only: Expr | null
    /** Of a thing that lies in several sources: the two rows belong together when these keys are the same, and `pairs` only names the fields. */
    keys?: { own: CommonKey; other: CommonKey }
    /** With `keys`: each row leads to one of these rows, also when its source has two with the same key. Then one of them counts. */
    isOne?: true
    /** Of a question that may go to several sources: on which side each row of the other one should have a partner, and the link of the map that says so (#2461). */
    finds?: 'own' | 'other'
    link?: string
    missing?: Missing
  } | null
  /** Of its rows with the same key only one counts: the map says which one (`moved_to` and `first_by` of a part of a thing). Each other row is none. */
  once?: CommonKey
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
  /** It only asks since when there are rows of a table, for a number that holds several of them against each other. */
  isFirstDay?: true
  /** It asks for the rates of currencies. The newest one holds until there is another, so a table of them ends nowhere. */
  isOfRates?: true
  /**
   * It asks only for what another question counts too much (`packages/data-across/src/numbers/apart.ts`). A row that has no partner in one of these tables, by their name here, is not in this
   * question, and so it stays in the answer.
   */
  stays?: readonly string[]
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
  used: { numbers: string[]; links: string[]; periods: PeriodUsed[]; partly: string[]; /** The words that say when the business year begins, when days rest on them. */ words?: string[]; /** The words by which working days are counted, when they are. Null among them: nobody has said which days those are. */ days?: Array<SaidDays | null> }
  /** The titles of its numbers that count every day there is, because nothing in it chooses a time. */
  allDays?: string[]
  /** For whoever reads the answer, and for the model. */
  notes: string[]
  /**
   * It asks for numbers that are made of several sources (#2462), and no query of a database can say it. `packages/data-across/src/numbers` works it out. In its formulas a number is
   * `['number', id, place]`, with its place in `asked`. Whoever writes queries refuses such a formula.
   */
  across?: AskedAcross
  /**
   * Its lines say how often each value is there, and only those around these places are needed (`value-counts.ts`): in each group the source may put together what lies between them. `key`: the one with
   * the values. `many`: the column with how often each of them is there. Whoever does not do it gives all lines, and the answer is the same.
   */
  near?: { key: number; places: Array<{ many: number; share: Share }> }
  /** What is worked out of its lines, with `workOnLines` (over-lines.ts). Until then the columns are those that are asked for. Only where `overLines` is given. */
  over?: OverLines
}
export interface AskedAcross {
  /** The same number stands here twice when it is asked for of other days, or of other rows. All of them have the same splits. */
  asked: AskedNumber[]
  /** For each of `keys` its place among the splits, or after the last of them: the own day. */
  places: number[]
  /** Every table that is asked. */
  objects: string[]
}
/** `toAsk`: what its sources are asked for, which is another question where none of them can work it out (`value-counts.ts`). `workOnLines` makes the answer of its lines. */
export type QuestionCheck = { ok: true; question: CheckedQuestion; toAsk: CheckedQuestion } | Refused
type Refused = { ok: false; problems: QueryProblem[] }
/** Before anybody looked at whether its sources can be asked for it. */
export type Checked = { ok: true; question: CheckedQuestion } | Refused

export interface QuestionOptions {
  /** Year-month-day. As a function: by the clock of the first table of the query, or by that of the company when the table names none. */
  today: string | ((zone: string | null) => string)
  /** The most rows of an answer. */
  limit: number
  /** Nobody reads the lines: only how many there are is wanted, or one number out of all of them. So a line can also stand for what may be shown and is no group, such as each order. */
  isCounted?: boolean
  /** What is asked is whether a sum of it means something at all, and over which days is looked at elsewhere. */
  isOfAnyDay?: boolean
  /** Something may be worked out of the lines, and out of so many of them at most: a share of the whole, an average of the months. Whoever asks then goes through `workOnLines`. */
  overLines?: number
  /** Only its form is wanted, and nobody reads its notes. With a thousand examples they took longer than all the rest. */
  isForShape?: boolean
}

/** The tables of a question and those that only choose among its rows. Each `as` is there once. */
export const everyTableOf = ({ tables, chosen = [] }: Pick<CheckedQuestion, 'tables' | 'chosen'>): CheckedTable[] => [...tables, ...chosen.flatMap((one) => one.tables)]

/** A Monday, from which days are counted as numbers. */
export const FIRST_MONDAY = '1900-01-01'
/** The note of a sum that the model wrote by itself begins like this, when the company has it as a number. */
export const OWN_NUMBER = 'The company has a number of its own for this'
/** And this stands in it when the two give different numbers: the one of the company leaves rows out, and the query does not. Without it they count the same. */
export const COUNTS_FEWER = ' It counts only rows with '
const NO_COMPARISON = 'HAVING needs a comparison: HAVING count(*) > 10.'
const CHOOSES_ROWS = 'EXISTS and IN (SELECT …) choose rows, so they stand in WHERE, before GROUP BY. HAVING compares sums and counts.'
const MOST_PROBLEMS = 5
const madeBy = (expr: Expr): HowMade | null => (expr.kind === 'call' && Object.values(FUNCTIONS).includes(expr.name as HowMade) ? (expr.name as HowMade) : null)
const bare = (expr: unknown): string => JSON.stringify(expr, (key, value: unknown) => (key === 'from' || key === 'to' ? undefined : value))
const isSame = (a: unknown, b: unknown): boolean => bare(a) === bare(b)

/** Wherever something is worked out with the rate of a row, the two currencies of this row decide whether it counts (`RATE_IN_ROW`). */
function withRatesOf(at: RateAt, question: CheckedQuestion): CheckedQuestion {
  const expr = (one: Expr): Expr => withRates(one, at)
  return {
    ...question,
    where: question.where && expr(question.where), having: question.having && expr(question.having),
    keys: question.keys.map((key): CheckedKey => (key.kind === 'choice' ? { ...key, cases: key.cases.map(({ when, then }) => ({ when: expr(when), then })) } : key.kind === 'number' ? { ...key, expr: expr(key.expr) } : key)),
    columns: question.columns.map((column) => ('formula' in column.from ? { ...column, from: { formula: expr(column.from.formula) } } : column)),
    order: question.order.map((one) => ('formula' in one.by ? { ...one, by: { formula: expr(one.by.formula) } } : one)),
  }
}

export function checkQuestion(text: string, askable: Askable, options: QuestionOptions): QuestionCheck {
  const found = checkAsked(text, askable, options)
  if (found.ok) {
    const toAsk = orProblem(() => byValues(found.question, askable, options.overLines ?? options.limit))
    return 'problems' in toAsk ? toAsk : { ok: true, question: found.question, toAsk }
  }
  return { ok: false, problems: found.problems.map((problem) => {
    const handed = handedOver.get(problem)
    const parsed = parseQuery(text, { mayChoose: askable.isAcross === true, mayWorkOn: options.overLines !== undefined })
    const whole = handed !== undefined && parsed.ok ? askedByLines(text, parsed.query, handed) : null
    // only what can be asked is handed over
    if (handed === undefined || whole === null || !checkAsked(whole, askable, options).ok) return problem
    return { ...problem, message: `${problem.message.slice(0, -handed.tail.length)}${whole}${handed.ends}${handed.day !== null && whole.includes(handed.day) ? '' : handed.time}` }
  }) }
}
function checkAsked(text: string, askable: Askable, options: QuestionOptions): Checked {
  if (options.overLines === undefined) return checkLines(text, parseQuery(text, { mayChoose: askable.isAcross === true }), askable, options)
  const parsed = parseQuery(text, { mayChoose: askable.isAcross === true, mayWorkOn: true })
  /** By which days of the map `working_days()` counts. */
  const counted = new Map<string | undefined, SaidDays | null>()
  const split = parsed.ok ? orProblem(() => splitOff(withSumsOfSums(parsed.query, columnsAsked(parsed.query, askable)), (expr) => { const { days, of } = daysNamed(expr, askable); counted.set(of?.id, of); return writeWorkingDays(days) })) : null
  if (!parsed.ok || split === null) return checkLines(text, parsed, askable, options)
  if ('problems' in split) return split
  if (split.each === null && split.one === null) return checkLines(text, { ok: true, query: split.query }, askable, options)
  const checked = checkLines(text, { ok: true, query: split.query }, askable, { ...options, limit: options.overLines, ...(split.one !== null && { isCounted: true }) })
  if (!checked.ok) return checked
  const days = [...new Map([...(checked.question.used.days ?? []).map((one) => [one?.id, one] as const), ...counted]).values()]
  const question = counted.size === 0 ? checked.question : { ...checked.question, used: { ...checked.question.used, days } }
  /** What the query chooses that whoever reads the number has to hear of. */
  const left = new Set<string>()
  /** What may not be added up in a query may not be added up by a program either: a price, a code, or the amount of an order that stands there once for each of its lines. */
  const mayAdd = (at: number, isSum: boolean): void => {
    const { from } = question.columns[at]!
    if (!('key' in from)) return
    const key = question.keys[from.key]!
    if (question.isGrouped) {
      const field = key.kind === 'field' ? fieldAt(key.field, question.tables, askable.tables) : undefined
      // the values by which the lines are grouped are never added up (`canBeAdded`), so this is an average of them, or the middle one
      if (field && !rightsOf(field).some((right) => right === 'show' || right === 'add_up')) throw new QueryError('not_allowed', `There is no average of "${question.columns[at]!.title}": its single values may not be shown.`, 0, text.length)
      return
    }
    const item = split.query.items[at]!
    const alone = checkLines(text, { ok: true, query: { ...split.query, items: [{ ...item, as: null, expr: { kind: 'call', name: isSum ? 'sum' : 'avg', args: [item.expr], isDistinct: false, only: null, from: item.from, to: item.to } }], orderBy: [], limit: null } }, askable, { ...options, isOfAnyDay: true })
    if (!alone.ok) { const { code, message, from: begin, to } = alone.problems[0]!; throw new QueryError(code, message, begin, to) }
    for (const note of alone.question.notes) if (note.startsWith(ONE_CURRENCY)) left.add(note)
  }
  const unsaid = new Set<string>()
  const over = orProblem(() => overLinesOf(split, question, askable, options.limit, mayAdd, unsaid))
  if ('problems' in over) return over
  const made = (over.one ?? over.each?.columns ?? []).map(({ column }) => column)
  // what comes out has other names than the columns of the lines
  const ofLines = new Set([...aboutTax(question.columns), ...aboutCents(question.columns)])
  return { ok: true, question: { ...question, notes: [...new Set([...question.notes.filter((note) => !ofLines.has(note)), ...left, ...unsaid, ...notesOfWorkingDays([...counted.values()]), ...sharesOfAllDays(parsed.query, question, askable), ...aboutTax(made), ...aboutCents(made)])], over } }
}
/** `working_days()`, or `working_days('Shop day')` where the map has more than one kind of them. */
function daysNamed(expr: Extract<AskedExpr, { kind: 'call' }>, { workingDays = [] }: Askable): NonNullable<ReturnType<typeof daysCounted>> {
  const [kind, more] = expr.args
  if (more || (kind && kind.kind !== 'text') || expr.isDistinct || expr.only) throw new QueryError('wrong_arguments', "working_days() takes the time of the line by itself: the month by which it is grouped, or the time in WHERE. So write it with nothing between its brackets. Only where the map has more than one kind of working days, the name of one stands there in quotes.", expr.from, expr.to)
  const named = kind?.kind === 'text' ? kind.value : null
  const found = daysCounted(workingDays, named)
  const { from, to } = kind ?? expr
  if (found === null) throw new QueryError('wrong_arguments', whyNoWorkingDays(named, workingDays, 'working_days()'), from, to)
  return found
}
function orProblem<T>(work: () => T): T | Refused {
  try {
    return work()
  } catch (error) {
    if (error instanceof QueryError) return { ok: false, problems: [error.problem] }
    throw error
  }
}

function checkLines(text: string, parsed: ParsedQuery, askable: Askable, options: QuestionOptions): Checked {
  if (!parsed.ok) return { ok: false, problems: [parsed.problem] }
  const slip = chosenByNothing(parsed.query)
  if (slip !== null) return { ok: false, problems: [slip] }
  const { where } = parsed.query
  const never = where === null ? null : neverThere(where)
  if (never !== null) return { ok: false, problems: [new QueryError('not_allowed', never, where!.from, where!.to).problem] }
  const query = withoutDoubleSums(withOneMeaning(withNamesInHaving(withNamesInItems(withoutNumberInFrom(parsed.query, askable), askable)), askable), askable)
  const own = withOwnCounts(text, query, askable)
  const byNumber = own && checkParsed(text, withTablesBeside(own, askable), askable, options)
  // a number that cannot be split or chosen in this way says nothing against the count that somebody wrote
  const asItStands = byNumber?.ok ? byNumber : checkParsed(text, withTablesBeside(query, askable), askable, options)
  const along = asItStands.ok ? [] : withWays(query, askable).map((one) => checkParsed(text, one, askable, options))
  // when nothing but tables or their links was missing, what is wrong with those brought along helps more
  const isTable = (one: Checked): boolean => !one.ok && one.problems.some(({ code }) => code === 'unknown_table' || code === 'unknown_link')
  const held = along.find(({ ok }) => ok) ?? (isTable(asItStands) ? along.find((one) => !isTable(one)) : undefined) ?? asItStands
  if (!held.ok) return held
  const last = options.isOfAnyDay ? { question: held.question, said: [] } : orProblem(() => atLastDays(held.question, (id) => askable.tables.find((table) => table.id === id)))
  if ('problems' in last) return last
  const checked = { ok: true as const, question: { ...last.question, notes: [...held.question.notes, ...last.said.map(sayLastDay)] } }
  const sorted = sortedAlone(query, checked.question, askable, options.overLines !== undefined)
  if (sorted !== null) return { ok: false, problems: [sorted] }
  const ofItself = countsItself(query, checked.question, askable)
  if (ofItself !== null) return { ok: false, problems: [ofItself] }
  const misread = misreadIn(text, query, askable, options.overLines !== undefined)
  if (misread.length > 0) return { ok: false, problems: misread }
  if (options.isForShape) return checked
  const allDays = ofAllDays(checked.question, askable)
  const ofYear = aboutYear(checked.question.used.periods, checked.question.keys.flatMap((key) => (key.kind === 'part' ? [key.part] : [])), checked.question.today, askable.businessYears)
  return { ok: true, question: { ...checked.question, ...(allDays.length > 0 && { allDays }), notes: [...checked.question.notes, ...ofYear, ...notesOfWorkingDays(checked.question.used.days ?? []), ...aboutTax(checked.question.columns), ...aboutCents(checked.question.columns), ...chosenBy(query, checked.question, askable), ...(withoutNone(query, checked.question, askable) === null ? [] : [WITHOUT_NONE]), ...byAllDays(query, checked.question, askable), ...sameTwice(query, checked.question), ...saysRoundAbout(checked.question, askable), ...slipsIn(text, checked.question, askable)] } }
}

function checkParsed(text: string, asked: AskedQuery, askable: Askable, options: QuestionOptions): Checked {
  const query = orProblem(() => withTrees(asked, askable))
  if ('problems' in query) return query
  const overThings = checkNumbers(text, query, askable, options)
  if (overThings) return overThings
  const first = new Check(text, query, askable, options, null).run()
  if (!first.ok) return checkBeside(text, query, askable, options, first)
  if (first.always === null) return first
  // what holds for every number of the query is a condition of its rows, so that an index can help and no group stands there with nothing in it
  return new Check(text, query, askable, options, first.always).run()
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
  /** Where each row has a unit of its own: those that a condition has chosen, by the column that names them. */
  private readonly units = new Map<string, ChosenUnits>()
  private readonly multiplied = new Set<UsedTable>()
  /** Tables with a row for each value of this column, such as names in each language, of which the query takes all. */
  private readonly splitBy = new Map<UsedTable, { name: string; first: string }>()
  /** The tables that only choose among the rows. */
  private readonly choices: Choices
  private keys: CheckedKey[] = []
  /** What the lines are in the order of, where no column shows it. */
  private orderedBy: InOrder[] = []
  private keyColumns: Array<Omit<CheckedColumn, 'title' | 'isOwnTitle'> & { title: string }> = []
  /** Which rows WHERE leaves, for what HAVING says of the first one and the last one of them. */
  private left: Expr | null = null
  private items: Array<{ as: string | null; asked: AskedExpr; made: Outside }> = []
  private fixed: ReadonlyMap<string, string> = new Map()

  constructor(text: string, query: AskedQuery, askable: Askable, options: QuestionOptions, pushed: Expr | null) {
    this.text = text
    this.query = query
    this.options = options
    this.pushed = pushed
    this.scope = new Scope(askable)
    this.scope.isCounted = options.isCounted === true
    this.scope.mayWorkOn = options.overLines !== undefined
    const { today } = options
    this.today = typeof today === 'string' ? () => today : () => today(this.scope.used[0]?.table.zone ?? null)
    this.rows = new Rows(this.scope, this.today, () => this.dayOfNumbers())
    this.choices = new Choices(this.scope, this.today)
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

  run(): Checked & { always: Expr | null } {
    const { query } = this
    const tables = this.attempt(() => this.tables())
    if (tables === null) return { ok: false, problems: this.problems, always: null }
    // "currency = 'EUR' AND amount > 100": the first part says in which currency the second one counts
    this.rows.fixed = textsIn(this.scope, query.where)
    const parts = query.where === null ? [] : partsOfAnd(query.where)
    const where = both(parts.filter((part) => choiceIn(part) === null).map((part) => this.attempt(() => this.rows.condition(part))).filter((one) => one !== null))
    const chosen = parts.map((part) => choiceIn(part)).filter((one) => one !== null).map((one) => this.attempt(() => this.choices.chosen(one))).filter((one) => one !== null)
    this.fixed = this.rows.fixed = new Map([...fixedOf(this.pushed), ...fixedOf(where)])
    this.countSeveral(tables, where)
    const isGrouped = query.isDistinct || query.groupBy.length > 0 || query.having !== null || [...query.items, ...query.orderBy].some(({ expr }) => this.attempt(() => this.isOverRows(expr)) === true)
    if (query.groupBy.length > 0) this.attempt(() => this.groupsOf(query.groupBy))
    const isOpen = query.groupBy.length === 0
    const columns = query.items.map((item) => this.attempt(() => this.column(item, isGrouped, isOpen)))
    if (isGrouped) for (const [key, column] of this.keyColumns.entries()) if (!columns.some((one) => one !== null && 'key' in one.from && one.from.key === key)) columns.push({ ...column, isOwnTitle: false })
    this.left = where
    const having = query.having === null ? null : this.attempt(() => this.having(query.having!))
    const order = query.orderBy.map((one) => this.attempt(() => ({ by: this.orderBy(one.expr, isGrouped, columns), isDescending: one.isDescending })))
    if (query.isDistinct && this.conditions.length > 0) this.attempt(() => this.fail('not_allowed', 'SELECT DISTINCT and sums do not go together. Use GROUP BY.', query.items[0]!))
    this.attempt(() => this.scope.allInFull())
    const always = this.alwaysOfAll()
    if (this.problems.length > 0) return { ok: false, problems: this.problems, always: null }

    const good = columns.filter((one) => one !== null)
    const sorted = order.filter((one) => one !== null)
    // the same question gives the same order each time
    if (sorted.length === 0 && isGrouped) sorted.push(...this.keys.map((_, key) => ({ by: { key }, isDescending: false })))
    this.hints(where)
    const partly = this.onlySomeRows()
    const hidden = [...this.keyColumns, ...this.orderedBy]
    if (isGrouped || chosen.length > 0 || (query.limit !== null && this.isAmount(inOrderOf([...good, ...hidden], sorted)))) this.countedMore(chosen)
    return {
      ok: true, always,
      question: withRatesOf(this.scope.ratesAt, {
        tables, where: both([where, this.pushed].filter((one) => one !== null)), ...(chosen.length > 0 && { chosen }), keys: this.keys, isGrouped, columns: withNamesFor(good, this.keys), having, order: sorted, limit: Math.min(query.limit ?? this.options.limit, this.options.limit), today: this.today(),
        used: { numbers: [...this.numbers].map(({ id }) => id), links: [...new Set([...[...this.scope.joins.values()].map(({ link }) => link.id), ...this.choices.links()])], periods: [...this.rows.periods, ...this.choices.periods], partly, ...wordsUsed([this.rows, this.choices], this.numbers) },
        notes: [...this.notes, ...[...this.units.values()].flatMap(oneUnit), ...this.scope.unsaid, ...aboutUnits({ columns: good, keys: this.keys, order: sorted }, hidden, this.scope.used)],
      }),
    }
  }

  /** Who counts without a number of the company hears what these numbers leave out: of the rows that are counted, and of those that are looked for. */
  private countedMore(chosen: readonly CheckedChoice[]): void {
    if (this.numbers.size > 0) return
    const looked = new Set(lookedIn(this.scope.askable, chosen, this.scope.used.map(({ table }) => table)))
    const tables = new Set([...this.scope.used.slice(0, 1), ...this.countedBeside(), ...this.choices.used().filter(({ table }) => looked.has(table.id))].map(({ table }) => table))
    for (const note of sayUnusual(this.scope.askable, [...tables], this.text)) this.notes.add(note)
  }

  /** "The largest order of 2026" can be one of a test customer, and no number of the company has it. Nobody asks for the largest number of an order. */
  private isAmount(first: InOrder | undefined): boolean {
    if (first?.kind !== 'number' && first?.kind !== 'whole') return false
    const key = 'key' in first.from ? this.keys[first.from.key] : undefined
    return !(key?.kind === 'field' && this.scope.used.some(({ as, table }) => table.key.some((field) => `${as}.${field}` === key.field)))
  }

  /** What is counted though FROM does not begin with it: `count(distinct c.customer_no)`, and the customers that HAVING leaves of their parcels. */
  private countedBeside(): UsedTable[] {
    const { items, groupBy, having } = this.query
    const tableOf = (expr: AskedExpr | undefined): UsedTable[] => { const column = expr?.kind === 'name' ? this.scope.columnIfAny(expr.table, expr.name, expr) : null; return column ? [column.used] : [] }
    const counted = items.flatMap(({ expr }) => (expr.kind === 'call' && expr.name === 'count' && expr.isDistinct ? tableOf(expr.args[0]) : []))
    const grouped = having === null ? [] : groupBy.flatMap((one) => tableOf(this.itemOf(one) ?? one))
    return [...counted, ...(new Set(grouped).size === 1 && grouped.length === groupBy.length ? grouped : [])]
  }

  private onlySomeRows(): string[] {
    const partly = new Map([...this.scope.used, ...this.choices.used()].flatMap(({ table }) => { const note = onlySomeRows(table); return note === null ? [] : [[table.id, note] as const] }))
    for (const note of partly.values()) this.notes.add(note)
    return [...partly.keys()]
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
    for (const join of query.joins) all.push(joined(join, this.scope, this.rows))
    return all
  }
  /** The tables of which one row stands in several lines when all are brought together. */
  private countSeveral(tables: readonly CheckedTable[], where: Expr | null): void {
    const { used, joins } = this.scope
    const everywhere = [where, this.pushed, ...tables.map(({ on, isOptional }) => (on && !isOptional ? on.only : null))]
    const always = new Set(everywhere.flatMap(onlyOneIn))
    // `product_name` has a row for each language. With `language = 'E'` a product has one name
    const isMany = (to: UsedTable, own: UsedTable, by: JoinedBy): boolean => {
      const names = new Set([...(by.keys ? [] : by.pairs.map(([mine, theirs]) => (to === own ? mine : theirs))), ...[...always, ...onlyOneIn(tables.find(({ as }) => as === own.as)?.on?.only ?? null)].filter((path) => path.startsWith(`${to.as}.`)).map((path) => path.slice(to.as.length + 1))])
      const open = to.table.key.filter((name) => !names.has(name))
      // a customer that has moved has two rows, and one of them on each day
      const history = open.length > 0 || to.table.key.length === 0 ? historyOf(to.table) : null
      if (history?.of.every((name) => names.has(name)) && isOfOneTime(history, to.as, [...everywhere, tables.find(({ as }) => as === own.as)?.on?.only ?? null].filter((one) => one !== null))) return false
      const each = oneOfEach(to.table, [...names])
      if (each) this.splitBy.set(to, each)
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
    const column = this.scope.named.flatMap(({ table }) => Object.keys(table.fields)).find((name) => wordOf(name) === wordOf(expr.name))
    if (column === undefined) return number
    // a column of the very same name
    if (wordOf(number.name) === wordOf(expr.name)) return expr.table === null ? this.fail('two_meanings', `"${expr.name}" is a column and a number of the company. Write ${number.name}() for the number, or the table in front of the column.`, expr) : null
    return null
  }
  private dayOfNumbers(): UsedColumn | null {
    const { query } = this
    const numbers = [...query.items.map(({ expr }) => expr), ...query.orderBy.map(({ expr }) => expr), ...(query.having ? [query.having] : [])].flatMap((expr) => this.numbersIn(expr))
    const [first] = numbers
    if (!first) return this.dayOfTable()
    if (first.day === null || numbers.some((one) => one.table !== first.table || one.day !== first.day)) return null
    const used = this.scope.used.find(({ table }) => table.id === first.table)
    return used ? { used, name: first.day, field: used.table.fields[first.day]!, path: `${used.as}.${first.day}` } : null
  }

  /** Rows are counted here without a number of the company. Of one table, whose numbers all go by the same day, it is that one. Of two tables nobody can know which one is meant. */
  private dayOfTable(): UsedColumn | null {
    const [used, ...others] = this.scope.named
    const days = new Set(this.scope.askable.numbers.flatMap((one) => (one.table === used?.table.id ? [one.day] : [])))
    const [name] = days
    return !used || others.length > 0 || days.size !== 1 || !name ? null : { used, name, field: used.table.fields[name]!, path: `${used.as}.${name}` }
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

  /** Where the currency of each line stands, when the question does not choose one. */
  private saysCurrency(money: Money | null): Pick<CheckedColumn, 'currencyFrom'> {
    return money !== null && money.currency === null && money.holder !== null && !this.fixed.has(money.holder) ? { currencyFrom: money.holder } : {}
  }

  private keyOf(expr: AskedExpr, isGroup: boolean): { key: CheckedKey } & Pick<CheckedColumn, 'title' | 'kind' | 'unit' | 'isPersonal' | 'words' | 'tax' | 'measure' | 'unitFrom' | 'currencyFrom'> {
    if (expr.kind === 'case') return { key: this.choice(expr), title: '', kind: 'text', unit: null, isPersonal: false }
    if (expr.kind === 'level') {
      const { title, kind, isPersonal, words } = this.keyOf(expr.of[0]!, isGroup)
      if (kind !== 'text' && kind !== 'whole') return this.fail('wrong_type', `A level is called by a text or a whole number of its row, such as its title.`, expr)
      const paths = (all: readonly AskedExpr[]): string[] => all.map((one) => this.scope.column((one as { table: string }).table, (one as { name: string }).name, expr).path)
      return { key: { kind: 'level', level: expr.level, fields: paths(expr.of), keys: paths(expr.keys) }, title, kind, unit: null, isPersonal, ...(words && { words }) }
    }
    const part = dayPartOf(this.rows, expr)
    if (part) {
      const { name, field, path } = isGroup ? this.scope.mayByTime(part.column, expr) : this.scope.may(part.column, 'show', expr)
      return { key: { kind: 'part', part: part.part, field: path }, title: field.title ?? name, kind: part.part, unit: null, isPersonal: field.personal === true }
    }
    if (expr.kind === 'name') {
      const column = this.scope.column(expr.table, expr.name, expr)
      const { name, field, path, used } = this.mayStand(column, isGroup, expr)
      const type = typeOf(field, used, this.scope) ?? this.fail('not_allowed', `"${name}" holds several values in one row, and a line of an answer has one.`, expr)
      const kind = type.is === 'day' ? (field.type === 'string' && field.format === 'date-time' && !isGroup ? 'time' : 'day') : type.is === 'number' ? (type.isWhole ? 'whole' : 'number') : type.is
      const measure = type.is === 'number' ? unitWith(type.measure, this.fixed) : null
      const said = type.is === 'number' ? (type.money?.currency ?? (type.money?.holder != null ? (this.fixed.get(type.money.holder) ?? null) : null) ?? measure?.unit ?? null) : null
      const unit = unitOr(said, refTo(column, expr), this.centsAt)
      return { key: kind === 'day' ? { kind: 'part', part: 'day', field: path } : { kind: 'field', field: path }, title: field.title ?? name, kind, unit, isPersonal: field.personal === true, ...wordsFor(field), ...saysTax(type.is === 'number' ? type.tax : null), ...saysUnit(measure), ...this.saysCurrency(type.is === 'number' ? type.money : null), ...(type.is === 'number' && type.rate && { isRate: true as const }) }
    }
    if (isGroup) return this.fail('not_allowed', 'A line stands for a column, for a part of a day such as date_trunc(\'month\', order_day), or for a CASE with texts.', expr)
    const { expr: made, type } = this.rows.numberIn(expr)
    for (const path of columnsIn(made)) this.scope.may(this.columnAt(path), 'show', expr)
    const isPersonal = columnsIn(made).some((path) => this.columnAt(path).field.personal === true)
    const isRate = type.rate !== undefined && this.areRates(columnsIn(made))
    const money = type.rate !== undefined && !isRate && type.measure === null ? type.rate.to : type.money
    return { key: { kind: 'number', expr: made }, title: '', kind: type.isWhole ? 'whole' : 'number', unit: unitOr(money?.currency ?? type.measure?.unit ?? null, made, this.centsAt), isPersonal, ...saysTax(type.tax), ...saysUnit(type.measure), ...this.saysCurrency(money), ...(isRate && { isRate }) }
  }
  /** Without a right to group, one line for each value would show every value. The sentence says what helps. */
  private mayStand(column: UsedColumn, isGroup: boolean, spot: Spot): UsedColumn {
    return this.scope.may(column, isGroup ? 'group' : 'show', spot)
  }
  private areRates(paths: readonly string[]): boolean { return paths.map((path) => this.columnAt(path).field).every((field) => field.type === 'string' && field.rate !== undefined) }
  private readonly centsAt = ([path]: readonly string[]): number => { const { name, field } = this.columnAt(path!); return isKeptInCents(name, field) ? 1 : 0 }
  private columnAt(path: string): UsedColumn {
    const [as, name] = [path.slice(0, path.indexOf('.')), path.slice(path.indexOf('.') + 1)]
    const used = this.scope.used.find((one) => one.as === as)!
    return { used, name, field: used.table.fields[name]!, path }
  }

  private choice({ cases, otherwise, from, to }: Extract<AskedExpr, { kind: 'case' }>): CheckedKey {
    const several = standsInSeveral({ cases, otherwise }, this.query.where)
    if (several !== null) this.fail('counted_twice', several, { from, to })
    const label = (expr: AskedExpr): string => (expr.kind === 'text' || expr.kind === 'number' ? expr.value : this.fail('not_allowed', 'Behind THEN and ELSE stands a text that names the group.', expr))
    return { kind: 'choice', cases: cases.map(({ when, then }) => ({ when: this.rows.condition(when), then: label(then) })), otherwise: otherwise === null || otherwise.kind === 'nothing' ? null : label(otherwise) }
  }

  private column({ expr, as }: AskedQuery['items'][number], isGrouped: boolean, isOpen: boolean): CheckedColumn {
    const title = as === null ? null : (startOf(as.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim(), 80) || null)
    if (expr.kind === 'all') return this.fail('unexpected', `Name the columns that you need, and not all of them. ${this.scope.used.map((one) => `${one.called} has ${listOf(Object.keys(one.table.fields).filter((name) => (one.table.fields[name]!.agents_may as readonly string[] | undefined)?.includes('show')))}`).join('. ')}.`, expr)
    if (isGrouped && this.isOverRows(expr)) {
      const made = this.outside(expr)
      this.items.push({ as, asked: expr, made })
      const kind = made.isDay ? 'day' : made.isWhole && made.digits === null ? 'whole' : 'number'
      return { title: title ?? made.title ?? this.written(expr), isOwnTitle: title !== null, how: made.money?.currency === null || isOpenUnit(made.measure) ? null : madeBy(made.expr), kind, unit: unitOr(made.unit, made.expr, this.centsAt), digits: made.digits, ...saysTax(made.tax), ...saysUnit(made.measure), ...this.saysCurrency(made.money), ...(made.rate && { isRate: true as const }), isPersonal: this.isPersonal(made.expr), number: made.number?.id ?? null, from: { formula: made.expr } }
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
    return words.length > 60 ? `${startOf(words, 57)}...` : words
  }
  private isPersonal(expr: Expr): boolean {
    // how many there are says nothing about one of them
    return [...partsOf(expr)].some((part) => part.kind === 'call' && (part.name === 'min' || part.name === 'max' || part.name === 'percentile') && columnsIn(part.args[0]!).some((path) => this.columnAt(path).field.personal === true))
  }

  // what is made of many rows

  private outside(expr: AskedExpr): Outside {
    const { from, to } = expr
    const own = this.numberOf(expr)
    if (own) return this.named(own, expr)
    switch (expr.kind) {
      case 'number': return plainNumber(expr)
      case 'minus': { const of = this.outside(expr.of); return { ...of, expr: { kind: 'minus', of: of.expr, from, to }, title: null, number: null } }
      case 'math': return workedOut(expr, this.outside(expr.left), this.outside(expr.right), this.scope)
      case 'name': {
        const item = this.itemOf(expr)
        if (item && this.isOverRows(item)) return this.outside(item)
        return this.fail('wrong_type', `"${expr.name}" has another value in each row. Say what to make of them, such as sum(${expr.name}), or max(${expr.name}) when all rows of a group have the same one.`, expr)
      }
      case 'call': return this.function(expr)
      default: return this.fail('wrong_type', 'A sum, a count or a number has to stand here.', expr)
    }
  }

  private function(expr: Extract<AskedExpr, { kind: 'call' }>): Outside {
    const { name, args } = expr
    if (MEASURES.has(name)) return this.fail('unknown_function', `The company has no number of this name. It has ${listOf(this.scope.askable.numbers.map((one) => one.name)) || 'none'}.`, expr)
    if (name === 'round' && (args.length === 1 || args.length === 2)) { const digits = digitsOf(args, expr); return { ...this.outside(args[0]!), digits } }
    // a sum of nothing is 0 already, and what is divided by zero is empty
    if (['coalesce', 'ifnull', 'nvl', 'zeroifnull'].includes(name) && args.length > 0 && (args.length === 1 || (args.length === 2 && isZero(args[1]!)))) {
      const of = this.outside(args[0]!)
      const parts = [...partsOf(of.expr)]
      if (parts.some((part) => (part.kind === 'math' && part.op === '/') || (part.kind === 'call' && !['sum', 'count', 'count_different'].includes(part.name)))) return this.fail('not_allowed', 'What cannot be worked out stays empty, and is not 0. Take this function out.', expr)
      return of
    }
    if (name === 'nullif' && args.length === 2 && isZero(args[1]!)) return this.outside(args[0]!)
    if (LIKE_WORKING_DAYS.has(name)) return this.fail('unknown_function', `There is no function "${name}" here. How many working days there are in the time of each line says working_days(): count(*) / working_days() AS per_day.`, expr)
    if (!Object.hasOwn(FUNCTIONS, name) || (FUNCTIONS[name] === 'percentile' && !this.scope.mayWorkOn)) return this.fail('unknown_function', `There is no function "${name}" here. Over many rows there are sum, avg, min, max, ${this.scope.mayWorkOn ? 'median, ' : ''}count and count(DISTINCT …), each of them with FILTER (WHERE …), and round and + - * / between them.`, expr)
    const apart = FUNCTIONS[name] === 'sum' ? sumOfCases(expr) : null
    return apart === null ? this.overRows(FUNCTIONS[name]!, expr) : this.outside(apart)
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
    if (how === 'percentile' && of.kind === 'name') this.scope.column(of.table, of.name, of, 'median')
    const value = this.rows.value(of)
    const share = expr.kind === 'call' ? (expr.share ?? { at: '0.5', isOne: false }) : undefined
    const title = value.column ? (value.column.field.title ?? value.column.name) : null
    if (how === 'min' || how === 'max') {
      if (value.column && value.column.field.agents_may !== undefined && !['show', 'group', 'add_up'].some((right) => (value.column!.field.agents_may as readonly string[]).includes(right))) this.scope.may(value.column, 'show', of)
      if (value.type.is === 'day') return this.made(how, call('days_between', [day(FIRST_MONDAY, of), value.expr], of), conditions, expr, { isDay: true, title })
    }
    if (value.type.is !== 'number') return this.fail('wrong_type', `${value.column ? `"${value.column.name}"` : 'This'} is no number, so "${how === 'percentile' ? 'median' : how}" makes nothing of it.${value.type.is === 'text' ? ' Different texts are counted with count(DISTINCT …).' : ''}`, of)
    const columns = columnsIn(value.expr).map((path) => this.columnAt(path))
    if (how === 'sum' || how === 'average' || how === 'percentile') {
      if (value.column && how !== 'sum') this.scope.mayAverage(value.column, of)
      else if (value.column) this.scope.may(value.column, 'add_up', of)
      else for (const column of columns) if (!['show', 'add_up'].some((right) => (column.field.agents_may as readonly string[]).includes(right))) this.scope.may(column, 'add_up', of)
      for (const path of this.repeated(value.expr)) this.once(this.columnAt(path).used, how, expr)
      if (columns.length === 0) this.fail('wrong_arguments', `"${how === 'percentile' ? 'median' : how}" needs a column.`, expr)
    }
    let { money } = value.type
    let rate = value.type.rate ?? null
    // pieces times a rate is an amount that nobody has called one
    if (rate !== null && !this.areRates(columns.map(({ path }) => path))) [money, rate] = [value.type.measure === null ? rate.to : null, null]
    if (money !== null && money.currency === null) {
      const { holder } = money
      const currency = holder === null ? undefined : (this.fixed.get(holder) ?? fixedOf(both(conditions)).get(holder))
      const isKey = this.keys.some((key) => key.kind === 'field' && key.field === holder)
      if (currency === undefined && !isKey) {
        // the currency can stand in another table than the amount, and that one does not have to be in the query
        const dot = holder!.indexOf('.')
        const away = holder!.slice(dot + 1)
        const all = value.column ? changedIn(this.scope.askable, value.column) : null
        // the largest and the middle one of all orders, each in the same currency
        const each = all !== null && how !== 'sum' && this.scope.mayWorkOn ? outOfEach(this.scope.askable, all.id, how === 'average' || how === 'percentile' ? 'median' : how) : ''
        const byOne = each === '' ? '' : ` Of each one by itself: ${each}, with the WHERE inside; the same with avg, min and max.`
        if (away.includes('.')) this.fail('wrong_currency', `These amounts are in the currency that "${away}" names, and "${away.slice(0, away.indexOf('.'))}" does not stand in this query. Take ${all === null ? 'a number of the company that changes them' : `${all.name}, the number of the company that has them all, changed into ${all.unit}`}, or join this table and write WHERE ${away} = 'EUR', or GROUP BY ${away}.${byOne}`, of)
        // another table of the query can have a column with this name too
        const { used, name } = this.columnAt(holder!)
        const inRow = value.column && !holder!.slice(dot + 1).includes('.') ? changedInRow(value.column.name, value.column.used.table.fields) : null
        const written = this.scope.used.length > 1 ? `${used.called}.${name}` : name
        this.fail('wrong_currency', `These amounts are in the currency that "${written}" names in each row, and two currencies are never added up. ${inRow !== null ? `When all of them are meant, take ${inRow.formula}, with the rate of each row: it is in ${inRow.currency}. For one currency alone, write` : all === null ? 'Write' : `When all of them are meant, take ${all.name}, the number of the company that changes them into ${all.unit} first. For one currency alone, write`} WHERE ${written} = 'EUR', or GROUP BY ${written}.${byOne}`, of)
      }
      // whoever chooses one of them leaves the others out, and a sum says nothing of it by itself
      if (currency !== undefined && value.column) this.notes.add(oneCurrency(this.scope.askable, value.column, currency))
      money = { currency: currency ?? null, holder }
    }
    const measure = this.inOneUnit(value.type.measure, columns[0]?.used ?? null, conditions, of)
    if (rate !== null) rate = this.ofOneCurrency(rate, conditions, value.column?.name ?? this.written(of), how, of)
    return this.made(how, value.expr, conditions, expr, { money, ...(rate !== null && { rate }), isWhole: value.type.isWhole && how !== 'average' && !(how === 'percentile' && !share?.isOne), ...(how === 'percentile' ? { share } : { title }), unit: money?.currency ?? measure?.unit ?? null, tax: value.type.tax, measure })
  }
  /** What a dollar is worth and what a pound is worth have no average, and the larger one of them says nothing. */
  private ofOneCurrency(rate: RateType, conditions: readonly Expr[], called: string, how: HowMade, of: AskedExpr): RateType {
    const fixed = new Map([...this.fixed, ...fixedOf(both(conditions))])
    const { from, to } = fixedRate(rate, fixed)
    const open = [from, to].find(({ currency, holder }) => currency === null && holder !== null && !this.keys.some((key) => key.kind === 'field' && key.field === holder))
    if (open === undefined) return { from, to }
    const { used, name } = this.columnAt(open.holder!)
    const written = this.scope.used.length > 1 ? `${used.called}.${name}` : name
    return this.fail('wrong_currency', `"${called}" is the rate of the currency that "${written}" names in each row, and two currencies have no ${how === 'average' ? 'average' : how === 'sum' ? 'sum' : 'one'} in common. Write WHERE ${written} = 'USD', or GROUP BY ${written}. An amount is taken with the rate of its own row, inside of the sum: sum(amount ${open === from ? '*' : '/'} ${called}).`, of)
  }
  /** What is made of many rows has one unit: a condition chooses it, or each line of the answer stands for one. */
  private inOneUnit(measure: UnitOf | null, used: UsedTable | null, conditions: readonly Expr[], of: AskedExpr): UnitOf | null {
    if (!isOpenUnit(measure)) return measure
    const { holder } = measure
    const chosen = this.fixed.get(holder) ?? fixedOf(both(conditions)).get(holder)
    if (chosen === undefined) return this.keys.some((key) => key.kind === 'field' && key.field === holder) ? measure : this.fail('wrong_unit', `${openUnit(measure)} ${howToChoose(this.scope.used, holder, false)}`, of)
    const field = holder.slice(holder.indexOf('.') + 1)
    const column = used === null || field.includes('.') ? undefined : this.columnAt(holder).field
    const known = this.units.get(holder) ?? { table: used?.table.title ?? '', units: new Set(), all: column?.type === 'string' ? (column.enum ?? null) : null }
    known.units.add(chosen)
    if (used) this.units.set(holder, known)
    return unitWith(measure, new Map([[holder, chosen]]))
  }

  private made(how: HowMade, value: Expr | null, conditions: Expr[], spot: Spot, { money = null, isWhole = false, isDay = false, title = null, unit = null, tax = null, measure = null, rate, share }: Partial<Outside> & { share?: Share | undefined }): Outside {
    this.conditions.push(null)
    const when = both(conditions)
    return { expr: { ...call(how, [...(value ? [value] : []), ...(when ? [when] : [])], spot), ...(share && { share }) } as Expr, money, isWhole, isDay, unit, title, number: null, digits: null, tax, measure, ...(rate !== undefined && { rate }) }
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
    if (value.kind === 'math' && !isInWorkingDays(value)) {
      const [left, right] = [this.repeated(value.left), this.repeated(value.right)]
      if (value.op !== '*' && value.op !== '/') return [...left, ...right]
      const isOfLine = (side: Expr) => columnsIn(side).some((path) => !this.multiplied.has(this.columnAt(path).used))
      return [...(isOfLine(value.right) ? [] : left), ...(isOfLine(value.left) ? [] : right)]
    }
    // the days from an order to one of its parcels belong to that parcel, also when the order has several
    if (((value.kind === 'call' && (value.name === 'days_between' || value.name === 'minutes_between')) || isInWorkingDays(value)) && columnsIn(value).some((path) => !this.multiplied.has(this.columnAt(path).used))) return []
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

  /** Whether a number's table can be joined to those of the query without counting one of its rows twice. Where the query has no count of its own there is nothing else to say. */
  private joinCountsOnce(table: string): boolean {
    const { overThings, links } = this.scope.askable
    const isOwn = this.query.items.some(({ expr }) => insideAll(expr).some((one) => one.kind === 'call' && Object.hasOwn(FUNCTIONS, one.name)))
    return !overThings || !isOwn || this.scope.used.every(({ table: { id } }) =>
      links.some(({ from, to, many }) => (from.table === table && to.table === id && (many === 'from' || many === 'none')) || (to.table === table && from.table === id && (many === 'to' || many === 'none'))))
  }
  /** A number with one meaning: its own formula and its own condition, whatever else the query asks. */
  private named(number: AskableNumber, expr: AskedExpr): Outside {
    const of = this.scope.used.filter(({ table }) => table.id === number.table)
    const table = expr.kind === 'name' && expr.table !== null ? this.scope.usedNamed(expr.table, expr) : of[0]
    if (!table || table.table.id !== number.table) return this.fail('unknown_table', `"${number.name}" is worked out from ${this.scope.askable.tables.find(({ id }) => id === number.table)!.name}, which is not in this query. ${this.joinCountsOnce(number.table) ? 'Take it into FROM or JOIN.' : 'It does not stand beside a count or a sum of your own over other tables. Ask for numbers of the company alone, each with its own FILTER: then each brings its own rows.'}`, expr)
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
    return { expr: made, money: number.currency === null ? null : { currency: number.currency, holder: null }, isWhole, isDay: false, unit: number.unit, title: number.title, number, digits: null, tax: taxOf({ tax: number.tax, isAmount: number.currency !== null }, table.as, number.title), measure: number.measure }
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
        if (choiceIn(expr.left) ?? choiceIn(expr.right)) return this.fail('not_allowed', CHOOSES_ROWS, expr)
        if (!this.isOutside(expr.left) && !this.isOutside(expr.right)) return this.fail('not_allowed', 'HAVING compares sums and counts. A condition about single rows belongs to WHERE.', expr)
        const op = ({ '=': '==', '<>': '!=' } as Record<string, '==' | '!='>)[expr.op] ?? (expr.op as '<')
        const [one, other] = [expr.left, expr.right].map((side) => (this.isOutside(side) ? this.outside(side) : null))
        const [left, right] = [one ?? this.beside(expr.left, other!), other ?? this.beside(expr.right, one!)]
        if (left.isDay !== right.isDay) this.fail('not_allowed', 'A day is compared with a day here: HAVING min(order_day) >= \'2026-01-01\'.', expr)
        this.scope.tax('compare', left.tax, right.tax, expr)
        if (one && other) this.scope.unit('compare', inUnits(one), inUnits(other), expr, false)
        if (left.isDay) this.isOfAllRows(left.expr, op, right.expr, one ? expr.left : expr.right)
        return compare(op, left.expr, right.expr, expr)
      }
      case 'call': {
        // during(min(order_day), '2026')
        const [of, words, ...more] = expr.args
        const days = expr.name === 'during' && of && this.isOutside(of) && words?.kind === 'text' && more.length === 0 ? this.rows.daysIn(words.value, words) : null
        if (days === null) return this.fail('wrong_type', `${NO_COMPARISON}${ofTime(expr)}`, expr)
        return this.having({ kind: 'between', of: of!, low: { ...words!, kind: 'text', value: days.from }, high: { ...words!, kind: 'text', value: days.to }, from, to })
      }
      case 'missing': {
        // a sum of nothing is 0 here
        const of = this.isOutside(expr.of) ? this.outside(expr.of).expr : null
        if (of?.kind === 'call' && ['sum', 'count', 'count_different'].includes(of.name)) return this.having({ kind: 'compare', op: '=', left: expr.of, right: { kind: 'number', value: '0', from, to }, from, to })
        return choiceIn(expr) ? this.fail('not_allowed', CHOOSES_ROWS, expr) : this.fail('wrong_type', NO_COMPARISON, expr)
      }
      default: return choiceIn(expr) ? this.fail('not_allowed', CHOOSES_ROWS, expr) : this.fail('wrong_type', NO_COMPARISON, expr)
    }
  }
  /** One side of a comparison in HAVING. Beside the first or the last day of many rows, a text is a day, and both are so many days after one and the same. */
  private beside(expr: AskedExpr, { isDay }: Outside): Outside {
    const named = isDay ? dayIn(expr, this.today(), true) : null
    if (named === null) return this.outside(expr)
    return { ...plainNumber({ kind: 'number', value: String(parseDay(named)! - parseDay(FIRST_MONDAY)!), from: expr.from, to: expr.to }), isDay: true }
  }
  /** "Who ordered for the first time in 2026", with the orders of 2026 alone in WHERE: the first of these is always in 2026, and everybody who ordered then is counted. */
  private isOfAllRows(left: Expr, op: string, right: Expr, spot: Spot): void {
    const [of, at, way] = left.kind === 'call' ? [left, right, op] : [right, left, ({ '<': '>', '<=': '>=', '>': '<', '>=': '<=' } as Record<string, string>)[op] ?? op]
    const path = of.kind === 'call' ? columnsIn(of)[0] : undefined
    if (path === undefined || at.kind !== 'literal' || this.left === null) return
    const isFirst = (of as Extract<Expr, { kind: 'call' }>).name === 'min'
    if (isFirst ? !way.startsWith('>') : !way.startsWith('<')) return
    const bound = Number(at.value) + (way === '>' ? 1 : way === '<' ? -1 : 0)
    const since = (text: string): number => parseDay(text.slice(0, 10))! - parseDay(FIRST_MONDAY)!
    const ends = [
      ...this.rows.periods.filter(({ field }) => field === path).map((days) => since(isFirst ? days.from : days.to)),
      ...allOf(this.left).flatMap((one) => {
        if (one.kind !== 'compare' || columnOf(one.left) !== path || one.right.kind !== 'literal' || typeof one.right.value !== 'string' || !(isFirst ? ['>=', '>', '=='] : ['<=', '<', '==']).includes(one.op)) return []
        return [since(one.right.value) + (one.op === '>' ? 1 : one.op === '<' ? -1 : 0)]
      }),
    ]
    if (!ends.some((end) => (isFirst ? end >= bound : end <= bound))) return
    this.fail('not_allowed', `${this.written(spot)} looks only at the rows that WHERE leaves, and WHERE chooses these days already, so every group has this. For the ${isFirst ? 'first' : 'last'} one of all rows take these days out of WHERE. HAVING alone says it.`, spot)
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
    if (isGrouped && this.isOutside(expr)) {
      const made = this.outside(expr)
      this.orderedBy.push({ title: made.title ?? this.written(expr), ...saysUnit(made.measure), ...this.saysCurrency(made.money), from: { formula: made.expr } })
      return { formula: made.expr }
    }
    if (!isGrouped) return { key: this.key(expr, false) }
    const before = this.keys.length
    const at = this.key(expr, true)
    if (at < before) return { key: at }
    this.keys.pop()
    this.keyColumns.pop()
    return this.fail('not_allowed', 'ORDER BY names a column of the answer.', expr)
  }

  /**
   * The company has a number for this, and the model wrote a sum of its own. What the number says of its rows can stand in the query already, and whoever says something else of these columns asks for
   * something else: then there is nothing to say. Of several with the same sum it is the one that leaves out least: "Turnover", and not "Amount overdue".
   */
  private hints(where: Expr | null): void {
    const inQuery = where === null ? [] : allOf(where)
    const said = columnsNamed(this.text.replaceAll('"', ' '))
    for (const { made } of this.items) {
      if (made.number !== null) continue
      const all: { says: string; leavesOut: number }[] = []
      for (const number of this.scope.askable.numbers) {
        // how many customers there are is another question than how many are new
        if (columnsIn(number.formula).length === 0) continue
        const used = this.scope.used.find(({ table }) => table.id === number.table)
        if (!used || !isSame(made.expr, withNames(number.formula, (name) => `${used.as}.${name}`))) continue
        const open = number.where === null ? [] : allOf(withNames(number.where, (name) => `${used.as}.${name}`)).filter((one) => !inQuery.some((part) => isSame(part, one)))
        if (open.flatMap(columnsIn).some((path) => said.has(path.slice(path.indexOf('.') + 1).toLowerCase()))) continue
        all.push({ leavesOut: open.length, says: `${OWN_NUMBER}: ${number.name} (${number.title}).${open.length === 0 ? '' : `${COUNTS_FEWER}${number.written.where}, and this query counts all.${inOwnWords({ id: number.table }, number.written.where ?? '', this.scope.askable)}`}` })
      }
      const least = Math.min(...all.map(({ leavesOut }) => leavesOut))
      for (const { says, leavesOut } of all) if (leavesOut === least) this.notes.add(says)
    }
  }
}

const spotOf = ({ from, to }: Spot): Spot => ({ from, to })

/** The columns that have one text in every row for which this holds. */
function fixedOf(expr: Expr | null): Map<string, string> {
  const fixed = new Map<string, string>()
  for (const part of expr ? allOf(expr) : []) {
    if (part.kind === 'compare' && part.op === '==' && part.left.kind === 'reference' && part.left.reference.root === 'row' && part.right.kind === 'literal' && part.right.type === 'text') fixed.set(part.left.reference.path[0]!, part.right.value)
  }
  return fixed
}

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
