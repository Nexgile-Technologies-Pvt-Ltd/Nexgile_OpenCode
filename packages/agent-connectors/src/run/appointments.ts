/**
 * Whether an appointment can be at its time. Between the look into a calendar and the appointment an agent writes a letter, waits a day for a yes, or another
 * agent was faster. Then two customers stand in front of the door at ten.
 *
 * The function in `appointment` of an action says when it would be, and when those are busy who belong to it. The Runtime asks it right before the appointment
 * is made or moved. It only reads, and it gives only times: what somebody does then is theirs. (docs/agents/appointments.md)
 */
import type { Json, JsonObject } from '../json.ts'
import { addressesIn, instant } from './asking.ts'
import { DAY, dayAt, dayOf, minuteAt, momentAt, weekday } from './clock.ts'
import { isText } from './common.ts'
import type { PrepareParts } from './index.ts'

/** From and until, as `2027-03-22T09:00:00Z`. */
export interface TimeSpan {
  from: string
  until: string
}
export interface CalendarThen {
  /** An address. Null: the calendar into which the appointment goes, when nobody has named it. */
  of: string | null
  /** `calendar`: into which the appointment goes. */
  kind: 'calendar' | 'guest' | 'room'
  /** The appointment itself is never among them. */
  busy: TimeSpan[]
}
export interface AppointmentTimes {
  /** When it would be. A series has several: those of its first weeks. */
  dates: TimeSpan[]
  /** When it is until now, of one that is moved. */
  before?: TimeSpan[]
  /** The clock by which people there read a time. */
  zone: string
  /** Somebody else gets an invitation. */
  invites: boolean
  /** From when until when somebody has looked, so that free times can be found in there. */
  looked: TimeSpan
  calendars: CalendarThen[]
  /** In whose calendar it takes a time of which there is only one: no second appointment may begin to be written there in the same moment. `of`: as in `calendars`. */
  takes: Array<{ of: string | null; isGuest: boolean }>
}
export interface AppointmentParts extends PrepareParts {
  /** What this piece of work has written there itself. A guest is not busy because of it. */
  ours(): Promise<ReadonlyArray<{ input: JsonObject }>>
}
/** The function in `appointment` of an action. Null: it takes no time that it does not have already. */
export type Appointment = (parts: AppointmentParts) => Promise<AppointmentTimes | null>
/** By the id of the system and the name in `appointment`. */
export type AppAppointments = Readonly<Record<string, Readonly<Record<string, Appointment>>>>

/** From one moment until another one, in thousandths of a second. */
export type Span = readonly [from: number, until: number]
/** Of more guests somebody is always busy, and whoever invites that many does not wait for the last of them. */
export const MOST_LOOKED_AT = 20
/** So many days somebody gets to choose from. */
const DAYS_TO_CHOOSE = 8
/** So many days of a series are looked at, and so many dates in them: no series here has more than one on a day. */
export const [DAYS_OF_SERIES, MOST_DATES] = [56, 60]
/** So many entries of one calendar somebody looks at. */
export const MOST_ENTRIES = 1_000

const spanOf = ([from, until]: Span): TimeSpan => ({ from: instant(from), until: instant(until) })
const isMet = ([from, until]: Span, [begins, ends]: Span): boolean => from < ends && begins < until

/** The dates of a series in its first weeks, by the clock of the wall. The first one counts whatever day it is. */
export function datesOf([from, until]: Span, { every, lastDay, zone }: { every: string | null; lastDay: string | null; zone: string }): Span[] {
  if (every === null) return [[from, until]]
  const [first, minute, length] = [dayAt(from, zone), minuteAt(from, zone), until - from]
  const ofMonth = (day: number): string => new Date(day * DAY).toISOString().slice(8, 10)
  const isOne = (day: number): boolean => {
    const after = day - first
    if (every === 'day') return true
    if (every === 'work-day') return weekday(day) <= 5
    if (every === 'week') return after % 7 === 0
    if (every === 'two-weeks') return after % 14 === 0
    return every === 'month' && ofMonth(day) === ofMonth(first)
  }
  const dates: Span[] = [[from, until]]
  for (let day = first + 1; day < first + DAYS_OF_SERIES && (lastDay === null || day <= dayOf(lastDay)); day++) {
    if (!isOne(day)) continue
    const at = momentAt(day, minute, zone)
    dates.push([at, at + length])
  }
  return dates
}

/** From when until when to look: the whole first day, and the days after it. */
export function lookAround(dates: readonly Span[], zone: string): Span {
  const [[from], [, until]] = [dates[0]!, dates.at(-1)!]
  const first = dayAt(from, zone)
  return [momentAt(first, 0, zone), Math.max(momentAt(first + DAYS_TO_CHOOSE, 0, zone), until)]
}

