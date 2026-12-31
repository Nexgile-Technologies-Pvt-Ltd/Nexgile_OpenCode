/**
 * How often a run that failed is tried again as a whole, and when (STP-5, #2173): as the package says it for a start (`try_again`), an area for a
 * schedule, and a program with its request. docs/agents/tries.md is the page.
 */
import { MOST_TRIES_AGAIN, type SafeAgain, type TryAgain } from '@nexgile/agent-spec/schema'
import { DurationSchema, durationMs } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { JsonObject } from '../contracts/index.ts'
import { nextTime } from '../triggers/schedule.ts'

/** Which failures are tried again. `any` leaves out what a rule or a person has refused, as the others do. */
export const TRIED_FAILURES = ['system_away', 'time_up', 'any'] as const
export type TriedFailure = (typeof TRIED_FAILURES)[number]
/** What counts when nothing is said. */
export const USUAL_FAILURES: readonly TriedFailure[] = ['system_away', 'time_up']

/**
 * How a try begins. `unchanged`: at the beginning, and only when no run of the series has changed anything outside. The two others are there only
 * where the package says that they are safe (`safe_again`).
 */
export const BEGINNINGS = ['unchanged', 'from_start', 'from_failed_step'] as const satisfies ReadonlyArray<'unchanged' | SafeAgain>
export type Beginning = (typeof BEGINNINGS)[number]

const MINUTE = 60_000
export const USUAL_PAUSE = '30m'
/** A system that is away gets a moment. */
const LEAST_PAUSE_MS = 10_000
/** Also the longest that a pause becomes when each one is twice as long. */
export const LONGEST_PAUSE_MS = 24 * 60 * MINUTE

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/
export const isClock = (value: string): boolean => CLOCK.test(value)

const Pause = DurationSchema.superRefine((value, ctx) => {
  const ms = durationMs(value)
  if (ms !== null && (ms < LEAST_PAUSE_MS || ms > LONGEST_PAUSE_MS)) ctx.addIssue({ code: 'custom', message: 'has to be between "10s" and "24h"' })
})
/** `06:00`, the next time that a clock shows it, or `4h` after the time for which the first run was planned. */
const NotAfter = z.string().refine((value) => isClock(value) || durationMs(value) !== null, 'has to be a time such as "06:00", or a duration such as "4h"')

export const tryAgainSchema = z.strictObject({
  times: z.int().min(0).max(MOST_TRIES_AGAIN).describe('How often it is tried again after the first run. 0: never, also when the package says otherwise.'),
  pause: Pause.describe('The time between the end of a try and the next one: 30m without it.').optional(),
  longer: z.boolean().describe('Each pause is twice as long as the one before, up to a day.').optional(),
  notAfter: NotAfter.describe('No try begins later: at a time of the day such as "06:00" in the zone of the schedule, or so long after the planned time, such as "4h".').optional(),
  errors: z.array(z.enum(TRIED_FAILURES)).min(1).max(TRIED_FAILURES.length).refine((all) => new Set(all).size === all.length, 'names one twice')
    .describe('Which failures are tried again: a system was away, the time was up, or any. What a rule or a person has refused is never tried again. Without it, the first two.').optional(),
  begins: z.enum(BEGINNINGS).describe('How a try begins: "unchanged", at the beginning and only when nothing was changed outside yet, or in a way that the package calls safe. Without it, as the package says.').optional(),
  tellEach: z.boolean().describe('The operators are told at each try that failed, and not only after the last one.').optional(),
})
export type TryAgainSetting = z.output<typeof tryAgainSchema>

/** What a series goes by, as it was when its first run began. */
export interface SeriesSetting {
  times: number
  pauseMs: number
  longer: boolean
  errors: TriedFailure[]
  begins: Beginning
  tellsEach: boolean
  /** As it was said. The series has the moment that comes of it. */
  notAfter: string | null
}

/** What the file of a workflow says about one of its starts. */
export const ofPackage = ({ times, pause, longer, not_after: notAfter, errors, tell_each: tellEach }: TryAgain): TryAgainSetting => ({
  times, ...(pause !== undefined && { pause }), ...(longer !== undefined && { longer }), ...(notAfter !== undefined && { notAfter }), ...(errors !== undefined && { errors: [...errors] }), ...(tellEach !== undefined && { tellEach }),
})

/** Why an area or a program cannot let a try begin like this, or null. */
export function whyNotBegins(begins: Beginning | undefined, safe: SafeAgain | undefined): string | null {
  if (begins === undefined || begins === 'unchanged' || begins === safe) return null
  return begins === 'from_start'
    ? 'needs the word of the package that this workflow can be done again from its beginning ("safe_again: from_start"), and it does not say so'
    : 'needs the word of the package that this workflow can go on from the step that failed ("safe_again: from_failed_step"), and it does not say so'
}

/** Null: the run is not tried again. `safe`: what the release of the run calls safe, whatever was said before it came. */
export function seriesOf(setting: TryAgainSetting | null, safe: SafeAgain | undefined): SeriesSetting | null {
  if (!setting || setting.times === 0) return null
  const { times, pause = USUAL_PAUSE, longer = false, errors = USUAL_FAILURES, begins = safe ?? 'unchanged', tellEach = false, notAfter = null } = setting
  return { notAfter, times, pauseMs: durationMs(pause)!, longer, errors: [...errors], begins: whyNotBegins(begins, safe) === null ? begins : 'unchanged', tellsEach: tellEach }
}

/** Until when a try may begin. Null: however late it is. */
export function lastMoment(notAfter: string | null, plannedAt: Date, timeZone: string): Date | null {
  if (notAfter === null) return null
  const [, hour, minute] = CLOCK.exec(notAfter) ?? []
  if (hour === undefined) return new Date(plannedAt.getTime() + durationMs(notAfter)!)
  return nextTime({ cron: `${Number(minute)} ${Number(hour)} * * *`, timeZone }, plannedAt)
}

/** `called`: the title of the workflow, for a start that has none of its own. Whoever reads of the end of the series gets no id of a file. */
export const asJson = (setting: SeriesSetting, called?: string): JsonObject => ({ ...setting, ...(called !== undefined && { called }) })
