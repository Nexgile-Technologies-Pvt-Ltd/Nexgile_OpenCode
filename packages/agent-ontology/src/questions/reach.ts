/**
 * How far a table goes (docs/agents/questions.md, "Up to when a table goes"). Many tables are filled by a job at night, or once a week, and some nights the job fails. Whoever asks for today then gets a
 * 0 that is right for the database and wrong for the person. So a question that names days asks for the newest ones of its table too, and its answer says where the table ends.
 *
 * Nothing here knows whether a table is filled by a job. It says what stands there, and only when that is less than what was asked for.
 */
import { type CheckedColumn, type CheckedQuestion, type DayPart, everyTableOf } from '@nexgile/agent-spec/asked'
import { clockAt, type Expr, parseDay } from '@nexgile/agent-spec/expr'
import { columnOf, isKept, rightsOf } from '@nexgile/agent-spec/meanings'
import type { ObjectField } from '@nexgile/agent-spec/schema'
import { dayAfter } from './clock.ts'
import { type DaysLeft, daysLeft, EVERY } from './days-left.ts'
import type { QuestionTable } from './question.ts'
import { functionOf } from './read.ts'

/** A field by whose days a question chooses, and the days it asks for. */
export interface Reach {
  /** `t0.ordered_at` */
  path: string
  /** What the map calls them. */
  id: string
  field: string
  /** Each time that it asks for, such as this month and the month before. None ends after today. */
  spans: DaysLeft[]
}
/** The newest times of a field, the newest first. */
export interface Newest {
  times: readonly string[]
  /** There are rows of later days than today: it is no day on which something happened, but one for which somebody plans. */
  isPlanned: boolean
}

/** So many fields of one question are looked at. */
const MOST_FIELDS = 2
/** What ended longer ago than this is not looked at, and no table is searched further back. */
export const LOOKS_BACK = 366
/** From so many rows one sees how often something happens. */
const ROWS_LOOKED_AT = 100
/** From so many days with rows one sees it too, where many rows are of one day. */
const DAYS_OF_A_HABIT = 3
/** A day typed wrong makes no plan. */
const ROWS_OF_A_PLAN = 3
const [HOUR, DAY] = [60, 1440]
/** Less is missing everywhere: the order of a minute ago. */
const SHORT = 3 * HOUR
const LONG = 3 * DAY
/** What is missing counts from this share of the time that was asked for. */
const SHARE = 0.05

/** The fields by whose days it chooses or makes its lines, and that are to go up to today or to a day of the last year. */
export function reachesOf(question: CheckedQuestion): Reach[] {
  if (question.isFirstDay || question.isOfRates) return []
  const { today, where, chosen = [] } = question
  const every = everyTableOf(question)
  const conditions = [where, ...every.map(({ on }) => on?.only ?? null), ...chosen.map((one) => one.where)].filter((one) => one !== null)
  const whens = [...question.columns.flatMap(({ from }) => ('formula' in from ? whensIn(from.formula) : [])), ...(question.having ? whensIn(question.having) : [])]
  const parts = question.isGrouped ? question.keys.flatMap((key) => (key.kind === 'part' ? [key] : [])) : []
  const paths = new Set([...[...conditions, ...whens].flatMap(comparedWithDays), ...parts.map(({ field }) => field)])
  return [...paths].flatMap((path): Reach[] => {
    const at = path.indexOf('.')
    const table = every.find(({ as }) => as === path.slice(0, at))
    // a day that the question makes itself stands in no table
    if (!table) return []
    const all = conditions.map((one) => daysLeft(one, path, true)).reduce(both, EVERY)
    const lines = parts.filter(({ field }) => field === path)
    const asked = [
      ...(all.first === EVERY.first && all.last === EVERY.last ? [] : [all]),
      ...lines.map(({ part }) => ({ first: later(all.first, beginOfLine(part, earlier(all.last, today))), last: all.last })),
      ...whens.filter((when) => comparedWithDays(when).includes(path)).map((when) => both(all, daysLeft(when, path, true))),
    ]
    const spans = asked.map(({ first, last }) => ({ first, last: earlier(last, today) })).filter(({ first, last }) => first <= last && last >= dayAfter(today, -LOOKS_BACK))
    return spans.length === 0 ? [] : [{ path, id: table.id, field: path.slice(at + 1), spans }]
  }).slice(0, MOST_FIELDS)
}

