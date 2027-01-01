/**
 * ACR-9 (#2464): who asks a source next (docs/cloud/data-connections.md, "A source has so many places"). No database and no clock in here: what stands in `data_turns` goes in, and who gets a
 * place comes out, so that every copy of the platform says the same.
 *
 * 1. People before programs. A program is what nobody waits for: an order by the clock, the keys of two lists, the daily check. One of them goes first when it has waited for ten seconds and no
 *    program has a place, so that what is due gets its turn on a day on which people ask without a pause.
 * 2. Among those, whoever has the fewest places is next, and then whoever asked first. Of two questions of one person the second counts as if they had one place already, so somebody who asks ten
 *    things at once stands behind somebody who asks one.
 * 3. Nobody has all places: a person has three at most, and one is always left for others where there is more than one. Programs together leave one for people.
 */
import type { DataPeopleOnly } from '@nexgile/platform-client'
import { nextCronTime } from '@nexgile/shared/automations/cron-next'

export interface TurnRow {
  id: string
  /** Null: a program of the organisation, which is nobody. */
  userId: string | null
  isProgram: boolean
  askedAt: number
  /** Null: it waits. */
  tookAt: number | null
}

/** Questions of one person at one source at the same time, whatever the source takes. */
export const PERSON_PLACES = 3
/** After so long a program goes before people, one at a time. */
export const PROGRAM_WAITS_MS = 10_000
/** A source that answers slower than usual gets half. */
export const placesNow = (atOnce: number, isSlow: boolean): number => (isSlow ? Math.max(1, Math.floor(atOnce / 2)) : atOnce)
export const placesOfPerson = (places: number): number => Math.max(1, Math.min(PERSON_PLACES, places - 1))
export const placesOfPrograms = (places: number, isSlow: boolean): number => (isSlow ? 1 : Math.max(1, places - 1))

/** Those who wait, the next one first. */
export function inOrder(turns: readonly TurnRow[]): TurnRow[] {
  const held = new Map<string, number>()
  const ownerOf = ({ userId, isProgram }: TurnRow): string => `${isProgram ? 'program' : 'person'}/${userId ?? ''}`
  for (const turn of turns) if (turn.tookAt !== null) held.set(ownerOf(turn), (held.get(ownerOf(turn)) ?? 0) + 1)
  const byAge = (a: TurnRow, b: TurnRow): number => a.askedAt - b.askedAt || (a.id < b.id ? -1 : 1)
  const ranked = turns.filter(({ tookAt }) => tookAt === null).toSorted(byAge).map((turn) => {
    const rank = held.get(ownerOf(turn)) ?? 0
    held.set(ownerOf(turn), rank + 1)
    return { turn, rank }
  })
  return ranked.toSorted((a, b) => Number(a.turn.isProgram) - Number(b.turn.isProgram) || a.rank - b.rank || byAge(a.turn, b.turn)).map(({ turn }) => turn)
}

export interface Places {
  /** All of them, as it is now. */
  places: number
  isSlow: boolean
  now: number
}
/** Who gets a place now. `only`: no more than so many of them, for a source that is tried out. */
export function whoIsNext(turns: readonly TurnRow[], { places, isSlow, now }: Places, only = Infinity): TurnRow[] {
  const held = turns.filter(({ tookAt }) => tookAt !== null)
  let free = Math.min(only, places - held.length)
  const ofPerson = new Map<string, number>()
  for (const { userId, isProgram } of held) if (!isProgram) ofPerson.set(userId ?? '', (ofPerson.get(userId ?? '') ?? 0) + 1)
  let ofPrograms = held.filter(({ isProgram }) => isProgram).length
  const next: TurnRow[] = []
  const line = inOrder(turns)
  // with one place alone everybody would stand behind each of them
  const late = places > 1 && ofPrograms === 0 ? line.find(({ isProgram, askedAt }) => isProgram && now - askedAt >= PROGRAM_WAITS_MS) : undefined
  for (const turn of late ? [late, ...line.filter((one) => one !== late)] : line) {
    if (free <= 0) break
    const own = ofPerson.get(turn.userId ?? '') ?? 0
    if (turn.isProgram ? ofPrograms >= placesOfPrograms(places, isSlow) : own >= placesOfPerson(places)) continue
    if (turn.isProgram) ofPrograms++
    else ofPerson.set(turn.userId ?? '', own + 1)
    next.push(turn)
    free--
  }
  return next
}

/** So many others get a place before this one, as it looks now: programs that have waited for long are not counted for people. Null: it does not wait. */
export function beforeIt(turns: readonly TurnRow[], id: string): number | null {
  const at = inOrder(turns).findIndex((turn) => turn.id === id)
  return at < 0 ? null : at
}

