/**
 * Two customers get the same appointment (#2215, docs/agents/appointments.md). An agent looks into the calendar, writes a letter, waits a day for a yes, and
 * meanwhile somebody else has put something there. So right before an appointment is made or moved its calendar is asked once more. An agent hears what stands
 * there and when it is free. When it stays with its time, a person decides, who reads the same.
 */
import { clockAt, momentOf, writeMoment } from '@nexgile/agent-spec/expr'
import { hoursOf, WEEKDAYS } from '@nexgile/agent-spec/work-times'
import type { AppointmentTimes, Clock, HourTaken, Json, JsonObject, OddAppointment, Refusal, RunScope, TimeSpan } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import type { Store } from '../store/index.ts'
import { isWorkDay, NOTHING_SAID, saysWhen, type WorkingTime } from '../work-time/index.ts'
import { heardBefore } from './heard.ts'

export const ODD_TIME: Refusal = 'odd_time'

/** So many of those that stand there somebody reads, and so many free times. */
const [MOST_TAKEN, MOST_FREE] = [10, 5]
/** So many free times of one day: whoever cannot come on that day gets another one to choose. */
const [OF_ITS_DAY, OF_ANOTHER_DAY] = [3, 1]
const [MINUTE, DAY_MINUTES, NANO] = [60_000, 24 * 60, 1_000_000n]
/** When most people sleep, and when nobody has said anything else, the hours of an appointment. */
const [NIGHT, MORNING, OPENS, CLOSES] = [22 * 60, 6 * 60, 8 * 60, 18 * 60]
/** An agent that has heard of so many times that cannot be has a person decide about the next one. */
const MOST_HEARD = 4

type Span = readonly [from: number, until: number]
/** Why it cannot be then, or why that is odd. `closed` and `night` an agent hears, and nobody is asked because of it. */
type What = 'taken' | 'past' | 'closed' | 'night'

export interface OddTime {
  shown: OddAppointment
  what: What[]
  /** A person has to say yes to it, unless the agent takes another time. */
  asks: boolean
}
export interface AskedTime {
  times: AppointmentTimes
  now: Date
  /** The clock of the workflow. A system that is asked without a zone answers by that of UTC. */
  timeZone: string
  /** What the area says of its working days. */
  working: WorkingTime
  /** What another action takes in this moment, and no calendar shows yet. `of`: as in `calendars`. */
  others: ReadonlyArray<TimeSpan & { of: string | null; kind: OddAppointment['taken'][number]['kind'] }>
}

const spanOf = ({ from, until }: TimeSpan): Span => [Date.parse(from), Date.parse(until)]
const isMet = ([from, until]: Span, [begins, ends]: Span): boolean => from < ends && begins < until
const onClock = (at: number, zone: string): { day: number; minute: number } => {
  const { day, time } = clockAt(BigInt(at) * NANO, zone)
  return { day, minute: Number(time / NANO) / MINUTE }
}
const momentAt = (day: number, minute: number, zone: string): number => Number(momentOf({ day, time: BigInt(Math.round(minute * MINUTE)) * NANO }, zone).moment / NANO)
const dateOf = (day: number): string => new Date(day * DAY_MINUTES * MINUTE).toISOString().slice(0, 10)
const weekdayOf = (day: number): number => (((day + 3) % 7) + 7) % 7

/** Null: there is nothing odd about it. */
export function oddTime({ times, now, timeZone, working, others }: AskedTime): OddTime | null {
  const dates = times.dates.map(spanOf)
  const [first] = dates
  if (!first) return null
  const zone = times.zone === 'UTC' ? timeZone : times.zone
  const all = [...times.calendars.flatMap(({ of, kind, busy }) => busy.map((one) => ({ of, kind, span: spanOf(one), isOurs: false }))), ...others.map(({ of, kind, ...one }) => ({ of, kind, span: spanOf(one), isOurs: true }))]
  const taken = all.filter(({ span }) => dates.some((date) => isMet(span, date))).sort((a, b) => a.span[0] - b.span[0])
  // of a series that began some weeks ago, the next dates count
  const isPast = dates.every(([, until]) => until <= now.getTime()) || (times.invites && dates.length === 1 && first[0] < now.getTime())
  const what: What[] = [...(taken.length > 0 ? ['taken' as const] : []), ...(isPast ? ['past' as const] : [])]
  if (!isPast && times.invites) what.push(...sleeps(first, zone, working))
  if (what.length === 0) return null
  const iso = ([from, until]: Span): TimeSpan => ({ from: new Date(from).toISOString(), until: new Date(until).toISOString() })
  return {
    what,
    // what was entered later than it happened bothers nobody, as long as nobody is invited to it
    asks: taken.length > 0 || (isPast && times.invites),
    shown: {
      ...iso(first), isSeries: dates.length > 1, timeZone: zone, isPast, more: Math.max(0, taken.length - MOST_TAKEN), free: freeNear(dates, all.map(({ span }) => span), { zone, working, looked: spanOf(times.looked), now: now.getTime() }).map(iso),
      taken: taken.slice(0, MOST_TAKEN).map(({ of, kind, span, isOurs }) => ({ of, kind, ...iso(span), ...(isOurs && { isOurs: true as const }) })),
    },
  }
}

