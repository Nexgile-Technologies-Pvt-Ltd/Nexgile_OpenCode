/**
 * When agents may reach somebody by telephone (`nightRest` of an area, docs/agents/night-rest.md): from when until when, and on which days not. It goes by the
 * clock on the wall where the telephone is, and where several clocks can be meant, by all of them at once. Pure: nothing is read here, and nothing is kept.
 */
import { holidayCalendars, holidayOn, isHolidayPlace } from '@nexgile/agent-spec/holidays'
import { answerTimes, hoursOf, type Weekday, WEEKDAYS, type WorkWeek } from '@nexgile/agent-spec/work-times'
import { z } from 'zod'
import { formsOf } from '../said-no/marks.ts'

/** What somebody has in mind who says "not at night": it is what the laws of most countries say about calls for advertising and about money that is owed. */
export const USUAL_HOURS = '08:00-20:00'
export const FREE_DAYS = [...WEEKDAYS, 'holidays'] as const
export type FreeDay = (typeof FREE_DAYS)[number]
export const USUAL_FREE: readonly FreeDay[] = ['sun', 'holidays']

const MOST_NAMED = 200
/** `outage-warning`, or one action of it: `outage-warning/send-text`. */
const ACTION = /^[a-z0-9][a-z0-9_.-]{0,99}(?:\/[a-z0-9][a-z0-9_.-]{0,99})?$/i
const Names = z
  .array(z.string().regex(ACTION, 'is neither a package nor one of its actions: "outage-warning", or "outage-warning/send-text"'))
  .max(MOST_NAMED)
  .refine((all) => new Set(all).size === all.length, 'names one twice')

const hasOneDay = (hours: string): boolean => {
  const found = hoursOf(hours)
  return found !== null && found.to <= 1_440
}

export const nightRestSchema = z
  .strictObject({
    hours: z
      .string()
      .refine(hasOneDay, 'are no hours of one day: from and until, such as "08:00-20:00"')
      .describe('From and until: the time of the day in which a message may reach somebody, such as "08:00-20:00". It counts by the clock where the telephone is.')
      .optional(),
    freeDays: z
      .array(z.enum(FREE_DAYS))
      .refine((days) => new Set(days).size === days.length, 'names a day twice')
      .refine((days) => WEEKDAYS.some((day) => !days.includes(day)), 'leaves no day on which anything may go out')
      .describe('The days on which nothing goes out. Without it: Sundays and public holidays.')
      .optional(),
    emails: z.boolean().describe('The same counts for emails to people outside of the company.').optional(),
    always: Names.describe('What may go out at any hour: a package, or one action of it. For a code for a sign-in, or a warning that cannot wait.').optional(),
    counts: Names.describe('Actions that reach a telephone without having its number, because the system over there looks it up.').optional(),
    numbers: z
      .array(z.string().refine((number) => Array.isArray(formsOf({ kind: 'phone', is: number })), 'is no telephone number with its country, such as "+49 170 1234567"'))
      .max(MOST_NAMED)
      .describe('Telephones that may ring at any hour, such as the one of whoever is on call.')
      .optional(),
  })
  .refine(({ hours, ...more }) => hours !== undefined || Object.values(more).every((one) => one === undefined), 'say nothing without `hours`')

/** Nothing in it: nobody has said anything, and everything goes out as soon as it is ready. */
export interface NightRest {
  hours?: string
  freeDays?: FreeDay[]
  emails?: boolean
  always?: string[]
  counts?: string[]
  numbers?: string[]
}
export const NO_NIGHT_REST: NightRest = {}

/** Where a message arrives. `holidays`: whose public holidays count. Of several places, a day is free when it is free in all of them. None: nobody knows them here. */
export interface Place {
  zones: readonly [string, ...string[]]
  holidays: readonly string[]
}

/** Why it does not go out at this moment. */
export type WhyNotNow = 'early' | 'late' | 'day' | 'holiday'
export interface NotNowThere {
  until: Date
  because: WhyNotNow
  /** The clock by which it is the wrong time. */
  zone: string
  /** Every clock that was asked, and no others: this one is right by all of them. */
  zones: string[]
}

