/**
 * Scheduled tasks while the runner may be stopped (RUN-08 steps 3 and 7).
 *
 * - `nextWakeAt`: the earliest next run of the workspace's enabled scheduled tasks (cron in each task's own time
 *   zone, or a Once task's `runAt`) and of thread retry waits, minus 60 s, so PLT-07 starts the runner in time.
 * - Missed runs: a scheduled time is never run late (the engine's scheduler matches the current minute only, and a
 *   Once task whose minute passed is turned off). What passed while the runner was stopped, or while OPS-16 switched
 *   `cloud.tasks.start` off, is counted: one `schedule.missed` line per task (`matcherId`, `due`, `count`, `total`)
 *   and `runner_schedule_missed_total` (RUN-12 exports it). A miss means a wake failed (OPS-04 alerts on it).
 *
 * `<config>/cloud-schedule-state.json` keeps the last minute the runner was up (`lastAliveAt`), written at start, 1.5 s
 * after each minute (once the scheduler's tick of that minute has run) and at the stop; a first start has none and
 * counts nothing. A runner killed in the 1.5 s after a minute's tick may count that minute's run as missed.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWriteJson } from './atomic-json.ts'
import { logEvent } from './log.ts'
import { incrementCounter } from './runner-metrics.ts'

/** How long before a scheduled time the runner asks to be woken. */
export const WAKE_LEAD_MS = 60_000
/** How long after a minute starts its scheduler tick is taken as done (the tick runs at the minute). */
export const MINUTE_TICK_LAG_MS = 1_500
/** At most this many missed times are counted per task in one window (a runner stopped for months). */
const MAX_MISSES_PER_TASK = 10_000

/** The parts of a `SchedulerTick` matcher this module reads. */
export interface ScheduledMatcher {
  id?: string
  name?: string
  cron?: string
  timezone?: string
  runAt?: string
  enabled?: boolean
}

export interface ScheduleDeps {
  /** The enabled and disabled `SchedulerTick` matchers of every workspace. */
  matchers: () => ScheduledMatcher[]
  /** The next time a cron expression fires strictly after `from` (`nextCronRun` of the engine). */
  nextCronRun: (cron: string, timezone: string | undefined, from: Date) => Date | null
}

/** The next time `m` runs strictly after `from` (epoch ms), or null. */
export function nextRunOf(m: ScheduledMatcher, from: number, deps: Pick<ScheduleDeps, 'nextCronRun'>): number | null {
  if (m.enabled === false || !m.cron) return null
  if (m.runAt) {
    const at = Date.parse(m.runAt)
    return Number.isFinite(at) && at > from ? at : null
  }
  return deps.nextCronRun(m.cron, m.timezone, new Date(from))?.getTime() ?? null
}

/** The earliest next scheduled run of all tasks (epoch ms), or null. */
export function nextScheduledRun(matchers: ScheduledMatcher[], from: number, deps: Pick<ScheduleDeps, 'nextCronRun'>): number | null {
  let next: number | null = null
  for (const m of matchers) {
    const at = nextRunOf(m, from, deps)
    if (at !== null && (next === null || at < next)) next = at
  }
  return next
}

/** `nextWakeAt` for the heartbeat: the earliest of the times given, minus `WAKE_LEAD_MS` (ISO), or null. */
export function nextWakeAt(times: Array<number | null>): string | null {
  const known = times.filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
  if (known.length === 0) return null
  return new Date(Math.min(...known) - WAKE_LEAD_MS).toISOString()
}

/** The scheduled times of `m` in `(after, until]`: the first one and how many. */
export function dueTimesIn(m: ScheduledMatcher, after: number, until: number, deps: Pick<ScheduleDeps, 'nextCronRun'>): { first: number; count: number } | null {
  if (m.enabled === false || !m.cron || until <= after) return null
  if (m.runAt) {
    const at = Date.parse(m.runAt)
    return Number.isFinite(at) && at > after && at <= until ? { first: at, count: 1 } : null
  }
  let from = after
  let first: number | null = null
  let count = 0
  while (count < MAX_MISSES_PER_TASK) {
    const next = deps.nextCronRun(m.cron, m.timezone, new Date(from))?.getTime() ?? null
    if (next === null || next > until) break
    first ??= next
    count++
    from = next
  }
  return first === null ? null : { first, count }
}

export interface MissedRun {
  matcherId: string
  due: string
  count: number
}

