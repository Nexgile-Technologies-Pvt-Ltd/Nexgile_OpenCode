/**
 * What one task may use (AUT-5): the cost of a run, runs in an hour and in a day, the cost of a month, how many runs work at the same time,
 * and after how many starts in a row that came to nothing it switches itself off.
 *
 * - Hours, days and months are those of the clock in the workspace's time zone, not the last sixty minutes: at the full hour there is room again.
 * - A task has the limits that somebody chose for it (`limits` in automations.json). What nobody chose comes from the standards: stricter for a
 *   task that something from outside starts, and never below what its own schedule needs.
 * - A task that was there before there were limits never gets less than what it used until then (`TaskFloor`), so none of them stops.
 *
 * Pure and browser-safe: the workspace decides with it, and the task's page shows it.
 */
import { z } from 'zod'

/** What a value may be at most. */
export const TASK_LIMIT_MAX = { runUsd: 1_000, perHour: 10_000, perDay: 100_000, monthUsd: 100_000, atOnce: 100, offAfter: 10_000 } as const

const money = (max: number) => z.number().min(0).max(max).nullable()
const count = (min: number, max: number) => z.number().int().min(min).max(max).nullable()

/** `null`: no limit. `0`: nothing starts. */
export const taskLimitsSchema = z.strictObject({
  /** US dollars that one run may cost. It is stopped after the step that reached it. */
  runUsd: money(TASK_LIMIT_MAX.runUsd),
  perHour: count(0, TASK_LIMIT_MAX.perHour),
  perDay: count(0, TASK_LIMIT_MAX.perDay),
  /** US dollars that its runs may cost together in a month. */
  monthUsd: money(TASK_LIMIT_MAX.monthUsd),
  /** Runs that work at the same time. */
  atOnce: count(0, TASK_LIMIT_MAX.atOnce),
  /** It switches itself off after this many starts in a row that were skipped by a limit, or that failed. */
  offAfter: count(1, TASK_LIMIT_MAX.offAfter),
  /** What becomes of a start while the hour or the day is full. */
  whenFull: z.enum(['skip', 'wait']),
})
export type TaskLimits = z.infer<typeof taskLimitsSchema>
/** As a matcher of automations.json holds them: what is missing comes from the standards. */
export const chosenTaskLimitsSchema = taskLimitsSchema.partial()
export type ChosenTaskLimits = z.infer<typeof chosenTaskLimitsSchema>

/**
 * What starts it decides the standards: only its times and people (`schedule`), something from outside as well (`outside`: its address, an
 * event of GitHub, its wake link), or something that happens in the workspace (`event`).
 */
export const TASK_LIMIT_KINDS = ['schedule', 'outside', 'event'] as const
export type TaskLimitKind = (typeof TASK_LIMIT_KINDS)[number]

export const TASK_LIMIT_STANDARDS: Readonly<Record<TaskLimitKind, TaskLimits>> = {
  schedule: { runUsd: 5, perHour: 12, perDay: 50, monthUsd: 100, atOnce: 3, offAfter: 20, whenFull: 'skip' },
  outside: { runUsd: 2, perHour: 6, perDay: 20, monthUsd: 60, atOnce: 2, offAfter: 100, whenFull: 'skip' },
  // What happens in the workspace itself had no limit and gets one only when somebody sets it
  event: { runUsd: null, perHour: null, perDay: null, monthUsd: null, atOnce: null, offAfter: null, whenFull: 'skip' },
}

/** What a task of before never gets less than. */
export interface TaskFloor {
  runUsd: number
  perHour: number
  perDay: number
  monthUsd: number
  atOnce: number
}

/** How often its own schedule starts it at most. */
export interface ScheduleRate {
  perHour: number
  perDay: number
}

/** The values that one field of a cron expression takes; null for one that is not read here. */
function valuesOf(field: string, size: number): number | null {
  const all = new Set<number>()
  for (const part of field.split(',')) {
    const match = /^(\*|\d{1,2}(?:-\d{1,2})?)(?:\/(\d{1,3}))?$/.exec(part)
    if (!match) return null
    const [, range, stepText] = match
    const step = stepText === undefined ? 1 : Number(stepText)
    if (step < 1) return null
    const [first, last] = range === '*' ? [0, size - 1] : range!.includes('-') ? range!.split('-').map(Number) : [Number(range), stepText === undefined ? Number(range) : size - 1]
    if (first! >= size || last! >= size) return null
    for (let value = first!; value <= last!; value += step) all.add(value)
  }
  return all.size
}