const MINUTE = 60_000
const DAY_MS = 86_400_000
/** Two clocks that are ten hours apart can have no hour in common. Whoever looks for longer than this finds none. */
const LOOK_AHEAD_MS = 21 * DAY_MS

/**
 * The public holidays for a telephone in this country: of the region that the area has named, when that lies in it. Otherwise those of the whole country, and
 * where each region has its own, such as in Germany, the days that are free in every one.
 */
export function holidaysOf(country: string, ofArea: string | undefined): readonly string[] {
  const calendar = holidayCalendars().find(({ id }) => id === country.toLowerCase())
  if (!calendar) return []
  const places = [calendar.id, ...calendar.regions.map(({ id }) => id)]
  if (ofArea !== undefined && places.includes(ofArea)) return [ofArea]
  return isHolidayPlace(calendar.id) ? [calendar.id] : places.slice(1)
}

interface Local { day: string; weekday: Weekday; minute: number }
function localAt(at: number, timeZone: string): Local {
  const of = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, calendar: 'iso8601', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map(({ type, value }) => [type, value]),
  )
  const day = `${of.year!.padStart(4, '0')}-${of.month}-${of.day}`
  return { day, weekday: WEEKDAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!, minute: Number(of.hour) * 60 + Number(of.minute) }
}

/**
 * Null: it may go out now. Otherwise the first moment at which it may, and why not now. `hours` and `freeDays` as the area has said them.
 *
 * With several clocks the moment is right by all of them. Where there is none, such as from nine to five by the clocks of a country that is ten hours wide,
 * the one of most people there counts alone: a rule by which a message never goes out would help nobody.
 */
export function notNowThere({ hours = USUAL_HOURS, freeDays = [...USUAL_FREE] }: Pick<NightRest, 'hours' | 'freeDays'>, places: readonly Place[], now: Date): NotNowThere | null {
  const week: WorkWeek = Object.fromEntries(WEEKDAYS.filter((day) => !freeDays.includes(day)).map((day) => [day, hours]))
  const clocks = places.flatMap(({ zones, holidays }) => {
    const isHoliday = (day: string): boolean => holidays.length > 0 && freeDays.includes('holidays') && holidays.every((place) => holidayOn(place, Date.parse(`${day}T00:00:00Z`)) !== null)
    return zones.map((zone, nth) => {
      const times = answerTimes('working_hours', { week, timeZone: zone, isFree: isHoliday })
      // the first millisecond that counts ends one behind the moment that is looked for
      return { zone, isOfMost: nth === 0, isHoliday, from: (at: number): number => times.later(new Date(at), 1).getTime() - 1 }
    })
  })
  if (clocks.length === 0) return null
  // the clocks of all, then of each country the one of most people, and then one alone
  for (const asked of [clocks, clocks.filter(({ isOfMost }) => isOfMost), clocks.slice(0, 1)]) {
    for (let at = now.getTime(); at - now.getTime() <= LOOK_AHEAD_MS; ) {
      const next = Math.max(...asked.map(({ from }) => from(at)))
      if (next !== at) {
        at = next
        continue
      }
      if (at === now.getTime()) return null
      const wrong = asked.find(({ from }) => from(now.getTime()) > now.getTime())!
      const here = localAt(now.getTime(), wrong.zone)
      const because = wrong.isHoliday(here.day) ? 'holiday' : freeDays.includes(here.weekday) ? 'day' : here.minute < hoursOf(hours)!.from ? 'early' : 'late'
      return { until: new Date(at), because, zone: wrong.zone, zones: [...new Set(asked.map(({ zone }) => zone))] }
    }
  }
  // a calendar on which three weeks are free: nobody has one, and nothing waits for ever
  return null
}

/** `package/action` or its package stands in the list. */
export const isNamedIn = (names: readonly string[] | undefined, packageName: string, actionId: string): boolean =>
  names !== undefined && (names.includes(packageName) || names.includes(`${packageName}/${actionId}`))

/** What the clock on a wall shows there, to the minute, for a sentence. */
export function clockThere(at: Date, timeZone: string): { time: string; day: string; weekday: Weekday } {
  const { minute, day, weekday } = localAt(Math.floor(at.getTime() / MINUTE) * MINUTE, timeZone)
  return { time: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`, day, weekday }
}