const earlier = (one: string, other: string): string => (one < other ? one : other)
const later = (one: string, other: string): string => (one > other ? one : other)
const both = (one: DaysLeft, other: DaysLeft): DaysLeft => ({ first: later(one.first, other.first), last: earlier(one.last, other.last) })

function comparedWithDays(expr: Expr): string[] {
  if (expr.kind === 'logic') return [...comparedWithDays(expr.left), ...comparedWithDays(expr.right)]
  if (expr.kind !== 'compare') return []
  const [column, day] = expr.left.kind === 'literal' ? [expr.right, expr.left] : [expr.left, expr.right]
  const path = columnOf(column)
  return path !== null && day.kind === 'literal' && day.type === 'date' ? [path] : []
}
/** Which rows count in each function of a formula. */
function whensIn(expr: Expr): Expr[] {
  switch (expr.kind) {
    case 'minus': case 'not': return whensIn(expr.of)
    case 'math': case 'logic': case 'compare': return [...whensIn(expr.left), ...whensIn(expr.right)]
    case 'call': { const { when } = functionOf(expr); return when ? [when] : [] }
    default: return []
  }
}
/** Of the lines of an answer people look at the last one: is this month better than the one before? The last one of single days is only a day that has begun. */
function beginOfLine(part: DayPart, last: string): string {
  const [year, month] = [last.slice(0, 4), Number(last.slice(5, 7))]
  switch (part) {
    case 'year': return `${year}-01-01`
    case 'quarter': return `${year}-${String(month - ((month - 1) % 3)).padStart(2, '0')}-01`
    case 'month': return `${last.slice(0, 7)}-01`
    // 1 January 1970 was a Thursday
    case 'week': return dayAfter(last, -((((parseDay(last)! - parseDay('1970-01-01')! + 3) % 7) + 7) % 7))
    default: return EVERY.first
  }
}

/** Whether somebody who asks may read the newest day of it. The day on which a person was born is nothing to tell, and where only groups may be made there is no hour. */
export const mayBeTold = (field: ObjectField | undefined): boolean => field !== undefined && field.personal !== true && !isKept(field)

/** The newest times of the field up to today or up to another day (`until`), or those behind today (`later`). The rows are those that the person may see. */
export type Which = 'newest' | 'later' | { until: string }
export function questionOfNewest({ path, id }: Pick<Reach, 'path' | 'id'>, { today }: Pick<CheckedQuestion, 'today'>, { fields }: Pick<QuestionTable, 'fields'>, which: Which = 'newest'): CheckedQuestion {
  const field = fields[path.slice(path.indexOf('.') + 1)]
  const kind = field?.type === 'string' && field.format === 'date-time' && rightsOf(field).includes('show') ? 'time' : 'day'
  const column: CheckedColumn = { title: 'newest', isOwnTitle: false, how: null, kind, unit: null, digits: null, isPersonal: false, number: null, from: { key: 0 } }
  const [first, last] = which === 'later' ? [dayAfter(today), dayAfter(today, LOOKS_BACK)] : [dayAfter(today, -LOOKS_BACK), which === 'newest' ? today : which.until]
  return {
    tables: [{ as: path.slice(0, path.indexOf('.')), id, isOptional: false, on: null }],
    where: { kind: 'logic', op: 'and', left: compared('>=', path, first), right: compared('<=', path, last), from: 0, to: 0 },
    keys: [kind === 'time' ? { kind: 'field', field: path } : { kind: 'part', part: 'day', field: path }], isGrouped: false, columns: [column], having: null, order: [{ by: { key: 0 }, isDescending: true }], limit: which === 'later' ? ROWS_OF_A_PLAN : ROWS_LOOKED_AT,
    today, used: { numbers: [], links: [], periods: [], partly: [] }, notes: [],
  }
}
const compared = (op: '>=' | '<=', path: string, day: string): Expr =>
  ({ kind: 'compare', op, left: { kind: 'reference', reference: { root: 'row', path: [path] }, from: 0, to: 0 }, right: { kind: 'literal', type: 'date', value: day, from: 0, to: 0 }, from: 0, to: 0 })