/** A wrong offset makes three at night out of nine in the morning, and a wrong day is often one on which nobody works. */
function sleeps([from, until]: Span, zone: string, working: WorkingTime): What[] {
  const [begins, ends] = [onClock(from, zone), onClock(until, zone)]
  if (begins.minute < MORNING || begins.minute >= NIGHT || ends.day > begins.day + (ends.minute === 0 ? 1 : 0)) return ['night']
  return saysWhen(working) && !isWorkDay(working, dateOf(begins.day)) ? ['closed'] : []
}

/** When all of them are free for as long: on the day itself before and after it, and on the days after that at about the same hour. */
function freeNear(dates: readonly Span[], busy: readonly Span[], { zone, working, looked, now }: { zone: string; working: WorkingTime; looked: Span; now: number }): Span[] {
  const [from, until] = dates[0]!
  const asked = onClock(from, zone)
  const length = (until - from) / MINUTE
  const step = asked.minute % 30 === 0 ? 30 : 15
  const isFree = (at: number): boolean => at >= now && dates.every((date): boolean => {
    const moved: Span = [date[0] + at - from, date[1] + at - from]
    return moved[0] >= looked[0] && moved[1] <= looked[1] && !busy.some((span) => isMet(span, moved))
  })
  const found: Span[] = []
  // a whole series goes to another hour, and stays on its days
  const last = dates.length > 1 ? asked.day : onClock(looked[1], zone).day
  for (let day = asked.day; day <= last && found.length < MOST_FREE; day++) {
    const open = openOn(day, working, asked, length)
    if (open === null) continue
    const hours: number[] = []
    for (let minute = Math.ceil(open.from / step) * step; minute + length <= open.to; minute += step) hours.push(minute)
    hours.sort((a, b) => Math.abs(a - asked.minute) - Math.abs(b - asked.minute) || b - a)
    const ofDay: Span[] = []
    for (const minute of hours) {
      if (ofDay.length === Math.min(day === asked.day ? OF_ITS_DAY : OF_ANOTHER_DAY, MOST_FREE - found.length)) break
      const at = momentAt(day, minute, zone)
      const span: Span = [at, at + (until - from)]
      if (isFree(at) && !ofDay.some((one) => isMet(one, span))) ofDay.push(span)
    }
    found.push(...ofDay)
  }
  return found.sort(([a], [b]) => a - b)
}
/** The hours in which an appointment can be on this day. Null: nobody works then. Without a word of the area, a usual week, and what was asked for itself. */
function openOn(day: number, working: WorkingTime, asked: { day: number; minute: number }, length: number): { from: number; to: number } | null {
  if (saysWhen(working) && !isWorkDay(working, dateOf(day))) return null
  const said = working.week?.[WEEKDAYS[weekdayOf(day)]!]
  const hours = said === undefined ? null : hoursOf(said)
  // a night shift ends on the next day
  if (hours) return { from: hours.from, to: hours.to > hours.from ? hours.to : DAY_MINUTES }
  const isUsual = weekdayOf(day) < 5 || weekdayOf(day) === weekdayOf(asked.day)
  return isUsual ? { from: Math.min(OPENS, asked.minute), to: Math.min(DAY_MINUTES, Math.max(CLOSES, asked.minute + length)) } : null
}

export interface AppointmentParts {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  /** What the area says of its working days and its holidays. */
  workingTime?(areaId: string): WorkingTime
}

export class Appointments {
  constructor(private readonly parts: AppointmentParts) {}

  odd({ areaId, ...asked }: Omit<AskedTime, 'now' | 'working'> & { areaId: string }): OddTime | null {
    return oddTime({ ...asked, now: this.parts.clock.now(), working: this.parts.workingTime?.(areaId) ?? NOTHING_SAID })
  }

  /** The agent has been told so in this run, and asks for it all the same. */
  async isHeard(asked: { scope: RunScope; requestKey: string }, odd: OddTime): Promise<boolean> {
    return isHeardOf(odd, await heardBefore(this.parts, asked, ODD_TIME))
  }
}

