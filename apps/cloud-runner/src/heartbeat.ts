/**
 * The runner's heartbeat (PLT-15's `POST /internal/v1/runner/heartbeat`), every `heartbeatSeconds` of the
 * `register` answer, as soon as something it reports changes (`beatSoon`), and once more at the stop.
 *
 * RUN-04 sends `credentialKeyId` and acts on the answer's `secretsVersion` and `protectorKeyId`; RUN-09 adds
 * `diskFull`; RUN-08 fills the busy and idle fields, `nextWakeAt` and what is watched on GitHub (`report`), and
 * acts on `desiredState` and `disabledFeatures` (status-reporter.ts).
 *
 * A failed beat never stops work: it is tried again with jittered backoff from 1 s up to the period, and the first
 * one that succeeds carries the state as it is then (the body is built when it is sent).
 *
 * Only a runner that the platform refuses for good ends (`onRefused`): its token is unknown or too old, or its instance counts as stopped. It
 * could never speak with the platform again, but would go on working for nobody and keep the disk from the runner that follows it. This is how it
 * is after the platform's database went back to an earlier moment, and after a machine was away from the network for more than a day (LST-7).
 *
 * The platform takes six beats of a runner in a minute. A workspace in which many small things begin and end has more changes than
 * that, so only the first ones are told at once; the next beat of the clock carries the others.
 */
import { type RunnerAuthRefusal, RunnerHeartbeat, RunnerHeartbeatResponse } from '@nexgile/platform-client/internal'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'
import { incrementCounter } from './runner-metrics.ts'

/** What RUN-08's status reporter adds to each beat. */
export type HeartbeatReport = Pick<RunnerHeartbeat,
  'busy' | 'busyReasons' | 'idleSince' | 'activeClients' | 'busySessions' | 'lastActivityAt' | 'nextWakeAt' | 'watchedPullRequests' | 'githubTriggers' | 'ownBranches'>

const NEUTRAL_REPORT: HeartbeatReport = {
  busy: false,
  busyReasons: [],
  idleSince: null,
  activeClients: 0,
  busySessions: 0,
  lastActivityAt: null,
  nextWakeAt: null,
  watchedPullRequests: [],
  githubTriggers: [],
}

/** The first retry after a failed beat; each next one doubles, up to the period. */
export const HEARTBEAT_RETRY_BASE_MS = 1_000
/** Changes that are told at once, in two periods (a minute). */
export const QUICK_BEATS = 3
/**
 * The same for the name of a thread's branch that does not say whose it is (#2305): a task that starts at a push would start at the thread's own push while
 * the platform does not know the name, and a thread pushes moments after it. So it has room where busy minutes took the others. The platform takes 12 a minute.
 */
export const QUICK_BEATS_FOR_BRANCHES = 2 * QUICK_BEATS
/**
 * The same for work that begins or ends: who stops a workspace is asked about the work in it (`unlessAtWork` of `workspaces.stop`), and the first seconds of a
 * runner use up the others. Together with the clock's own it stays below the 12 a minute; many short answers in a row wait for the clock.
 */
export const QUICK_BEATS_FOR_WORK = 3 * QUICK_BEATS
/**
 * Nothing but refusals for this long, and at least so many of them, mean that the platform will not take this runner any more. Long enough that a
 * platform which was started with the wrong database for a few minutes does not end every runner there is.
 */
export const REFUSED_FOR_GOOD_MS = 10 * 60_000
export const REFUSED_FOR_GOOD_BEATS = 5
/** The refusals that waiting does not change. */
const LASTING_REFUSALS: ReadonlySet<string> = new Set<RunnerAuthRefusal>(['token_invalid', 'token_expired', 'token_revoked', 'instance_stopped'])

