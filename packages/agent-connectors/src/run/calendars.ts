/** What the calendars of all office suites have in common: when people are free, and what a person may write about a series. */
import { BadInput } from '../calls/fill.ts'
import type { JsonObject } from '../json.ts'
import { addressesIn, timeIn } from './asking.ts'
import { isText } from './common.ts'
import { DAY, dateOf, dayAt, MINUTE, minuteIn, momentAt, weekday, written, zoneIn } from './clock.ts'

const WORK_DAYS = [1, 2, 3, 4, 5]
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

export interface AskedTimes {
  people: string[]
  from: number
  until: number
  zone: string
  /** The hours of each day in which a meeting can be. */
  open: Array<[number, number]>
  /** How long it has to be, in thousandths of a second. */
  length: number
}
/** What `find-free-times` was asked. `most`: so many calendars, and so many days, are the most. */
export async function askedTimes(input: JsonObject, ownZone: () => Promise<string>, most: { calendars: number; who: string }): Promise<AskedTimes> {
  const people = addressesIn(input.people)
  if (people.length === 0) throw new BadInput('Say for whom.')
  if (people.length > most.calendars) throw new BadInput(`These are ${people.length} calendars, and ${most.who} looks at ${most.calendars} at once.`)
  const [from, until] = [Math.max(timeIn(input.from, 'from'), 0), timeIn(input.until, 'until')]
  if (until <= from) throw new BadInput('"until" is not later than "from".')
  if (until - from > 90 * DAY) throw new BadInput(`This is a longer time than ${most.who} looks at: take at most 90 days.`)
  const zone = zoneIn(input.zone) ?? (await ownZone())
  const [opens, closes] = [minuteIn(input.dayFrom, 'dayFrom', 0), minuteIn(input.dayUntil, 'dayUntil', 24 * 60)]
  if (closes <= opens) throw new BadInput('"dayUntil" is not later than "dayFrom".')
  const days = Array.isArray(input.days) && input.days.length > 0 ? input.days.map((day) => DAYS.indexOf(String(day)) + 1) : WORK_DAYS
  return { people, from, until, zone, open: openTimes(from, until, zone, days, opens, closes), length: Number(input.minutes) * MINUTE }
}
/** The hours of each day in which a meeting can be, joined where one goes on into the next. */
function openTimes(from: number, until: number, zone: string, days: readonly number[], opens: number, closes: number): Array<[number, number]> {
  const open: Array<[number, number]> = []
  for (let day = dayAt(from, zone); day <= dayAt(until, zone); day++) {
    if (!days.includes(weekday(day))) continue
    const start = Math.max(from, momentAt(day, opens, zone))
    const end = Math.min(until, closes === 24 * 60 ? momentAt(day + 1, 0, zone) : momentAt(day, closes, zone))
    if (end <= start) continue
    if (open.at(-1)?.[1] === start) open.at(-1)![1] = end
    else open.push([start, end])
  }
  return open
}

/** The times that are long enough and in which nobody is busy. One more than `limit` says that there are more. */
export function freeTimes({ zone, open, length }: Pick<AskedTimes, 'zone' | 'open' | 'length'>, spans: ReadonlyArray<readonly [from: number, until: number]>, limit: number): JsonObject[] {
  const busy = [...spans].sort(([a], [b]) => a - b)
  const free: JsonObject[] = []
  const add = (start: number, end: number): void => {
    if (end - start >= length) free.push({ from: written(start, zone), until: written(end, zone), minutes: Math.floor((end - start) / MINUTE) })
  }
  for (const [start, end] of open) {
    let at = start
    for (const [begins, ends] of busy) {
      if (begins >= end) break
      if (ends <= at) continue
      add(at, begins)
      at = Math.max(at, ends)
    }
    add(at, end)
    if (free.length > limit) break
  }
  return free
}
/** Nobody is free only because nobody can see their calendar. */
export function mustKnow(wrong: readonly string[]): void {
  if (wrong.length > 0) throw new BadInput(`Nobody knows when everybody is free. ${wrong.slice(0, 5).join('; ')}.`)
}

/** From when until when an event would be, in thousandths of a second. */
export const newSpan = (input: JsonObject): readonly [from: number, until: number] => [timeIn(input.from, 'from'), timeIn(input.until, 'until')]
/** The same of one that is there. One that only begins at another time stays as long as it was. */
export function movedSpan(input: JsonObject, [begins, ends]: readonly [from: number, until: number]): readonly [from: number, until: number] {
  const from = isText(input.from) ? timeIn(input.from, 'from') : begins
  return [from, isText(input.until) ? timeIn(input.until, 'until') : from + (ends - begins)]
}

/** A whole series changes its hours only. With another first day the dates before it would be gone, and one of every week would still come on its old day. */
export function mustKeepDay(first: number, from: number, zone: string): void {
  if (dayAt(first, zone) === dayAt(from, zone)) return
  throw new BadInput(`This is a whole series, and it began on ${dateOf(dayAt(first, zone))}. To change its hours, write that day with the new hours. For another day, change single dates by their own numbers, or cancel the series and make a new one.`)
}

/** What a person wrote stays what they wrote, where a calendar shows its text as a page. */
export const asPage = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r?\n/g, '<br>')
/** Whether a program would read signs of a page in it. */
export const looksLikePage = (text: string): boolean => /<[a-z!/]|&#?\w+;/i.test(text)
