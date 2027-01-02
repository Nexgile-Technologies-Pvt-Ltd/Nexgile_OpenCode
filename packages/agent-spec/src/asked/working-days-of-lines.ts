/**
 * `turnover / working_days()`: how much there is of something per working day (#2215). In Berlin, May 2026 has 18 working days and July has 23. Whoever holds the one month against the other sees a drop of a
 * fifth, and nothing has dropped.
 *
 * Each line stands for a time: the month by which it is grouped, as far as the question asks for it, or the whole time of the question. A program counts the working days in it, and no source is asked for
 * them, so they are the same in every database and over several sources. A time that is not over yet counts up to today, because what is ordered tomorrow is in no source. Pure.
 */
import { type Expr, parseDay, referencesOf, type Spot, writeDay } from '../expr/index.ts'
import { partsOf } from '../meanings/index.ts'
import { DAYS_OF_LINE, numberOfWorkingDay } from '../working-days/index.ts'
import type { AskedAcross, CheckedQuestion, DayPart } from './check.ts'
import type { AnswerLine } from './facts.ts'
import { type Ends, endsOf } from './no-lines.ts'
import { OWN_DAY } from './outside.ts'
import type { AskedExpr } from './parse.ts'
import { type Days, PERIOD_UNITS, periodOf } from './periods.ts'
import { QueryError } from './problem.ts'

export const isWorkingDays = (expr: AskedExpr): expr is Extract<AskedExpr, { kind: 'call' }> & { name: typeof DAYS_OF_LINE } => expr.kind === 'call' && expr.name === DAYS_OF_LINE

export const NOT_IN_A_FUNCTION = 'working_days() is one number for the whole line, so it stands in no function but round. Write sum(net) / working_days(), and not sum(net / working_days()).'
const HOW_TO_SAY_IT = "Say it in WHERE, such as during(order_day, 'last month'), or make a line for each time: GROUP BY date_trunc('month', order_day)."

// which time

/** Which time a line stands for. */
export interface LineDays {
  /** What of the day all rows of a line have in common, and the column of the lines in which it stands. */
  keys: Array<{ at: number; part: DayPart }>
  /** Since when and up to when the question asks. Null: it does not say so. */
  from: string | null
  to: string | null
}
/** `t0.order_day`, for each column of a row that stands there. */
const columnsOf = (expr: Expr): string[] => [...referencesOf(expr)].flatMap((one) => (one.root === 'row' ? [one.path.join('.')] : []))
const isAbout = (expr: Expr, field: string): boolean => columnsOf(expr).includes(field)
/** The days that stand in a condition beside a day, such as `t0.order_day`. */
function fieldsWithDays(where: Expr | null): string[] {
  const found = where === null ? [] : [...partsOf(where)].flatMap((part) => (part.kind === 'compare' && [...partsOf(part.right)].some((one) => one.kind === 'literal' && one.type === 'date') ? columnsOf(part.left) : []))
  return [...new Set(found)]
}
/**
 * The days by which a number over several systems is asked for: its own one, and another one of the same rows. "How many jobs do we finish per working day in December?" takes the day on which they were
 * finished, where the number goes by the day of the plan. That query was sent back with "say the time in WHERE", where it stood, and with both days in it 7.35 jobs became 7 (#2432). A day of other rows,
 * such as since when somebody is a customer, chooses which rows count and not when, unless it is the only one.
 */