/** How often a 5-field cron expression starts a task in an hour and in a day at most. One that is not understood counts as every minute. */
export function scheduleRate(cron: string | undefined, runAt?: string): ScheduleRate {
  if (runAt) return { perHour: 1, perDay: 1 }
  if (!cron) return { perHour: 0, perDay: 0 }
  const [minute = '', hour = ''] = cron.trim().split(/\s+/)
  const perHour = valuesOf(minute, 60) ?? 60
  return { perHour, perDay: perHour * (valuesOf(hour, 24) ?? 24) }
}

/** The limits of a task for which nobody chose any. */
export function standardLimits(kind: TaskLimitKind, rate: ScheduleRate, floor?: TaskFloor): TaskLimits {
  const standard = TASK_LIMIT_STANDARDS[kind]
  if (kind === 'event') return { ...standard }
  const most = (value: number | null, ...others: Array<number | undefined>) => (value === null ? null : Math.max(value, ...others.map((other) => other ?? 0)))
  return {
    ...standard,
    // half as much again as its schedule needs, so that somebody can start it by hand too
    perHour: most(standard.perHour, Math.ceil(rate.perHour * 1.5), floor?.perHour),
    perDay: most(standard.perDay, Math.ceil(rate.perDay * 1.5), floor?.perDay),
    runUsd: most(standard.runUsd, floor?.runUsd),
    monthUsd: most(standard.monthUsd, floor?.monthUsd),
    atOnce: most(standard.atOnce, floor?.atOnce),
    // it failed as often as it liked until now
    ...(floor ? { offAfter: null } : {}),
  }
}

/** What a task of before used, for its floor and for the note on its page. */
export interface TaskPast {
  /** Its runs: when each began and what it cost. */
  runs: ReadonlyArray<{ at: number; usd: number }>
  /** Something from outside started it already. */
  outside: boolean
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const cents = (usd: number): number => Math.ceil(usd * 100 - 1e-6) / 100

/** The most of `times` that lie within `span` of each other. */
function mostWithin(times: readonly number[], span: number): number {
  const sorted = [...times].sort((a, b) => a - b)
  let most = 0
  for (let from = 0, to = 0; to < sorted.length; to++) {
    while (sorted[to]! - sorted[from]! >= span) from++
    most = Math.max(most, to - from + 1)
  }
  return most
}

/** Three times what it used at its busiest. One that has not run yet, or whose costs are not known, gets room for a large run. */
export function floorOf(past: TaskPast): TaskFloor {
  const times = past.runs.map((run) => run.at)
  const highest = Math.max(0, ...past.runs.map((run) => run.usd))
  let month = 0
  for (const { at } of past.runs) month = Math.max(month, past.runs.reduce((sum, run) => (run.at >= at && run.at < at + 31 * DAY_MS ? sum + run.usd : sum), 0))
  return {
    runUsd: Math.min(TASK_LIMIT_MAX.runUsd, highest > 0 ? cents(highest * 3) : 20),
    monthUsd: Math.min(TASK_LIMIT_MAX.monthUsd, month > 0 ? cents(month * 3) : 300),
    perHour: Math.min(TASK_LIMIT_MAX.perHour, Math.max(past.outside ? 30 : 0, mostWithin(times, HOUR_MS) * 3)),
    perDay: Math.min(TASK_LIMIT_MAX.perDay, Math.max(past.outside ? 150 : 0, mostWithin(times, DAY_MS) * 3)),
    atOnce: 10,
  }
}

/** "Raise for today": higher values until the end of the day. */
export const raisedLimitsSchema = z.strictObject({
  perHour: count(0, TASK_LIMIT_MAX.perHour).optional(),
  perDay: count(0, TASK_LIMIT_MAX.perDay).optional(),
  monthUsd: money(TASK_LIMIT_MAX.monthUsd).optional(),
})
export type RaisedLimits = z.infer<typeof raisedLimitsSchema>

/** Whether `next` lets more happen than `now`, `null` being no limit. */
const isMore = (next: number | null, now: number | null): boolean => now !== null && (next === null || next > now)

/** The limits with what was raised for today: only what is more than the limit itself counts. */
export function withRaised(limits: TaskLimits, raised: RaisedLimits | undefined): TaskLimits {
  if (!raised) return limits
  const out = { ...limits }
  for (const key of ['perHour', 'perDay', 'monthUsd'] as const) {
    const value = raised[key]
    if (value !== undefined && isMore(value, limits[key])) out[key] = value
  }
  return out
}

/** What "Raise for today" offers: twice the runs, and half of the month's money again on top of what is spent. */
export function raiseOffered(limits: TaskLimits, monthUsd: number): Required<RaisedLimits> {
  const twice = (value: number | null, max: number) => (value === null ? null : Math.min(max, Math.max(1, value * 2)))
  return {
    perHour: twice(limits.perHour, TASK_LIMIT_MAX.perHour),
    perDay: twice(limits.perDay, TASK_LIMIT_MAX.perDay),
    monthUsd: limits.monthUsd === null ? null : Math.min(TASK_LIMIT_MAX.monthUsd, Math.ceil(Math.max(limits.monthUsd * 1.5, monthUsd + (limits.runUsd ?? 1)))),
  }
}

// ---- windows of time ----

export interface TaskWindow {
  from: number
  /** The first moment after it. */
  until: number
}

const MINUTE_MS = 60_000
const formats = new Map<string, Intl.DateTimeFormat>()

interface LocalTime {
  /** "2026-12-31" */
  day: string
  /** "2026-12" */
  month: string
  minute: number
  second: number
}

function localTime(at: number, timeZone: string): LocalTime {
  let format = formats.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    formats.set(timeZone, format)
  }
  const parts: Record<string, string> = {}
  for (const { type, value } of format.formatToParts(at)) parts[type] = value
  const month = `${parts.year!.padStart(4, '0')}-${parts.month}`
  return { day: `${month}-${parts.day}`, month, minute: Number(parts.minute), second: Number(parts.second) }
}