/** Of the lines that come back. */
export const isPlan = (lines: number): boolean => lines >= ROWS_OF_A_PLAN

/**
 * Up to which day to look once more. An invoice run writes a thousand rows on one day, and then the newest hundred say nothing of how often there is one. Null: they say enough, or there are no others.
 */
export function olderThan(times: readonly string[]): string | null {
  const days = [...new Set(times.map((time) => time.slice(0, 10)))].sort()
  return times.length < ROWS_LOOKED_AT || days.length >= DAYS_OF_A_HABIT ? null : dayAfter(days[0]!, -1)
}

/** What is missing of the time that was asked for, or null when the table goes far enough. `zone`: the clock by which the company counts its days. */
export interface Missing {
  /** The newest time, or null: none in a year. */
  newest: string | null
  /** In minutes, up to now or to the end of what was asked for. */
  minutes: number
  /** Nothing of a time that was asked for is there. */
  isAll: DaysLeft | null
}
export function missingOf({ spans }: Pick<Reach, 'spans'>, { times }: Pick<Newest, 'times'>, now: Date, zone: string): Missing | null {
  const clock = clockAt(BigInt(now.getTime()) * 1_000_000n, zone)
  const nowAt = clock.day * DAY + Number(clock.time / 60_000_000_000n)
  const at = [...new Set(times)].map(minutesOf)
  const reached = at[0] === undefined ? -Infinity : endOf(at[0])
  // a table with a row in a fortnight has nothing missing after a week
  const usual = Math.max(0, ...at.slice(1).map((time, index) => at[index]! - time))
  const found = spans.flatMap(({ first, last }) => {
    const [begin, end] = [first === EVERY.first ? -Infinity : parseDay(first)! * DAY, Math.min(nowAt, (parseDay(last)! + 1) * DAY)]
    const gap = end - reached
    const isAll = reached <= begin
    const isMuch = gap > LONG || (gap > SHORT && gap / (end - begin) >= SHARE)
    return isMuch && (isAll || gap > usual) ? [{ newest: times[0] ?? null, minutes: gap, isAll: isAll ? { first, last } : null }] : []
  })
  return found.sort((one, other) => Number(other.isAll !== null) - Number(one.isAll !== null) || other.minutes - one.minutes)[0] ?? null
}
const minutesOf = (time: string): number => parseDay(time.slice(0, 10))! * DAY + (time.length > 10 ? Number(time.slice(11, 13)) * HOUR + Number(time.slice(14, 16)) : 0)
/** Without an hour, or at midnight exactly, it is a day, and all of it may be there. */
const endOf = (at: number): number => (at % DAY === 0 ? at + DAY : at)

/** For whoever reads the answer. `isPartly`: the person sees some of the rows only. `isFile`: the table came as a file. */
export function saidOfReach({ id, field }: Pick<Reach, 'id' | 'field'>, { newest, minutes, isAll }: Missing, { isPartly = false, isFile = false }: { isPartly?: boolean; isFile?: boolean } = {}): string {
  const whose = isPartly ? ' that this person may see' : ''
  const begin = newest === null ? `No row of "${id}"${whose} has a "${field}" in the last 12 months` : `The newest "${field}" of the rows of "${id}"${whose} is ${newest}`
  const missing = isAll ? `there is none of ${daysIn(isAll)}, which was asked for` : `the ${longIn(minutes)} after it are not in this answer`
  const why = isFile ? 'The table is a file, and nobody has brought a newer one.' : 'It looks like this when a table is filled at night or once a week, or when its last filling failed.'
  return `${begin}, so ${missing}. ${why} Say up to when the numbers go. Do not say that nothing happened since: that is not known here.`
}
const daysIn = ({ first, last }: DaysLeft): string => (first === last ? first : first === EVERY.first ? `the days until ${last}` : `${first} to ${last}`)
const longIn = (minutes: number): string => (minutes >= 2 * DAY ? `${Math.floor(minutes / DAY)} days` : `${Math.floor(minutes / HOUR)} hours`)
