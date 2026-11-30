/**
 * What the runner tells the platform in each heartbeat and what it does with the answer (RUN-08 step 3).
 *
 * - The report: busy or idle with its reasons (activity.ts), `activeClients`, `busySessions`, `nextWakeAt` (the
 *   earliest scheduled task or thread retry, minus 60 s, schedules.ts), and the pull requests and GitHub event
 *   triggers Threads watch. `state` is `stopping` once the stop began, `draining` while a drain waits for its stop,
 *   `busy` while anything is busy, else `ready`.
 * - The answer's `disabledFeatures` go to disabled-features.ts (OPS-16's switches inside the runner).
 * - The answer's `desiredState: 'stopped'` starts a drain: report `draining` at once, refuse new WebSocket upgrades
 *   (HTTP 403), stop starting scheduled work and automatic resumes, and run RUN-01's stop so it ends by `stopBy`
 *   (without one, right after the draining beat). Threads cut off by that stop are `app_closed` at the next start
 *   and resumed then (auto-resume.ts).
 */
import type { RunnerHeartbeat, RunnerHeartbeatResponse } from '@nexgile/platform-client/internal'
import type { ActivityTracker } from './activity.ts'
import { setDisabledFeatures } from './disabled-features.ts'
import type { HeartbeatReport } from './heartbeat.ts'
import { logEvent } from './log.ts'
import { setGauge } from './runner-metrics.ts'
import { nextWakeAt } from './schedules.ts'

export interface WatchSummary {
  pullRequests: Array<{ repo: string; number: number }>
  githubTriggers: Array<{ repo: string; event: string }>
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
  private nextScheduled: (() => number | null) | null = null
  private drainingSince: number | null = null
  private drainTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly opts: StatusReporterOptions) {
    this.now = opts.now ?? Date.now
  }

  /** The engine's read-outs, known once it has loaded. */
  setEngine(engine: { watch: () => WatchSummary; nextScheduledRun: () => number | null }): void {
    this.watch = engine.watch
    this.nextScheduled = engine.nextScheduledRun
  }

  get draining(): boolean {
    return this.drainingSince !== null
  }

  state(): RunnerHeartbeat['state'] {
    if (this.opts.stopping()) return 'stopping'
    if (this.draining) return 'draining'
    return this.opts.activity.state().busy ? 'busy' : 'ready'
  }

  /** The busy and idle fields of a beat, read now. */
  report(): HeartbeatReport {
    const a = this.opts.activity.state()
    setGauge('runner_busy', a.busy ? 1 : 0)
    let watch: WatchSummary = { pullRequests: [], githubTriggers: [], nextRetryAt: null }
    let scheduled: number | null = null
    try {
      if (this.watch) watch = this.watch()
    } catch (error) {
      logEvent('heartbeat.sent', { result: 'watch_unreadable', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
    try {
      scheduled = this.nextScheduled?.() ?? null
    } catch {
      scheduled = null
    }
    return {
      busy: a.busy,
      busyReasons: a.reasons,
      idleSince: iso(a.idleSince),
      activeClients: a.activeClients,
      busySessions: a.busySessions,
      lastActivityAt: iso(a.lastActivityAt),
      nextWakeAt: nextWakeAt([scheduled, watch.nextRetryAt]),
      watchedPullRequests: watch.pullRequests.map(p => ({ repo: p.repo.slice(0, 200), number: p.number })),
      githubTriggers: watch.githubTriggers.map(t => ({ repo: t.repo.slice(0, 200), event: t.event.slice(0, 60) })),
    }
  }

  /** The heartbeat's answer: OPS-16's switches, and a drain when the platform wants the runner stopped. */
  onAnswer(answer: RunnerHeartbeatResponse): void {
    setDisabledFeatures(answer.disabledFeatures)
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