export interface HeartbeatOptions {
  api: PlatformApi
  token: () => string
  intervalMs: number
  version: string
  state: () => RunnerHeartbeat['state']
  credentialKeyId: () => string | null
  /** The disk watcher's verdict (RUN-09): `/data` at 95% used or more until it is below 90% again. False when not given. */
  diskFull?: () => boolean
  /** RUN-08's busy and idle fields (neutral when not given). */
  report?: () => HeartbeatReport
  /** For whom something is done here, where the platform can be asked who of them left (`workspace-people.ts`). */
  doneFor?: () => string[] | undefined
  /** Called with each answer and what was sent, one at a time (a slow handler delays the next beat's handler, not the beat). */
  onAnswer: (answer: RunnerHeartbeatResponse, sent: RunnerHeartbeat) => Promise<void> | void
  /** Called once, when the platform has refused this runner for `refusedForGoodMs`. */
  onRefused?: (reason: string) => void
  refusedForGoodMs?: number
  startedAt?: number
  /** The first retry's delay (tests shorten it). */
  retryBaseMs?: number
  random?: () => number
}

export interface Heartbeat {
  /** Sends one beat now and handles its answer (a beat already on its way is followed by another). */
  beat(): Promise<RunnerHeartbeatResponse | null>
  /**
   * Sends a beat shortly (what it reports changed); several calls close together send one, and after `room` of them in two periods (`QUICK_BEATS`) the
   * clock's next one tells it. `Infinity` is for what happens once in the life of a runner and is over before the clock's next beat, such as the beginning
   * of a drain: it is always told.
   */
  beatSoon(room?: number): void
  /** Beats that failed in a row. */
  failures(): number
  stop(): void
}

const cap = <T>(list: readonly T[], max: number): T[] => list.slice(0, max)

