/**
 * When people of an area work (`workingTime`, docs/agents/approvals.md#only-while-people-work), and how the time of an answer runs there. A package says
 * which part of the time counts (`clock`), and the area says what that is: its hours on each day of the week, the public holidays of its place, and the days on
 * which the company is closed.
 *
 * The holidays are the ones that schedules leave out: rules of this program for every year, so no service has to answer.
 */
import { holidayOn, isHolidayPlace } from '@nexgile/agent-spec/holidays'
import type { AnswerClock } from '@nexgile/agent-spec/schema'
import { type AnswerTimes, answerTimes, hoursOf, USUAL_WEEK, WEEKDAYS, type WorkWeek } from '@nexgile/agent-spec/work-times'
import { z } from 'zod'

export { ALL_TIME, type AnswerTimes, USUAL_WEEK, type Weekday, WEEKDAYS, type WorkWeek } from '@nexgile/agent-spec/work-times'
export type { AnswerClock } from '@nexgile/agent-spec/schema'
export { dateOf, momentAt, onClock, timeWords, weekdayOf } from './on-the-wall.ts'

/** Days that somebody has named: as many as a schedule can leave out. */
export const MOST_CLOSED_DAYS = 400

const Hours = z
  .string()
  .refine((text) => hoursOf(text) !== null, 'are no hours: from and until, such as "09:00-17:00". A night shift ends on the next day: "22:00-06:00". "24:00" is the end of a day')
  .describe('From and until: "09:00-17:00", "22:00-06:00", "00:00-24:00".')
  .optional()

export const workingTimeSchema = z.strictObject({
  week: z
    .strictObject({ mon: Hours, tue: Hours, wed: Hours, thu: Hours, fri: Hours, sat: Hours, sun: Hours })
    .refine((week) => Object.values(week).some((hours) => hours !== undefined), 'names no day on which somebody works')
    .transform((week): WorkWeek => Object.fromEntries(Object.entries(week).filter(([, hours]) => hours !== undefined)))
    .describe('The days on which people work, and their hours. A day that is not there is free. Without it: Monday to Friday, 09:00-17:00.')
    .optional(),
  holidays: z.string().refine(isHolidayPlace, 'is no place whose public holidays are known here. "de-be" is Berlin in Germany').describe('The public holidays of a country, or of one of its regions: de-be, at, fr-met.').optional(),
  closed: z
    .array(z.iso.date())
    .max(MOST_CLOSED_DAYS)
    .refine((days) => new Set(days).size === days.length, 'names a day twice')
    .describe('Days on which nobody works, whatever day of the week it is: 2027-12-24.')
    .optional(),
})
/** Nothing in it: nobody has said anything about it, and a usual week counts where a package asks. */
export interface WorkingTime {
  week?: WorkWeek
  holidays?: string
  closed?: string[]
}
export const NOTHING_SAID: WorkingTime = {}
export const saysWhen = (time: WorkingTime): boolean => Object.keys(time).length > 0

/** The days on which nobody works, of this area. */
const freeIn = ({ holidays, closed = [] }: WorkingTime): ((day: string) => boolean) => {
  const own = new Set(closed)
  return (day) => own.has(day) || (holidays !== undefined && holidayOn(holidays, Date.parse(`${day}T00:00:00Z`)) !== null)
}

/** Whether somebody works there on this day, such as `2027-12-24`. */
export const isWorkDay = (time: WorkingTime, day: string): boolean => (time.week ?? USUAL_WEEK)[WEEKDAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!] !== undefined && !freeIn(time)(day)

/** What an approval or a question asks. */
export interface WorkTimes {
  /** How the time runs in an area when this part of it counts. Without a word, every hour counts. */
  times(areaId: string, clock: AnswerClock | null | undefined): AnswerTimes
  /**
   * Which part of the time counts for what the Runtime asks by itself, without a word of a package: working days, once the area has said when its people work.
   * Before, every hour counts, as it always did.
   */
  ours(areaId: string): AnswerClock | null
}

/** `of`: what holds in the area now. It is read each time, so a change holds for the next question. */
export const workTimes = (of: (areaId: string) => { said: WorkingTime; timeZone: string }): WorkTimes => ({
  times(areaId, clock) {
    if (!clock) return answerTimes(null, { week: USUAL_WEEK, timeZone: 'UTC' })
    const { said, timeZone } = of(areaId)
    return answerTimes(clock, { week: said.week ?? USUAL_WEEK, timeZone, isFree: freeIn(said) })
  },
  ours: (areaId) => (saysWhen(of(areaId).said) ? 'working_days' : null),
})

/** The part that asks people. */
type Asks = { times?(areaId: string, clock: AnswerClock | undefined): AnswerTimes }

/** How the time of an answer runs, for whoever asks. */
export const timesOfAnswer = (asks: Asks, areaId: string, clock: AnswerClock | undefined): AnswerTimes =>
  asks.times?.(areaId, clock) ?? USUAL_TIMES.times(areaId, clock)

/** So long somebody may take: until the stand-in is asked, and until it is over. `clock`: which part of the time counts. */
export interface AnswerLengths {
  deadlineMs: number
  endMs: number
  clock?: AnswerClock
}

/** The same as moments, for a request that is asked now. */
export function answerUntil(asks: Asks, areaId: string, now: Date, { deadlineMs, endMs, clock }: AnswerLengths): { deadline: string; end: string; clock?: AnswerClock } {
  const times = timesOfAnswer(asks, areaId, clock)
  return { deadline: times.later(now, deadlineMs).toISOString(), end: times.later(now, endMs).toISOString(), ...(clock !== undefined && { clock }) }
}

/** Where nobody can say anything: a usual week, by the clock of UTC. */
export const USUAL_TIMES: WorkTimes = workTimes(() => ({ said: NOTHING_SAID, timeZone: 'UTC' }))
