/**
 * What the runner tells the platform in each heartbeat and what it does with the answer (RUN-08 step 3).
 *
 * - The report: busy or idle with its reasons (activity.ts), `activeClients`, `busySessions`, `nextWakeAt` (the
 *   earliest scheduled task or thread retry, minus 60 s, schedules.ts), and the pull requests and GitHub event
 *   triggers Threads watch. `state` is `stopping` once the stop began, `draining` while a drain waits for its stop,
 *   `busy` while anything is busy, else `ready`.
 * - The last minute before a scheduled task or a thread retry: the time the runner asked to be woken for has come, so
 *   it is busy (`scheduled_run`) until that work starts, and PLT-07's idle stop leaves it alone. `nextWakeAt` is then
 *   the wake of the run after it, a time still ahead: the platform keeps no wake that has passed, and a runner that is
 *   stopped in that minute would otherwise have none and never be woken for its tasks again. With nothing after it (a
 *   task that runs once) the beat names that work's own wake, as at any other time.
 * - The answer's `disabledFeatures` go to disabled-features.ts (OPS-16's switches inside the runner).
 * - The answer's `desiredState: 'stopped'` starts a drain: report `draining` at once, refuse new WebSocket upgrades
 *   (HTTP 403), stop starting scheduled work and automatic resumes, and run RUN-01's stop so it ends by `stopBy`
 *   (without one, right after the draining beat). Threads cut off by that stop are `app_closed` at the next start
 *   and resumed then (auto-resume.ts).
 */
import type { RunnerHeartbeat, RunnerHeartbeatResponse } from '@nexgile/platform-client/internal'
import type { ActivityTracker } from './activity.ts'
import { setDisabledFeatures, setEnabledFeatures } from './disabled-features.ts'
import type { HeartbeatReport } from './heartbeat.ts'
import { logEvent } from './log.ts'
import { setGauge } from './runner-metrics.ts'
import { nextWakeAt, WAKE_LEAD_MS } from './schedules.ts'

/** The busy reason of the last minute before a scheduled task or a thread retry. */
export const SCHEDULED_RUN_REASON = 'scheduled_run'

export interface WatchSummary {
  pullRequests: Array<{ repo: string; number: number }>
  githubTriggers: Array<{ repo: string; event: string }>
  /** #2305: branches of threads whose name does not say that they are. */
  ownBranches?: Array<{ repo: string; branch: string }>
  nextRetryAt: number | null
}

export interface StatusReporterOptions {
  activity: ActivityTracker
  now?: () => number
  /** The runner's stop has begun (RUN-01's `runnerState.stopping`). */
  stopping: () => boolean
  /** Starts RUN-01's stop. */
  stop: (reason: string) => void
  /** How long RUN-01's stop may take (`NEXGILE_RUNNER_SHUTDOWN_MS`): a drain starts it this long before `stopBy`. */
  shutdownMs: number
  /** Called once when a drain begins (refuse upgrades, pause the scheduler, send a beat). */
  onDrain?: (stopBy: number | null) => void
  /** The time between the draining beat and the stop when there is no `stopBy` (default 1 s). */
  drainGraceMs?: number
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString())