/** Logs and counts the runs of `matchers` due in `(after, until]`; returns them. `reason` says why they did not run. */
export function countMissedRuns(matchers: ScheduledMatcher[], after: number, until: number, reason: 'stopped' | 'switched_off', deps: Pick<ScheduleDeps, 'nextCronRun'>): MissedRun[] {
  const missed: MissedRun[] = []
  for (const m of matchers) {
    const due = dueTimesIn(m, after, until, deps)
    if (!due) continue
    const total = incrementCounter('runner_schedule_missed_total', due.count)
    const entry = { matcherId: (m.id ?? m.name ?? 'unnamed').slice(0, 100), due: new Date(due.first).toISOString(), count: due.count }
    missed.push(entry)
    logEvent('schedule.missed', { ...entry, reason, total }, 'warn')
  }
  return missed
}

interface ScheduleStateFile {
  version: 1
  lastAliveAt: string
}

export interface ScheduleWatchOptions extends ScheduleDeps {
  configDir: string
  now?: () => number
  /**
   * How often the state is written and switched-off minutes are counted. Default: 1.5 s after each minute
   * (`MINUTE_TICK_LAG_MS`), so `lastAliveAt` always follows the scheduler's tick of its minute.
   */
  intervalMs?: number
  /** Whether OPS-16 switched scheduled runs off now (`cloud.tasks.start`). */
  switchedOff: () => boolean
}

/** The file that keeps the last minute the runner was up. */
export function scheduleStatePath(configDir: string): string {
  return join(configDir, 'cloud-schedule-state.json')
}

export function readLastAliveAt(configDir: string): number | null {
  const path = scheduleStatePath(configDir)
  if (!existsSync(path)) return null
  try {
    const data = JSON.parse(readFileSync(path, 'utf-8')) as Partial<ScheduleStateFile>
    const at = typeof data.lastAliveAt === 'string' ? Date.parse(data.lastAliveAt) : NaN
    return Number.isFinite(at) ? at : null
  } catch {
    return null
  }
}

/**
 * Counts missed runs: at start, those between the last minute the runner was up and now; while running, those in
 * each minute the scheduler was switched off. Writes `lastAliveAt` each interval and at `stop`.
 */
export class ScheduleWatch {
  private readonly now: () => number
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private lastCheck: number

  constructor(private readonly opts: ScheduleWatchOptions) {
    this.now = opts.now ?? Date.now
    this.lastCheck = this.now()
  }

  /** The delay to the next tick: `intervalMs`, else to 1.5 s after the next minute. */
  private nextDelay(): number {
    if (this.opts.intervalMs !== undefined) return Math.max(1, this.opts.intervalMs)
    const at = Date.now()
    const next = Math.floor(at / 60_000) * 60_000 + MINUTE_TICK_LAG_MS
    return (next > at ? next : next + 60_000) - at
  }

  private arm(): void {
    if (!this.running) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.tick()
      this.arm()
    }, this.nextDelay())
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  private matchers(): ScheduledMatcher[] {
    try {
      return this.opts.matchers()
    } catch (error) {
      logEvent('schedule.missed', { result: 'unreadable', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
      return []
    }
  }

  /** At start: what was due while the runner was stopped. Returns the missed runs. */
  start(): MissedRun[] {
    const at = this.now()
    const lastAlive = readLastAliveAt(this.opts.configDir)
    // The scheduler's first tick is at the next minute, so a run due up to now does not run
    const until = at
    const missed = lastAlive !== null ? countMissedRuns(this.matchers(), lastAlive, until, 'stopped', this.opts) : []
    this.lastCheck = Math.max(until, lastAlive ?? until)
    this.write(at)
    if (!this.running) {
      this.running = true
      this.arm()
    }
    return missed
  }

  /** Each interval: counts the runs due while scheduled runs were switched off, and writes `lastAliveAt`. */
  tick(): MissedRun[] {
    const at = this.now()
    const missed = this.opts.switchedOff() ? countMissedRuns(this.matchers(), this.lastCheck, at, 'switched_off', this.opts) : []
    this.lastCheck = at
    this.write(at)
    return missed
  }

  stop(): void {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.write(this.now())
  }

  private write(at: number): void {
    try {
      atomicWriteJson(scheduleStatePath(this.opts.configDir), { version: 1, lastAliveAt: new Date(at).toISOString() } satisfies ScheduleStateFile)
    } catch (error) {
      logEvent('schedule.missed', { result: 'state_not_written', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
}