/** What of it whoever has decided did not read: somebody else has taken the time since, or it is over. `read`: what stood on their page. */
export function unreadOf(odd: OddTime | null, read: OddAppointment | null): boolean {
  if (!odd?.asks) return false
  const key = ({ of, from, until }: OddAppointment['taken'][number]): string => `${of?.toLowerCase() ?? ''} ${from} ${until}`
  const known = new Set(read?.taken.map(key))
  return odd.shown.taken.some((one) => !known.has(key(one))) || (odd.shown.isPast && read?.isPast !== true)
}
/** What tells it from another one, for the yes of a person: it is for what stood there then. */
export const marksOf = ({ from, until, taken, isPast }: OddAppointment): Json => ({ from, until, isPast, taken: taken.map((one) => ({ of: one.of, from: one.from, until: one.until })) })

/** The calendars of `takes`, by names that are the same for everybody who writes there. `own`: the calendar of whoever has signed in. */
export const calendarsOf = ({ takes }: Pick<AppointmentTimes, 'takes'>, own: string): Array<{ name: string; isGuest: boolean }> => takes.map(({ of, isGuest }) => ({ name: of ?? own, isGuest }))
/** The same the other way round, for what the ledger has found. */
export const takenBy = (before: readonly HourTaken[], { takes }: Pick<AppointmentTimes, 'takes'>, own: string): AskedTime['others'] => before.map(({ name, from, until }) => {
  const isOwn = name === own
  return { of: isOwn ? null : name, kind: isOwn || takes.some(({ of, isGuest }) => of === name && !isGuest) ? 'calendar' as const : 'guest' as const, from, until }
})

// ── What an agent hears ─────────────────────────────────────────────────────────────────────────────────────

/** For the record, and to know later what an agent has heard. */
export const timeDetails = ({ shown: { from, until }, what }: OddTime): JsonObject => ({ from, until, what })
/** Whether it has heard all of this of the same time, or of so many times that a person has to help. */
export function isHeardOf({ shown, what }: OddTime, before: ReadonlyArray<Json | undefined>): boolean {
  const same = before.flatMap((one) => (isObject(one) && one.from === shown.from && one.until === shown.until && Array.isArray(one.what) ? one.what : []))
  return before.length >= MOST_HEARD || what.every((one) => same.includes(one))
}
const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const clock = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(Math.floor(minute % 60)).padStart(2, '0')}`
/** "Monday 2027-03-22, 10:00 to 11:00" */
export function timeWords({ from, until }: TimeSpan, zone: string): string {
  const [begins, ends] = [onClock(Date.parse(from), zone), onClock(Date.parse(until), zone)]
  const last = ends.day === begins.day || (ends.day === begins.day + 1 && ends.minute === 0)
  return `${DAYS[weekdayOf(begins.day)]} ${dateOf(begins.day)}, ${clock(begins.minute)} to ${last ? '' : `${dateOf(ends.day)}, `}${ends.minute === 0 && ends.day > begins.day && last ? '24:00' : clock(ends.minute)}`
}
/** With its offset, as the input of an action takes it. */
const written = (at: string, zone: string): string => writeMoment(BigInt(Date.parse(at)) * NANO, zone) ?? at

export function tellOddTime({ shown, what }: OddTime): string {
  const { timeZone, taken, more, free, isSeries } = shown
  const [when, by] = [timeWords(shown, timeZone), `by the clock of ${timeZone}`]
  const says: string[] = []
  if (what.includes('taken')) {
    const list = taken.map((one) => `${one.of === null ? 'this calendar' : one.of}: ${timeWords(one, timeZone)}${one.isOurs ? ' (another one of our agents takes it in this moment)' : ''}`)
    says.push(`The calendar was asked once more, and the time of this appointment (${when}, ${by}${isSeries ? ', and then again' : ''}) is taken already. Busy is ${list.join('; ')}${more > 0 ? `; and ${more} more` : ''}.`)
  }
  if (what.includes('past')) says.push(`This appointment would be on ${when}, ${by}, and that is over. Look at the year, the month and the hour once more.`)
  if (what.includes('night')) says.push(`This appointment would be on ${when}, ${by}. That is at night. Most often the hour was meant by another clock: write it with the offset of that place, such as "${written(shown.from, timeZone)}" for this one.`)
  if (what.includes('closed')) says.push(`This appointment would be on ${when}, ${by}, and on that day nobody works here. Look whether this day is meant.`)
  says.push('Nothing has happened.')
  if (free.length > 0) says.push(`All of them are free on ${free.map((one) => `${timeWords(one, timeZone)} (from "${written(one.from, timeZone)}")`).join('; ')}.`)
  if (what.includes('taken')) says.push('Take another time only when whoever it is for has left that to you. If they have asked for this one, offer them the free ones in your answer, and promise nothing.')
  says.push(what.includes('taken') || what.includes('past') ? 'If it has to be this time all the same, ask for it once more as it is, and a person decides.' : 'If this is meant, ask for it once more as it is.')
  return says.join(' ')
}