export function startHeartbeat(opts: HeartbeatOptions): Heartbeat {
  const startedAt = opts.startedAt ?? Date.now()
  const retryBase = opts.retryBaseMs ?? HEARTBEAT_RETRY_BASE_MS
  const random = opts.random ?? Math.random
  let stopped = false
  let failures = 0
  let handling: Promise<void> = Promise.resolve()
  let lastDesired: string | null = null
  let lastLogged: string | null = null
  let inflight: Promise<RunnerHeartbeatResponse | null> | null = null
  let again = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let soon: ReturnType<typeof setTimeout> | null = null
  let quick: number[] = []
  let refused: { since: number; beats: number } | null = null
  let isGivenUp = false

  /** A platform that does not answer, or answers with anything else, says nothing about this runner: the count starts again. */
  const countRefusal = (error: unknown) => {
    const reason = error instanceof PlatformApiError && error.status === 401 ? error.code : undefined
    if (!reason || !LASTING_REFUSALS.has(reason)) {
      refused = null
      return
    }
    refused ??= { since: performance.now(), beats: 0 }
    refused.beats++
    const ms = performance.now() - refused.since
    if (isGivenUp || stopped || !opts.onRefused || refused.beats < REFUSED_FOR_GOOD_BEATS || ms < (opts.refusedForGoodMs ?? REFUSED_FOR_GOOD_MS)) return
    isGivenUp = true
    logEvent('runner.heartbeat', { result: 'refused_for_good', reason, beats: refused.beats, seconds: Math.round(ms / 1000) }, 'error')
    opts.onRefused(reason)
  }

  const body = (): RunnerHeartbeat => {
    const report = opts.report?.() ?? NEUTRAL_REPORT
    const doneFor = opts.doneFor?.()
    return RunnerHeartbeat.parse({
      state: opts.state(),
      busy: report.busy,
      busyReasons: cap(report.busyReasons, 20),
      idleSince: report.idleSince,
      activeClients: report.activeClients,
      busySessions: report.busySessions,
      lastActivityAt: report.lastActivityAt,
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
      nextWakeAt: report.nextWakeAt,
      watchedPullRequests: cap(report.watchedPullRequests, 500),
      githubTriggers: cap(report.githubTriggers, 500),
      // the newest: the older ones are long merged
      ...(report.ownBranches && { ownBranches: report.ownBranches.slice(-500) }),
      diskFull: opts.diskFull?.() ?? false,
      credentialKeyId: opts.credentialKeyId(),
      version: opts.version.slice(0, 64),
      ...(doneFor && { doneFor }),
    })
  }

  async function send(): Promise<RunnerHeartbeatResponse | null> {
    let answer: RunnerHeartbeatResponse
    let sent = body()
    const tell = () => opts.api.call({ method: 'POST', route: 'heartbeat', token: opts.token(), body: sent, schema: RunnerHeartbeatResponse })
    try {
      answer = await tell().catch(error => {
        // A platform from before this field refuses the whole beat: one that runs beside a newer one during a deploy, or that is back in its place. Without
        // a beat it would take the workspace for lost
        if (!sent.doneFor || !(error instanceof PlatformApiError) || error.status !== 400) throw error
        const { doneFor: _, ...rest } = sent
        sent = rest
        return tell()
      })
    } catch (error) {
      if (error instanceof PlatformApiError && error.status === 429) {
        // it is there, and had enough for now: the next beat of the clock
        failures = 0
        refused = null
        logEvent('runner.heartbeat', { result: 'too_many' }, 'warn')
        return null
      }
      failures++
      countRefusal(error)
      const total = incrementCounter('runner_heartbeat_failures_total')
      // One line for the first failure and then every tenth, not one every second.
      if (failures === 1 || failures % 10 === 0) {
        logEvent('runner.heartbeat', { result: 'failed', status: error instanceof PlatformApiError ? error.status : null, failures, total }, 'warn')
      }
      return null
    }
    if (failures > 0) logEvent('runner.heartbeat', { result: 'ok', after: failures })
    failures = 0
    refused = null
    const shape = `${sent.state}/${sent.busy}`
    if (shape !== lastLogged) {
      lastLogged = shape
      logEvent('heartbeat.sent', { state: sent.state, busy: sent.busy, reasons: sent.busyReasons, activeClients: sent.activeClients, nextWakeAt: sent.nextWakeAt, status: 'ok' })
    }
    if (answer.desiredState !== lastDesired) {
      lastDesired = answer.desiredState
      if (answer.desiredState === 'stopped') logEvent('runner.heartbeat', { result: 'ok', desiredState: 'stopped', ...(answer.stopBy ? { stopBy: answer.stopBy } : {}) }, 'warn')
    }
    handling = handling.then(() => opts.onAnswer(answer, sent)).catch(error => {
      logEvent('runner.heartbeat', { result: 'answer_failed', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    })
    await handling
    return answer
  }

  const schedule = () => {
    if (stopped) return
    if (timer) clearTimeout(timer)
    const delay = failures === 0
      ? opts.intervalMs
      : Math.min(opts.intervalMs, retryBase * 2 ** Math.min(failures - 1, 20)) * (0.5 + random() * 0.5)
    timer = setTimeout(() => { timer = null; void beat() }, Math.max(1, Math.round(delay)))
    ;(timer as { unref?: () => void }).unref?.()
  }

  function beat(): Promise<RunnerHeartbeatResponse | null> {
    if (inflight) {
      again = true
      return inflight
    }
    inflight = send().finally(() => {
      inflight = null
      if (again && !stopped) {
        again = false
        void beat()
        return
      }
      schedule()
    })
    return inflight
  }

  schedule()

  return {
    beat,
    beatSoon(room = QUICK_BEATS) {
      if (stopped || soon) return
      const now = performance.now()
      quick = quick.filter(at => now - at < 2 * opts.intervalMs)
      if (quick.length >= room) return
      quick.push(now)
      soon = setTimeout(() => { soon = null; void beat() }, 100)
      ;(soon as { unref?: () => void }).unref?.()
    },
    failures: () => failures,
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      if (soon) clearTimeout(soon)
      timer = null
      soon = null
    },
  }
}