function fieldsOfNumber({ number, wanted }: AskedAcross['asked'][number], where: Expr | null): string[] {
  const all = [where, wanted.where?.expr ?? null].flatMap(fieldsWithDays)
  const own = all.filter((field) => number.parts.some(({ object }) => field.startsWith(`${object}.`)))
  return wanted.days === null ? (own.length > 0 ? own : all) : [OWN_DAY, ...own]
}
/** The time of a day, where each of the numbers has the same one. */
function endsOfAll(question: Pick<CheckedQuestion, 'isGrouped' | 'keys' | 'columns' | 'where' | 'across' | 'having' | 'today'>, field: string): Ends | null {
  const { across } = question
  if (!across || field === OWN_DAY) return endsOf(question, field)
  const each = across.asked.map((one) => endsOf({ ...question, across: { ...across, asked: [one] } }, field))
  return new Set(each.map((ends) => JSON.stringify(ends))).size === 1 ? each[0]! : null
}
/** Throws what is wrong where nobody knows which time it is. */
export function timeOfLines({ isGrouped, keys, columns, where, across, having, today }: CheckedQuestion, spot: Spot): LineDays {
  const fail = (message: string): never => { throw new QueryError('not_allowed', message, spot.from, spot.to) }
  if (!isGrouped) return fail("Each line is one row here, and working_days() says how many working days there are in the time of a line. Group the rows: SELECT date_trunc('month', order_day) AS month, count(*) / working_days() AS per_day … GROUP BY 1.")
  const parts = keys.flatMap((key, index) => (key.kind === 'part' ? [{ part: key.part, field: key.field, at: columns.findIndex(({ from }) => 'key' in from && from.key === index) }] : []))
  const fields = new Set(parts.length > 0 ? parts.map(({ field }) => field) : across ? across.asked.flatMap((one) => fieldsOfNumber(one, where)) : fieldsWithDays(where))
  const field = [...fields][0] ?? (across ? OWN_DAY : undefined)
  if (field === undefined) return fail(`working_days() has to know which time is meant. ${HOW_TO_SAY_IT}`)
  if (fields.size > 1 && across && parts.length === 0) return fail("WHERE speaks of two different days of the same rows, and working_days() counts the time of one. Keep the one that the question means, such as during(order_day, 'last month'), and take the other one out of WHERE.")
  if (fields.size > 1) return fail(`${parts.length > 0 ? 'The lines are grouped by two different days' : 'WHERE speaks of two different days'}, and working_days() counts the time of one. ${parts.length > 0 ? "Group by one of them alone: GROUP BY date_trunc('month', order_day)." : "Group by the one that is meant: GROUP BY date_trunc('month', order_day)."}`)
  for (const key of keys) {
    if (key.kind === 'field' && key.field === field) return fail("Each line stands for one single day here. For how much there is per working day, take longer times: GROUP BY date_trunc('month', order_day).")
    if (key.kind === 'choice' && key.cases.some(({ when }) => isAbout(when, field))) return fail("A CASE about the day gives no time whose working days could be counted. GROUP BY date_trunc('month', order_day) does.")
  }
  const ends = endsOfAll({ isGrouped, keys, columns, where, across, having, today }, field)
  if (ends === null) return fail(across ? "The numbers here are of different times, or of single days in them, so there is not one number of working days for all of them. Ask for one time, such as WHERE during('last 2 months'), with a line for each part of it: GROUP BY date_trunc('month')."
    : "WHERE takes single days out of the time here, or says it in a way from which its days cannot be read, and working_days() counts every working day in it. Say the time alone: during(order_day, 'last month'), or order_day BETWEEN '2026-01-01' AND '2026-03-31'.")
  // `sum(net) FILTER (WHERE during(order_day, 'last month'))`, and a number of the company that looks at some days alone
  const isOfSome = columns.some(({ from }) => 'formula' in from && [...partsOf(from.formula)].some((part) => part.kind === 'compare' && isAbout(part, field)))
  if (isOfSome) return fail("One of the numbers takes only some days of this time, such as those of its FILTER, and working_days() counts all of them. Ask for the whole time, with a line for each part of it: GROUP BY date_trunc('month', order_day).")
  if (ends.from === null && !parts.some(({ part }) => isUnit(part))) return fail(`working_days() has to know since when it counts. ${HOW_TO_SAY_IT}`)
  return { keys: parts.map(({ at, part }) => ({ at, part })), ...ends }
}
const isUnit = (part: DayPart): boolean => (PERIOD_UNITS as readonly string[]).includes(part)

// how many

interface Counted extends Days {
  count: number
  /** Of a time that is not over yet: how many there are in all of it, and its last day. */
  all: { count: number; to: string } | null
}
/** A part of a day that comes back: the fifth month of each year, each Monday. */
function partOf(day: number, part: DayPart): number {
  const text = writeDay(day)
  switch (part) {
    case 'month_of_year': return Number(text.slice(5, 7))
    case 'quarter_of_year': return Math.ceil(Number(text.slice(5, 7)) / 3)
    case 'day_of_month': return Number(text.slice(8))
    // the first of January 1970 was a Thursday
    default: return ((((day + 3) % 7) + 7) % 7) + 1
  }
}

