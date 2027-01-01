/** What a part of a statement comes to without a row of a table: a text, a number, a day, "thirty days before today". */
import { timeForColumn } from '../values.ts'
import { argumentsOf, functionName, isPart, type Json, only, withoutBrackets } from './tree.ts'

export type Constant =
  | { is: 'text' | 'number'; value: string }
  | { is: 'flag'; value: boolean }
  | { is: 'day'; value: string }
  /** What a clock shows, without saying where: `2026-12-31T08:00:00`. */
  | { is: 'clock'; value: string }
  /** A moment, in UTC: `2026-12-31T07:00:00Z`. */
  | { is: 'moment'; value: string }
export type Unit = 'day' | 'week' | 'month' | 'quarter' | 'year'
export interface Clock {
  now: Date
  /** In which zone a day begins. */
  zone: string
}

const UNITS: ReadonlySet<string> = new Set(['day', 'week', 'month', 'quarter', 'year'])
/** `Month`, `MONTHS` and `'month'` are one. */
export const unitOf = (word: string): Unit | null => { const one = word.toLowerCase().replace(/s$/, ''); return UNITS.has(one) ? (one as Unit) : null }

const dayOf = (at: Date): string => at.toISOString().slice(0, 10)
const atMidnight = (day: string): Date => new Date(`${day}T00:00:00Z`)
export function beginOf(day: string, unit: Unit): string {
  const at = atMidnight(day)
  const [year, month, date] = [at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()]
  return dayOf(new Date(unit === 'day' ? at : unit === 'week' ? Date.UTC(year, month, date - ((at.getUTCDay() + 6) % 7)) : Date.UTC(year, unit === 'year' ? 0 : unit === 'quarter' ? month - (month % 3) : month, 1)))
}
/** The last day of a month stays one: a month after 31 January is 28 February. Null: nobody can say it in the years from 100 to 9999. */
export function plus(day: string, count: number, unit: Unit): string | null {
  const at = atMidnight(day)
  if (unit === 'day' || unit === 'week') return dayIn(new Date(at.getTime() + count * (unit === 'week' ? 7 : 1) * 86_400_000))
  const months = count * { month: 1, quarter: 3, year: 12 }[unit]
  const last = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + months + 1, 0))
  // this language takes the year 50 for 1950
  if (at.getUTCFullYear() < 100 || dayIn(last) === null) return null
  return dayIn(new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(at.getUTCDate(), last.getUTCDate()))))
}
const dayIn = (at: Date): string | null => { const year = at.getUTCFullYear(); return year >= 100 && year <= 9_999 ? dayOf(at) : null }
/** What the clock of a zone shows at a moment. */
export const shownAt = (moment: string, zone: string): string => timeForColumn(moment, 'local_moment', zone)!

const TYPES: Readonly<Record<string, 'day' | 'clock' | 'moment'>> = { Date: 'day', Date32: 'day', Timestamp: 'clock', TimestampNtz: 'clock', Datetime: 'clock' }
/** What a type of the statement is for a time, or null for every other one. */
export function timeIn(type: Json | undefined): 'day' | 'clock' | 'moment' | null {
  const [name, inside] = only(type)
  return Array.isArray(inside) && inside.some((one) => one === 'Tz' || one === 'WithTimeZone') ? 'moment' : (TYPES[name] ?? null)
}

export function constantOf(expr: Json, clock: Clock): Constant | null {
  const [kind, inside] = only(withoutBrackets(expr))
  const within = (one: Json) => constantOf(one, clock)
  switch (kind) {
    case 'Value': {
      const [what, value] = only(isPart(inside) ? inside.value : null)
      if (what === 'SingleQuotedString') return { is: 'text', value: String(value) }
      if (what === 'Boolean') return { is: 'flag', value: value === true }
      if (what === 'Number') return /^\d+(?:\.\d+)?$/.test(String((value as Json[])[0])) ? { is: 'number', value: String((value as Json[])[0]) } : null
      return null
    }
    case 'TypedString': {
      const { data_type: type, value } = inside as { data_type: Json; value: Json }
      const [, text] = only(isPart(value) ? value.value : null)
      return typeof text === 'string' ? asTime({ is: 'text', value: text }, timeIn(type), clock.zone) : null
    }
    case 'Cast': {
      const { expr: what, data_type: type, kind: how } = inside as { expr: Json; data_type: Json; kind: Json }
      const value = within(what)
      return value && (how === 'Cast' || how === 'DoubleColon') ? asTime(value, timeIn(type), clock.zone) : null
    }
    case 'UnaryOp': {
      const { op, expr: what } = inside as { op: Json; expr: Json }
      const value = within(what)
      if (value?.is !== 'number' || (op !== 'Minus' && op !== 'Plus')) return null
      return op === 'Plus' ? value : { is: 'number', value: value.value.startsWith('-') ? value.value.slice(1) : `-${value.value}` }
    }
    case 'Function': return isPart(inside) ? called(functionName(inside), argumentsOf(inside), clock) : null
    case 'BinaryOp': {
      const { left, op, right } = inside as { left: Json; op: Json; right: Json }
      const from = within(left)
      if (!from || !('value' in from) || (op !== 'Plus' && op !== 'Minus') || !['day', 'clock', 'moment'].includes(from.is)) return null
      const spans = intervalOf(right) ?? (from.is === 'day' ? daysOf(within(right)) : null)
      if (!spans) return null
      const sign = op === 'Plus' ? 1 : -1
      const local = from.is === 'moment' ? shownAt(from.value, clock.zone) : String(from.value)
      const day = spans.reduce<string | null>((at, { count, unit }) => (at === null ? null : plus(at, sign * count, unit)), local.slice(0, 10))
      if (day === null) return null
      if (from.is === 'day') return { is: 'day', value: day }
      const shown = `${day}${local.slice(10)}`
      return from.is === 'clock' ? { is: 'clock', value: shown } : { is: 'moment', value: timeForColumn(shown, 'moment', clock.zone)! }
    }
    default: return null
  }
}