/** The first full minute in (from, to] at which `is` holds; it holds at `to`, and once it does it goes on to hold. */
function firstMinute(from: number, to: number, is: (at: number) => boolean): number {
  let before = Math.floor(from / MINUTE_MS)
  let after = Math.ceil(to / MINUTE_MS)
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2)
    if (is(middle * MINUTE_MS)) after = middle
    else before = middle
  }
  return after * MINUTE_MS
}

/** The hour of the clock that `now` is in. The hour that comes twice when the clocks go back is two hours. */
export function hourWindow(now: number, timeZone: string): TaskWindow {
  const { minute } = localTime(now, timeZone)
  const from = Math.floor(now / MINUTE_MS) * MINUTE_MS - minute * MINUTE_MS
  return { from, until: from + HOUR_MS }
}

/** The day that `now` is in, from midnight to midnight: 23 or 25 hours when the clocks change. */
export function dayWindow(now: number, timeZone: string): TaskWindow {
  const { day } = localTime(now, timeZone)
  return {
    from: firstMinute(now - 27 * HOUR_MS, now, (at) => localTime(at, timeZone).day >= day),
    until: firstMinute(now, now + 27 * HOUR_MS, (at) => localTime(at, timeZone).day > day),
  }
}

export function monthWindow(now: number, timeZone: string): TaskWindow {
  const { month } = localTime(now, timeZone)
  return {
    from: firstMinute(now - 33 * DAY_MS, now, (at) => localTime(at, timeZone).month >= month),
    until: firstMinute(now, now + 33 * DAY_MS, (at) => localTime(at, timeZone).month > month),
  }
}

/** The month that `at` is in, as the ledger names it: "2026-12". */
export const monthOf = (at: number, timeZone: string): string => localTime(at, timeZone).month

/** The month before one: "2026-12" of "2027-01". */
export function monthBefore(month: string): string {
  const [year, number] = month.split('-').map(Number) as [number, number]
  return number === 1 ? `${String(year - 1).padStart(4, '0')}-12` : `${String(year).padStart(4, '0')}-${String(number - 1).padStart(2, '0')}`
}

// ---- whether a run may start ----

/** Which limit a start met. `unknown`: what the task used cannot be read, so its money cannot be held. */
export const TASK_LIMIT_NAMES = ['run', 'hour', 'day', 'month', 'at_once', 'unknown'] as const
export type TaskLimitName = (typeof TASK_LIMIT_NAMES)[number]

export interface TaskUse {
  /** Runs that began in this hour, and today. */
  hour: number
  day: number
  /** What its runs cost in this month so far, with those that work now. */
  monthUsd: number
  /** What the runs that work now may still cost. */
  heldUsd: number
  /** Runs that work now. */
  working: number
}

export type StartDecision =
  /** `runUsd`: what this run may cost: its own limit, or what is left of the month when that is less. */
  | { ok: true; runUsd: number | null }
  | {
      ok: false
      by: TaskLimitName
      /** When there is room again; null when that is not a matter of time: a run has to end (`waits`), or somebody has to change the limit. */
      until: number | null
      /** The start is kept until then; else it is skipped. */
      waits: boolean
    }

/** Less than a cent is no money to begin a run with. */
const LEAST_USD = 0.01

/**
 * Whether one more run may start. `joins`: it goes to a thread that is there already, so it is no further run beside the others.
 */