export class StatusReporter {
  private readonly now: () => number
  private watch: (() => WatchSummary) | null = null
  private nextScheduled: ((from: number) => number | null) | null = null
  private drainingSince: number | null = null
  private drainTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly opts: StatusReporterOptions) {
    this.now = opts.now ?? Date.now
  }

  /** The engine's read-outs, known once it has loaded. `nextScheduledRun(from)`: the next scheduled run after `from`. */
  setEngine(engine: { watch: () => WatchSummary; nextScheduledRun: (from: number) => number | null }): void {
    this.watch = engine.watch
    this.nextScheduled = engine.nextScheduledRun
  }

  get draining(): boolean {
    return this.drainingSince !== null
  }

  state(): RunnerHeartbeat['state'] {
    if (this.opts.stopping()) return 'stopping'
    if (this.draining) return 'draining'
    return this.opts.activity.state().busy || this.scheduled().soon ? 'busy' : 'ready'
  }

  /**
   * What is scheduled, read now: what Threads watch, whether a scheduled task or a thread retry starts within the
   * next 60 s (its wake time has come), and the times a stopped runner would have to be woken for: without the work
   * that starts within those 60 s, when anything comes after it.
   */
  private scheduled(): { watch: WatchSummary; soon: boolean; ahead: Array<number | null> } {
    const now = this.now()
    const soon = (at: number | null): at is number => at !== null && at > now && at - now <= WAKE_LEAD_MS
    let watch: WatchSummary = { pullRequests: [], githubTriggers: [], nextRetryAt: null }
    let next: number | null = null
    try {
      if (this.watch) watch = this.watch()
    } catch (error) {
      logEvent('heartbeat.sent', { result: 'watch_unreadable', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
    try {
      next = this.nextScheduled?.(now) ?? null
    } catch {
      next = null
    }
    let after = next
    if (soon(next)) {
      try {
        after = this.nextScheduled?.(now + WAKE_LEAD_MS) ?? null
      } catch {
        after = null
      }
    }
    const later = [after, soon(watch.nextRetryAt) ? null : watch.nextRetryAt]
    // Nothing after it (a task that runs once): the beat names its wake as before, which the platform takes as none
    const ahead = later.some(at => at !== null) ? later : [next, watch.nextRetryAt]
    return { watch, soon: soon(next) || soon(watch.nextRetryAt), ahead }
  }

  /** The busy and idle fields of a beat, read now. */
  report(): HeartbeatReport {
    const a = this.opts.activity.state()
    const { watch, soon, ahead } = this.scheduled()
    setGauge('runner_busy', a.busy || soon ? 1 : 0)
    return {
      busy: a.busy || soon,
      busyReasons: soon ? [...a.reasons, SCHEDULED_RUN_REASON] : a.reasons,
      idleSince: soon ? null : iso(a.idleSince),
      activeClients: a.activeClients,
      busySessions: a.busySessions,
      lastActivityAt: iso(a.lastActivityAt),
      nextWakeAt: nextWakeAt(ahead),
      watchedPullRequests: watch.pullRequests.map(p => ({ repo: p.repo.slice(0, 200), number: p.number })),
      githubTriggers: watch.githubTriggers.map(t => ({ repo: t.repo.slice(0, 200), event: t.event.slice(0, 60) })),
      ...(watch.ownBranches?.length ? { ownBranches: watch.ownBranches.filter(own => own.repo.length <= 200 && own.branch.length <= 250) } : {}),
    }
  }

  /** The heartbeat's answer: OPS-16's switches, and a drain when the platform wants the runner stopped. */
  onAnswer(answer: RunnerHeartbeatResponse): void {
    setDisabledFeatures(answer.disabledFeatures)
    setEnabledFeatures(answer.enabledFeatures)
    if (answer.desiredState === 'stopped') this.drain(answer.stopBy)
  }

  /** Starts a drain (once): see the file's comment. */
  drain(stopBy?: string): void {
    if (this.draining || this.opts.stopping()) return
    const at = this.now()
    this.drainingSince = at
    const deadline = stopBy ? Date.parse(stopBy) : NaN
    const by = Number.isFinite(deadline) ? deadline : null
    // The stop must be over by stopBy; it takes up to shutdownMs
    const delay = by !== null ? Math.max(this.opts.drainGraceMs ?? 1_000, by - at - this.opts.shutdownMs) : (this.opts.drainGraceMs ?? 1_000)
    logEvent('drain.started', { stopBy: iso(by), stopInMs: delay }, 'warn')
    this.opts.onDrain?.(by)
    this.drainTimer = setTimeout(() => { this.drainTimer = null; this.opts.stop('drain') }, delay)
  }

  stop(): void {
    if (this.drainTimer) clearTimeout(this.drainTimer)
    this.drainTimer = null
  }
}