/** The calendars in which several appointments may stand at the same time, such as that of a whole team: `settings.many_at_once`. */
const sharedIn = ({ settings }: Pick<AppointmentParts, 'settings'>): string[] => (settings.many_at_once ?? '').split(',').map((one) => one.trim().toLowerCase())
/** `isOwn`: it is that of whoever has signed in, which the settings can call `own` too. */
export const mayBeShared = (parts: Pick<AppointmentParts, 'settings'>, calendar: string | null, isOwn: boolean): boolean => sharedIn(parts).some((one) => (isOwn && one === 'own') || one === calendar?.toLowerCase())

interface Found {
  dates: readonly Span[]
  /** When it was until now. Whoever had time for it then is not busy because of it, unless they only come to it now (`come`). */
  before?: readonly Span[]
  come?: readonly string[]
  zone: string
  looked: Span
  /** Into which it goes. Null: that of whoever has signed in. */
  calendar: string | null
  /** When somebody is busy there, without the appointment itself. Null: several may stand there at the same time. */
  busy: readonly Span[] | null
  /** Those who get an invitation. */
  invited: readonly string[]
  /** Of those whose times this account may see. */
  others: ReadonlyArray<{ of: string; kind: 'guest' | 'room'; busy: readonly Span[] }>
}

/** What a piece of work has written itself does not make its guests busy for the same hour in a second calendar. */
async function withoutOurs({ ours }: Pick<AppointmentParts, 'ours'>, { dates, before = [], come = [] }: Pick<Found, 'dates' | 'before' | 'come'>, all: Found['others']): Promise<Found['others']> {
  const free = (spans: readonly Span[], own: readonly Span[]): Span[] => own.reduce<Span[]>((left, [begins, ends]) => left.flatMap(([from, until]): Span[] =>
    isMet([from, until], [begins, ends]) ? ([[from, begins], [ends, until]] as Span[]).filter(([a, b]) => b > a) : [[from, until]]), [...spans])
  const isNew = (of: string): boolean => come.some((one) => one.toLowerCase() === of.toLowerCase())
  const left = all.map((one) => (isNew(one.of) ? one : { ...one, busy: free(one.busy, before) }))
  if (!left.some(({ busy }) => busy.some((span) => dates.some((date) => isMet(span, date))))) return left
  const moment = (value: Json | undefined): number => (isText(value) ? Date.parse(value) : Number.NaN)
  const own = (await ours()).map(({ input }): Span => [moment(input.from), moment(input.until)]).filter(([from, until]) => until > from)
  return own.length === 0 ? left : left.map((one) => ({ ...one, busy: free(one.busy, own) }))
}

/** All of it, as the Runtime gets it. */
export async function appointmentTimes(parts: Pick<AppointmentParts, 'ours'>, found: Found): Promise<AppointmentTimes> {
  const { dates, zone, looked, calendar, busy, invited } = found
  const others = await withoutOurs(parts, found, found.others.filter(({ of }) => of.toLowerCase() !== calendar?.toLowerCase()))
  const inside = (spans: readonly Span[]): TimeSpan[] => spans.filter((span) => isMet(span, looked)).sort(([a], [b]) => a - b).slice(0, MOST_ENTRIES).map(spanOf)
  return {
    dates: dates.map(spanOf), ...(found.before && { before: found.before.map(spanOf) }), zone, invites: invited.length > 0, looked: spanOf(looked),
    calendars: [...(busy === null ? [] : [{ of: calendar, kind: 'calendar' as const, busy: inside(busy) }]), ...others.map(({ of, kind, busy: theirs }) => ({ of, kind, busy: inside(theirs) }))],
    takes: [...(busy === null ? [] : [{ of: calendar, isGuest: false }]), ...(invited.length > MOST_LOOKED_AT ? [] : invited.filter((one) => one.toLowerCase() !== calendar?.toLowerCase()).map((of) => ({ of, isGuest: true })))],
  }
}

/** The dates of what is moved, after it: each of them as much later or earlier, and as long, as the one that was named. */
export const movedDates = (before: readonly Span[], was: Span, will: Span): Span[] => before.map(([from]) => [from + (will[0] - was[0]), from + (will[0] - was[0]) + (will[1] - will[0])])
/** Who is invited then. */
export function withAdded(there: readonly string[], add: readonly string[], away: readonly string[]): string[] {
  const named = new Set([...add, ...away].map((mail) => mail.toLowerCase()))
  return [...there.filter((mail) => !named.has(mail.toLowerCase())), ...add]
}

/** Whose times are looked at beside the calendar itself: nobody's when they are too many. */
export const lookedAt = (input: JsonObject, field: string): string[] => {
  const all = addressesIn(input[field])
  return all.length > MOST_LOOKED_AT ? [] : all
}