// ── the work of an hour ──────────────────────────────────────────────────────

/** Milliseconds by the minute since 1970. */
export type Work = Readonly<Record<string, number>>
const MINUTE_MS = 60_000
const HOUR_MINUTES = 60
/** Programs leave a quarter of the work of an hour to people. */
const OF_PROGRAMS = 0.75

const inTheHour = (work: Work, at: number): Array<[number, number]> => {
  const now = Math.floor(at / MINUTE_MS)
  return Object.entries(work).map(([minute, ms]): [number, number] => [Number(minute), ms]).filter(([minute]) => minute > now - HOUR_MINUTES && minute <= now).sort(([a], [b]) => a - b)
}
export const withWork = (work: Work, at: number, ms: number): Work => {
  const now = Math.floor(at / MINUTE_MS)
  const before = Object.fromEntries(inTheHour(work, at))
  return { ...before, [now]: (before[now] ?? 0) + Math.max(0, Math.round(ms)) }
}
export const workOfHour = (work: Work, at: number): number => inTheHour(work, at).reduce((sum, [, ms]) => sum + ms, 0)

/** Null: there is some left. Otherwise when the next question fits. `runningMs`: the work of those that run. */
export function hourIsFull(work: Work, { hourMinutes, isProgram, runningMs, at }: { hourMinutes: number | null; isProgram: boolean; runningMs: number; at: number }): number | null {
  if (hourMinutes === null) return null
  const most = hourMinutes * MINUTE_MS * (isProgram ? OF_PROGRAMS : 1)
  let left = workOfHour(work, at) + runningMs
  if (left < most) return null
  for (const [minute, ms] of inTheHour(work, at)) {
    left -= ms
    if (left < most) return (minute + HOUR_MINUTES) * MINUTE_MS
  }
  // what runs is more than an hour may have: it will have ended, or an hour passes
  return at + MINUTE_MS
}

// ── a source that is away, and one that is slow ──────────────────────────────

/** A source that is away is tried once in so long. */
export const TRIED_EVERY_MS = 30_000

/** So many questions say how a source is. */
const ENOUGH = 5
/** So much slower is slower, and not so much any more is as usual again. */
const SLOW = { from: 3, until: 2 } as const
/** Nobody notices what stays below it. */
const SLOW_MS = 2_000
const middle = (numbers: readonly number[]): number => numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)]!
/**
 * How many times longer a source takes now than it usually does. Null: as long as usual, or nobody can say it. `recent`: the last questions, each beside what questions to the same tables usually
 * take, so that a large question is not taken for a slow source.
 */
export function slowerBy(recent: ReadonlyArray<{ ms: number; usualMs: number }>, wasSlow: boolean): number | null {
  if (recent.length < ENOUGH) return null
  const times = middle(recent.map(({ ms, usualMs }) => ms / Math.max(1, usualMs)))
  if (times < (wasSlow ? SLOW.until : SLOW.from) || middle(recent.map(({ ms }) => ms)) < SLOW_MS) return null
  return Math.round(times * 10) / 10
}

// ── hours for people alone ───────────────────────────────────────────────────

const minuteOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** The day of the week (1 is Monday) and the minute of the day there. */
function wallIn(timeZone: string, at: number): { day: number; minute: number } {
  const of = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', weekday: 'short', hour: 'numeric', minute: 'numeric' }).formatToParts(at).map(({ type, value }) => [type, value]))
  return { day: WEEKDAYS.indexOf(of.weekday!) + 1, minute: Number(of.hour) * 60 + Number(of.minute) }
}
/** Null: programs may ask. Otherwise when they may again. */
export function onlyPeopleUntil(hours: DataPeopleOnly | null, at: number): number | null {
  if (hours === null) return null
  const { days, timeZone } = hours
  const [from, to] = [minuteOf(hours.from), minuteOf(hours.to)]
  const { day, minute } = wallIn(timeZone, at)
  // the day on which they begin counts, also when they go on behind midnight. From and to at the same time are a whole day
  const isOvernight = to <= from
  const isSo = (days.includes(day) && minute >= from && (isOvernight || minute < to)) || (isOvernight && days.includes(day === 1 ? 7 : day - 1) && minute < to)
  if (!isSo) return null
  const end = nextCronTime(`${to % 60} ${Math.floor(to / 60)} * * *`, timeZone, new Date(at))!.getTime()
  // the next ones begin at the same moment
  return from === to && onlyPeopleUntil(hours, end) !== null && days.length < 7 ? onlyPeopleUntil(hours, end) : end
}