/** `2026-12-31 08:00+02` as `2026-12-31T08:00:00+02:00`. */
export const timeText = (text: string): string => text.trim().replace(' ', 'T').replace(/(T\d\d:\d\d)(?=$|Z$|[+-])/, '$1:00').replace(/(T.*[+-]\d\d)$/, '$1:00')

function asTime(value: Constant, to: 'day' | 'clock' | 'moment' | null, zone: string): Constant | null {
  if (to === null || value.is === 'flag' || value.is === 'number') return null
  const whole = timeText(value.value)
  if (value.is === 'moment' && to !== 'moment') { const shown = shownAt(value.value, zone); return { is: to, value: to === 'day' ? shown.slice(0, 10) : shown } }
  if (to === 'day') return /^\d{4}-\d\d-\d\d(?:T[\d:.]+)?$/.test(whole) && timeForColumn(whole.slice(0, 10), 'date', zone) !== null ? { is: 'day', value: whole.slice(0, 10) } : null
  const time = timeForColumn(whole, to === 'clock' ? 'local_moment' : 'moment', zone)
  return time === null ? null : { is: to, value: time }
}

/** The names of functions that say what time it is. In the statement that the engine gets, the same moment stands in their place. */
export const TODAY: ReadonlySet<string> = new Set(['current_date', 'today'])
export const NOW: ReadonlySet<string> = new Set(['now', 'current_timestamp', 'get_current_timestamp', 'transaction_timestamp'])
export const today = ({ now, zone }: Clock): string => shownAt(moment(now), zone).slice(0, 10)
export const moment = (now: Date): string => now.toISOString()

function called(name: string, args: Json[] | null, clock: Clock): Constant | null {
  if (TODAY.has(name)) return { is: 'day', value: today(clock) }
  if (NOW.has(name)) return { is: 'moment', value: moment(clock.now) }
  if (args === null) return null
  const values = args.map((arg) => constantOf(arg, clock))
  const [first, second, third] = values
  if (name === 'date_trunc' && first?.is === 'text' && second && second.is !== 'flag') {
    const unit = unitOf(first.value)
    const day = unit && asTime(second, 'day', clock.zone)
    if (!unit || day?.is !== 'day') return null
    const begin = beginOf(day.value, unit)
    return second.is === 'moment' ? { is: 'moment', value: timeForColumn(begin, 'moment', clock.zone)! } : { is: 'day', value: begin }
  }
  if (name === 'make_date' && values.length === 3 && values.every((value) => value?.is === 'number')) {
    const day = `${first!.value as string}-${(second!.value as string).padStart(2, '0')}-${(third!.value as string).padStart(2, '0')}`
    return asTime({ is: 'text', value: day }, 'day', clock.zone)
  }
  return null
}

const daysOf = (value: Constant | null): Array<{ count: number; unit: Unit }> | null => (value?.is === 'number' && /^-?\d+$/.test(value.value) ? [{ count: Number(value.value), unit: 'day' }] : null)
/** `interval '30 days'`, `interval 3 month`, `interval '1' year`. Nothing smaller than a day. */
function intervalOf(expr: Json): Array<{ count: number; unit: Unit }> | null {
  const [kind, inside] = only(withoutBrackets(expr))
  if (kind !== 'Interval' || !isPart(inside)) return null
  const value = constantOf(inside.value!, { now: new Date(0), zone: 'UTC' })
  const words = value?.is === 'text' || value?.is === 'number' ? value.value.trim() : ''
  const field = typeof inside.leading_field === 'string' ? inside.leading_field : null
  const all = [...(field === null ? words : `${words} ${field}`).matchAll(/\s*(-?\d+)\s*([a-z]+)\s*/gi)]
  if (all.length === 0 || all.map(([whole]) => whole).join('').trim() !== (field === null ? words : `${words} ${field}`)) return null
  const spans = all.map(([, count, unit]) => ({ count: Number(count), unit: unitOf(unit!) }))
  return spans.every((one): one is { count: number; unit: Unit } => one.unit !== null) ? spans : null
}