/** Counts the working days of lines, each time once. */
export class CountedLines {
  private readonly of: LineDays
  private readonly today: string
  private readonly known = new Map<string, Counted | null>()
  constructor(of: LineDays, today: string) { this.of = of; this.today = today }

  /** Null: the rows of this line have no day. `days`: as `writeWorkingDays` has written them. */
  at(line: AnswerLine, days: string): Counted | null {
    const key = JSON.stringify([days, ...this.of.keys.map(({ at }) => line[at] ?? null)])
    const known = this.known.get(key)
    if (known !== undefined) return known
    const made = this.counted(line, days)
    this.known.set(key, made)
    return made
  }
  private counted(line: AnswerLine, days: string): Counted | null {
    let { from, to } = this.of
    const back: Array<{ part: DayPart; is: number }> = []
    for (const { at, part } of this.of.keys) {
      const value = line[at] ?? null
      if (value === null) return null
      if (!isUnit(part)) { back.push({ part, is: Number(value) }); continue }
      const own = periodOf(value, this.today)
      if (own === null) return null
      if (from === null || own.from > from) from = own.from
      if (to === null || own.to < to) to = own.to
    }
    if (from === null) return null
    const last = to ?? (from > this.today ? from : this.today)
    const count = (until: string): number => (until < from ? 0 : back.length === 0 ? between(days, from, until) : this.each(days, from, until, back))
    // what lies ahead as a whole is asked for as it is: what falls due next month
    return from <= this.today && this.today < last ? { from, to: this.today, count: count(this.today), all: { count: count(last), to: last } } : { from, to: last, count: count(last), all: null }
  }
  private each(days: string, from: string, to: string, back: ReadonlyArray<{ part: DayPart; is: number }>): number {
    let count = 0
    for (let day = parseDay(from)!; day <= parseDay(to)!; day += 1) if (back.every(({ part, is }) => partOf(day, part) === is) && between(days, writeDay(day), writeDay(day)) === 1) count += 1
    return count
  }
}
const between = (days: string, from: string, to: string): number => numberOfWorkingDay(days, to) - numberOfWorkingDay(days, writeDay(parseDay(from)! - 1))

// what an answer says of it

const many = (count: number): string => (count === 0 ? 'no working day' : count === 1 ? '1 working day' : `${count} working days`)
/** What whoever reads these lines has to hear of their days. `kinds`: the days by which they were counted. */
export function notesOfLineDays(lines: readonly AnswerLine[], of: LineDays, kinds: readonly string[], today: string): string[] {
  const counted = new CountedLines(of, today)
  const [kind, other] = kinds
  if (kind === undefined || lines.length === 0) return []
  const ofLines = lines.map((line) => counted.at(line, kind))
  const none = kinds.reduce((most, days) => Math.max(most, lines.filter((line) => counted.at(line, days)?.count === 0).length), 0)
  const open = ofLines.findIndex((one) => one !== null && one.all !== null)
  const { count, from, to, all } = ofLines[Math.max(open, 0)] ?? { count: 0, from: '', to: '', all: null }
  const notes: string[] = []
  if (of.keys.length === 0 && other === undefined) notes.push(`There ${count === 1 || count === 0 ? 'is' : 'are'} ${many(count)} from ${from} to ${to === today ? `today, ${to}` : to}${all === null ? '' : `, and ${all.count} up to the end of this time, ${all.to}`}.`)
  else if (open >= 0) {
    const unit = of.keys.filter(({ part }) => isUnit(part)).map(({ at }) => lines[open]![at]!).sort((a, b) => b.length - a.length)[0]
    const isOne = unit !== undefined && other === undefined && of.keys.every(({ part }) => isUnit(part))
    notes.push(isOne ? `"${unit}" is not over yet: it has ${many(count)} up to today, ${today}, and ${all!.count} in all.` : `This time is not over yet, and its working days are counted up to today, ${today}.`)
  }
  if (of.keys.length > 0 && none > 0) notes.push(`In ${none} of these ${lines.length} lines no working day lies in the time, and nothing is divided by 0 there.`)
  return notes
}