export function decideStart(limits: TaskLimits, use: TaskUse, windows: { hour: TaskWindow; day: TaskWindow; month: TaskWindow }, joins = false): StartDecision {
  const no = (by: TaskLimitName, until: number | null, waits: boolean): StartDecision => ({ ok: false, by, until, waits })
  const waits = limits.whenFull === 'wait'
  if (limits.runUsd === 0) return no('run', null, false)
  if (limits.monthUsd === 0) return no('month', null, false)
  if (limits.perDay === 0) return no('day', null, false)
  if (limits.perHour === 0) return no('hour', null, false)
  if (limits.atOnce === 0) return no('at_once', null, false)
  if (limits.monthUsd !== null && limits.monthUsd - use.monthUsd < LEAST_USD) return no('month', windows.month.until, false)
  if (limits.perDay !== null && use.day >= limits.perDay) return no('day', windows.day.until, waits)
  if (limits.perHour !== null && use.hour >= limits.perHour) return no('hour', windows.hour.until, waits)
  if (!joins && limits.atOnce !== null && use.working >= limits.atOnce) return no('at_once', null, true)
  if (limits.monthUsd === null) return { ok: true, runUsd: limits.runUsd }
  const left = Math.floor((limits.monthUsd - use.monthUsd - use.heldUsd) * 100 + 1e-6) / 100
  // the rest of the month's money is what the runs that work now may still cost: it comes free when they need less
  if (left < LEAST_USD) return no('month', null, true)
  return { ok: true, runUsd: limits.runUsd === null ? left : Math.min(limits.runUsd, left) }
}

// ---- what the page gets ----

/** One task's limits and what it used, as `automations:getLimits` answers. */
export interface TaskLimitsView {
  taskId: string
  kind: TaskLimitKind
  /** What holds, without what was raised for today. */
  limits: TaskLimits
  /** Somebody chose them; else they are the standards. */
  chosen: boolean
  /** What the standards would be for a task that something from outside starts, while this one is not known as such. */
  outside?: TaskLimits
  timeZone: string
  use: {
    hour: { runs: number; until: string }
    day: { runs: number; until: string }
    month: { runs: number; usd: number; until: string }
    working: number
    waiting: number
  }
  /** Starts that a limit skipped in this hour, today and in this month. */
  skipped: { hour: number; day: number; month: number }
  /** Messages to its address that the platform skipped by itself, as far as this workspace knows of them; part of `skipped`. */
  platformSkips: number
  /** The limit that holds back a start now, or null. */
  full: { by: TaskLimitName; until: string | null; waits: boolean } | null
  raised: (RaisedLimits & { until: string; by?: string }) | null
  /** It was there before there were limits: what it did until then, until somebody chose its limits. */
  before: { runs: number; usd: number } | null
  /** It switched itself off. */
  off: { at: string; why: 'skipped' | 'failed'; count: number; by?: TaskLimitName } | null
  /** Its model has no price here, so the limits of money do not hold it. */
  withoutPrice: boolean
  /** What it used cannot be read. */
  unreadable: boolean
}

/** A task that a limit holds back now, as the platform has to know it, so that what comes in then wakes no workspace. */
export interface FullTask {
  taskId: string
  by: TaskLimitName
  /** Null: until somebody changes the limit, or (`waits`) until one of its runs ends. */
  until: string | null
  /** A start waits until then; else it is skipped. */
  waits: boolean
  /** So many starts may be skipped before the task switches itself off, for which its workspace has to be up. Null: it never does. */
  skips: number | null
  /** Of what the platform skipped by itself since the task began so many are counted in `skips` already; absent: none. */
  heard?: number
}

/** A message to the task's owner. */
export interface TaskLimitNotice {
  taskId: string
  taskName: string
  projectId?: string
  projectSlug?: string
  /** `skipped`: a limit skipped starts, told once a day. `off`: it switched itself off. */
  kind: 'skipped' | 'off'
  why: 'skipped' | 'failed'
  by?: TaskLimitName
  /** How many starts. */
  count: number
  /** When there is room again. */
  until?: string
}

const WORDS: Record<TaskLimitName, string> = {
  run: 'one run may cost nothing',
  hour: 'the runs of this hour are used up',
  day: 'the runs of today are used up',
  month: 'the money of this month is used up',
  at_once: 'as many runs as it may have at once are working',
  unknown: 'what it used so far cannot be read, and without that its limit of money cannot be kept',
}

/** Why a start did not become a run, in English: for the history, the log and a caller that has no words of its own. */
export function limitWords(by: TaskLimitName, zero = false): string {
  if (zero && by !== 'run' && by !== 'unknown') return `limit of the task: it is set to 0 (${by === 'hour' ? 'runs in an hour' : by === 'day' ? 'runs in a day' : by === 'month' ? 'cost of a month' : 'runs at once'})`
  return `limit of the task: ${WORDS[by]}`
}
