/**
 * RUN-08 step 3: the status reporter and the heartbeat around it. The body (busy fields, what is watched,
 * `nextWakeAt` from three scheduled tasks in different time zones and a thread retry), sends driven by changes,
 * the retry with jittered backoff while the platform is unreachable (the first beat that gets through carries the
 * state of then), OPS-16's `disabledFeatures`, and the drain (`draining`, the stop by `stopBy`).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { RunnerHeartbeat, type RunnerHeartbeatResponse } from '@nexgile/platform-client/internal'
import { nextCronRun } from '@nexgile/shared/automations'
import { ActivityTracker } from '../activity.ts'
import { isFeatureDisabled, resetDisabledFeatures } from '../disabled-features.ts'
import { startHeartbeat, type Heartbeat } from '../heartbeat.ts'
import { setLogWriters } from '../log.ts'
import type { PlatformApi, PlatformRequest } from '../platform-api.ts'
import { metricsSnapshot, resetMetrics } from '../runner-metrics.ts'
import { nextScheduledRun, nextWakeAt, WAKE_LEAD_MS, type ScheduledMatcher } from '../schedules.ts'
import { StatusReporter, type StatusReporterOptions } from '../status-reporter.ts'

const lines: Array<{ event: string; fields: Record<string, unknown> }> = []
let restore = () => {}
/** `<time> LEVEL event {fields}` (log.ts). */
const capture = (line: string) => {
  const m = /^\S+ \S+\s+(\S+) (\{.*\})$/.exec(line)
  if (m) lines.push({ event: m[1]!, fields: JSON.parse(m[2]!) as Record<string, unknown> })
}
beforeAll(() => { restore = setLogWriters({ info: capture, warn: capture, error: capture }) })
afterAll(() => restore())

const ANSWER: RunnerHeartbeatResponse = { desiredState: 'running', secretsVersion: '1', repositoriesVersion: '1', protectorKeyId: 'k1' }

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const c of cleanups.splice(0)) c()
  resetDisabledFeatures()
  resetMetrics()
  lines.length = 0
})

function reporter(extra: Partial<StatusReporterOptions> = {}) {
  const activity = new ActivityTracker()
  const stops: string[] = []
  const drains: Array<number | null> = []
  let stopping = false
  const r = new StatusReporter({
    activity,
    stopping: () => stopping,
    stop: reason => { stops.push(reason) },
    shutdownMs: 25_000,
    onDrain: by => { drains.push(by) },
    drainGraceMs: 30,
    ...extra,
  })
  cleanups.push(() => { r.stop(); activity.stop() })
  return { r, activity, stops, drains, setStopping: (on: boolean) => { stopping = on } }
}

/** A platform that records bodies; `answer` and `fail` change what it does next. */
function platform() {
  const bodies: RunnerHeartbeat[] = []
  const state = { fail: false, answer: ANSWER as RunnerHeartbeatResponse, calls: 0 }
  const api: PlatformApi = {
    baseUrl: 'http://platform.test',
    async call<T>(request: PlatformRequest<T>): Promise<T> {
      state.calls++
      if (state.fail) throw new Error('503')
      bodies.push(RunnerHeartbeat.parse(request.body))
      return state.answer as T
    },
  }
  return { api, bodies, state }
}

function heartbeatFor(api: PlatformApi, r: StatusReporter, extra: { intervalMs?: number; retryBaseMs?: number; random?: () => number } = {}): Heartbeat {
  const hb = startHeartbeat({
    api,
    token: () => 'nrs_token',
    intervalMs: extra.intervalMs ?? 60_000,
    version: '1.2.3',
    state: () => r.state(),
    report: () => r.report(),
    credentialKeyId: () => null,
    onAnswer: answer => r.onAnswer(answer),
    ...(extra.retryBaseMs !== undefined ? { retryBaseMs: extra.retryBaseMs } : {}),
    ...(extra.random ? { random: extra.random } : {}),
  })
  cleanups.push(() => hb.stop())
  return hb
}

async function until(check: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await Bun.sleep(10)
  }
}

describe('RUN-08 nextWakeAt', () => {
  // 2026-11-30 00:00 UTC, a Monday
  const from = Date.parse('2026-11-30T00:00:00Z')
  const matchers: ScheduledMatcher[] = [
    // 09:00 in Kolkata = 03:30 UTC
    { id: 'kolkata', cron: '0 9 * * *', timezone: 'Asia/Kolkata' },
    // 22:00 in New York the evening before = 03:00 UTC, the earliest
    { id: 'new-york', cron: '0 22 * * *', timezone: 'America/New_York' },
    // 05:00 in Berlin = 04:00 UTC
    { id: 'berlin', cron: '0 5 * * *', timezone: 'Europe/Berlin' },
    // Switched off and a Once task already past: neither counts
    { id: 'off', cron: '* * * * *', enabled: false },
    { id: 'once-past', cron: '0 1 30 11 *', runAt: '2026-11-29T23:00:00Z' },
  ]

  it('is the earliest next run of the scheduled tasks, minus 60 s', () => {
    const next = nextScheduledRun(matchers, from, { nextCronRun })
    expect(new Date(next!).toISOString()).toBe('2026-11-30T03:00:00.000Z')
    expect(nextWakeAt([next, null])).toBe('2026-11-30T02:59:00.000Z')
    // Each zone's time is right (09:00 Kolkata is 03:30 UTC)
    expect(new Date(nextScheduledRun([matchers[0]!], from, { nextCronRun })!).toISOString()).toBe('2026-11-30T03:30:00.000Z')
    expect(new Date(nextScheduledRun([matchers[2]!], from, { nextCronRun })!).toISOString()).toBe('2026-11-30T04:00:00.000Z')
  })

  it('a Once task still ahead and a thread retry wait count; with nothing, null', () => {
    const once: ScheduledMatcher = { id: 'once', cron: '30 2 30 11 *', runAt: '2026-11-30T02:30:00Z' }
    const next = nextScheduledRun([...matchers, once], from, { nextCronRun })
    expect(new Date(next!).toISOString()).toBe('2026-11-30T02:30:00.000Z')
    const retry = Date.parse('2026-11-30T01:00:00Z')
    expect(nextWakeAt([next, retry])).toBe(new Date(retry - WAKE_LEAD_MS).toISOString())
    expect(nextWakeAt([null, null])).toBeNull()
    expect(nextScheduledRun([{ id: 'bad', cron: 'not a cron' }], from, { nextCronRun })).toBeNull()
  })

  it('the report carries it from the engine\'s read-outs', () => {
    const { r } = reporter()
    r.setEngine({
      watch: () => ({ pullRequests: [{ repo: 'acme/app', number: 7 }], githubTriggers: [{ repo: 'acme/app', event: 'issues.opened' }], nextRetryAt: Date.parse('2026-11-30T05:00:00Z') }),
      nextScheduledRun: () => nextScheduledRun(matchers, from, { nextCronRun }),
    })
    const report = r.report()
    expect(report.nextWakeAt).toBe('2026-11-30T02:59:00.000Z')
    expect(report.watchedPullRequests).toEqual([{ repo: 'acme/app', number: 7 }])
    expect(report.githubTriggers).toEqual([{ repo: 'acme/app', event: 'issues.opened' }])
  })

  it('the last minute before a scheduled task: the runner is busy for it, and the wake it names is the next one that is still ahead', () => {
    const at = (time: string, nextRetryAt: number | null = null) => {
      const { r } = reporter({ now: () => Date.parse(time) })
      r.setEngine({ watch: () => ({ pullRequests: [], githubTriggers: [], nextRetryAt }), nextScheduledRun: from => nextScheduledRun(matchers, from, { nextCronRun }) })
      return { report: r.report(), state: r.state() }
    }
    // 61 s before New York's task (03:00 UTC): idle, and the wake is that task's, one second ahead
    const before = at('2026-11-30T02:58:59Z')
    expect(before.report).toMatchObject({ busy: false, busyReasons: [], nextWakeAt: '2026-11-30T02:59:00.000Z' })
    expect(typeof before.report.idleSince).toBe('string')
    expect(before.state).toBe('ready')

    // Its wake time has come: an idle stop now would lose the task, and a wake that has passed is not kept by the
    // platform, so the runner is busy and names Kolkata's task (03:30 UTC) as the next wake
    for (const time of ['2026-11-30T02:59:00Z', '2026-11-30T02:59:20Z', '2026-11-30T02:59:59Z']) {
      const last = at(time)
      expect(last.report).toMatchObject({ busy: true, busyReasons: ['scheduled_run'], idleSince: null, nextWakeAt: '2026-11-30T03:29:00.000Z' })
      expect(last.state).toBe('busy')
      expect(() => RunnerHeartbeat.shape.busyReasons.parse(last.report.busyReasons)).not.toThrow()
    }

    // The task's minute: the engine's scheduler starts it (busy by the session from then on), and the next wake stays
    expect(at('2026-11-30T03:00:00Z').report).toMatchObject({ busy: false, nextWakeAt: '2026-11-30T03:29:00.000Z' })

    // A thread's retry in 30 s counts the same; its own wake has passed, so the task's is named
    const retry = at('2026-11-30T01:00:00Z', Date.parse('2026-11-30T01:00:30Z'))
    expect(retry.report).toMatchObject({ busy: true, busyReasons: ['scheduled_run'], nextWakeAt: '2026-11-30T02:59:00.000Z' })
    expect(retry.state).toBe('busy')
    // A retry that is overdue is the thread's own work by now, not something to wait for
    expect(at('2026-11-30T01:00:00Z', Date.parse('2026-11-30T00:59:00Z')).report).toMatchObject({ busy: false, busyReasons: [] })

    // A task that runs once, with nothing after it: busy in its last minute too, and the beat names its own wake as
    // at any other time (the platform takes a time that has passed as none)
    const once = (time: string) => {
      const { r } = reporter({ now: () => Date.parse(time) })
      const runAt = Date.parse('2026-11-30T05:00:00Z')
      r.setEngine({ watch: () => ({ pullRequests: [], githubTriggers: [], nextRetryAt: null }), nextScheduledRun: from => (runAt > from ? runAt : null) })
      return r.report()
    }
    expect(once('2026-11-30T04:58:00Z')).toMatchObject({ busy: false, nextWakeAt: '2026-11-30T04:59:00.000Z' })
    expect(once('2026-11-30T04:59:30Z')).toMatchObject({ busy: true, busyReasons: ['scheduled_run'], nextWakeAt: '2026-11-30T04:59:00.000Z' })
    expect(once('2026-11-30T05:00:00Z')).toMatchObject({ busy: false, busyReasons: [], nextWakeAt: null })
  })
})

describe('RUN-08 status report and state', () => {
  it('idle: busy false with idleSince; busy: state busy with its reasons and counts', () => {
    const { r, activity } = reporter()
    const idle = r.report()
    expect(idle).toMatchObject({ busy: false, busyReasons: [], activeClients: 0, busySessions: 0, nextWakeAt: null, watchedPullRequests: [], githubTriggers: [] })
    expect(typeof idle.idleSince).toBe('string')
    expect(r.state()).toBe('ready')
    activity.sessionStarted()
    expect(r.state()).toBe('busy')
    expect(r.report()).toMatchObject({ busy: true, busyReasons: ['session_processing'], idleSince: null, busySessions: 1 })
    expect(metricsSnapshot().runner_busy).toBe(1)
    activity.sessionStopped()
    r.report()
    expect(metricsSnapshot().runner_busy).toBe(0)
  })

  it('stopping wins over draining, draining over busy', () => {
    const { r, activity, setStopping } = reporter()
    activity.sessionStarted()
    r.drain()
    expect(r.state()).toBe('draining')
    setStopping(true)
    expect(r.state()).toBe('stopping')
  })

  it('a read-out that throws leaves the report neutral instead of failing the beat', () => {
    const { r } = reporter()
    r.setEngine({ watch: () => { throw new Error('threads.json broken') }, nextScheduledRun: () => { throw new Error('automations.json broken') } })
    expect(r.report()).toMatchObject({ watchedPullRequests: [], githubTriggers: [], nextWakeAt: null })
    expect(lines.some(l => l.event === 'heartbeat.sent' && l.fields.result === 'watch_unreadable')).toBe(true)
  })

  it('cuts long repository names and event names to the schema\'s limits', async () => {
    const { r } = reporter()
    r.setEngine({ watch: () => ({ pullRequests: [{ repo: 'a'.repeat(300), number: 1 }], githubTriggers: [{ repo: 'b'.repeat(300), event: 'e'.repeat(100) }], ownBranches: [{ repo: 'acme/app', branch: 'x'.repeat(251) }, ...Array.from({ length: 501 }, (_, i) => ({ repo: 'acme/app', branch: `feature/${i}` }))], nextRetryAt: null }), nextScheduledRun: () => null })
    const { api, bodies } = platform()
    const hb = heartbeatFor(api, r)
    await hb.beat()
    expect(bodies[0]!.watchedPullRequests[0]!.repo).toHaveLength(200)
    expect(bodies[0]!.githubTriggers[0]!.event).toHaveLength(60)
    // #2305: a name that is cut would be another branch's; of too many the newest go
    expect(bodies[0]!.ownBranches).toHaveLength(500)
    expect([bodies[0]!.ownBranches![0], bodies[0]!.ownBranches!.at(-1)]).toEqual([{ repo: 'acme/app', branch: 'feature/1' }, { repo: 'acme/app', branch: 'feature/500' }])
    // Heartbeat traffic stays under 1 KB per beat for an ordinary runner
    const { r: plain } = reporter()
    const p2 = platform()
    await heartbeatFor(p2.api, plain).beat()
    expect(JSON.stringify(p2.bodies[0]).length).toBeLessThan(1024)
  })
})

describe('RUN-08 heartbeat sends', () => {
  it('a change of busy sends a beat at once (well within 5 s); several changes close together send one', async () => {
    const tracked = new ActivityTracker({ onChange: () => hb.beatSoon() })
    cleanups.push(() => tracked.stop())
    const r = new StatusReporter({ activity: tracked, stopping: () => false, stop: () => {}, shutdownMs: 1_000 })
    const { api, bodies } = platform()
    const hb = heartbeatFor(api, r)
    const started = Date.now()
    tracked.sessionStarted()
    tracked.keepThreadsAwake(true)
    tracked.touch('person_active')
    await until(() => bodies.length >= 1)
    expect(Date.now() - started).toBeLessThan(1_000)
    await Bun.sleep(250)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ state: 'busy', busy: true, busyReasons: ['session_processing', 'thread_working', 'person_active'] })
  })

  it('the beat a change triggers carries the change', async () => {
    const tracked = new ActivityTracker({ onChange: () => hb.beatSoon() })
    cleanups.push(() => tracked.stop())
    const r = new StatusReporter({ activity: tracked, stopping: () => false, stop: () => {}, shutdownMs: 1_000 })
    const { api, bodies } = platform()
    const hb = heartbeatFor(api, r)
    tracked.sessionStarted()
    await until(() => bodies.length >= 1)
    expect(bodies[0]).toMatchObject({ state: 'busy', busy: true, busyReasons: ['session_processing'], busySessions: 1 })
    tracked.sessionStopped()
    await until(() => bodies.length >= 2)
    expect(bodies[1]).toMatchObject({ state: 'ready', busy: false, busyReasons: [] })
    expect(typeof bodies[1]!.idleSince).toBe('string')
  })

  it('while the platform fails, beats are retried with growing jittered waits and never stop; the first that passes carries the state of then', async () => {
    const tracked = new ActivityTracker()
    cleanups.push(() => tracked.stop())
    const r = new StatusReporter({ activity: tracked, stopping: () => false, stop: () => {}, shutdownMs: 1_000 })
    const { api, bodies, state } = platform()
    state.fail = true
    const times: number[] = []
    const failing: PlatformApi = { baseUrl: api.baseUrl, call: async req => { times.push(Date.now()); return api.call(req) } }
    const hb = heartbeatFor(failing, r, { intervalMs: 400, retryBaseMs: 20, random: () => 1 })
    await hb.beat()
    await until(() => times.length >= 6, 5_000)
    expect(hb.failures()).toBeGreaterThanOrEqual(5)
    const gaps = times.slice(1).map((t, i) => t - times[i]!)
    // 20, 40, 80, 160, then capped at the 400 ms period
    expect(gaps[0]!).toBeGreaterThanOrEqual(15)
    expect(gaps[2]!).toBeGreaterThan(gaps[0]!)
    expect(Math.max(...gaps)).toBeLessThan(400 + 150)
    expect(metricsSnapshot().runner_heartbeat_failures_total).toBeGreaterThanOrEqual(5)
    // One warning line for the first failure, not one per retry
    expect(lines.filter(l => l.event === 'runner.heartbeat' && l.fields.result === 'failed')).toHaveLength(1)
    // Work went on meanwhile: the state changed while nothing got through
    tracked.sessionStarted()
    state.fail = false
    await until(() => bodies.length >= 1, 3_000)
    expect(bodies[0]).toMatchObject({ state: 'busy', busy: true, busyReasons: ['session_processing'] })
    expect(hb.failures()).toBe(0)
    expect(lines.some(l => l.event === 'runner.heartbeat' && l.fields.result === 'ok' && Number(l.fields.after) >= 5)).toBe(true)
  })

  it('jitter spreads retries between half and all of the wait', async () => {
    const tracked = new ActivityTracker()
    cleanups.push(() => tracked.stop())
    const r = new StatusReporter({ activity: tracked, stopping: () => false, stop: () => {}, shutdownMs: 1_000 })
    const { api, state } = platform()
    state.fail = true
    const times: number[] = []
    const failed: number[] = []
    const failing: PlatformApi = {
      baseUrl: api.baseUrl,
      call: async req => {
        times.push(Date.now())
        try { return await api.call(req) } finally { failed.push(Date.now()) }
      },
    }
    const hb = heartbeatFor(failing, r, { intervalMs: 10_000, retryBaseMs: 1_000, random: () => 0 })
    await hb.beat()
    await until(() => times.length >= 2, 5_000)
    // random 0 gives half the 1 s wait, counted from the failed beat's answer (not its start, so
    // the round trip does not count). All of the wait would be 1,000 ms; 450 ms of headroom covers
    // a busy macOS runner's late timer (it came 98 ms late on 1182d4dc7 against a 100 ms wait).
    const wait = times[1]! - failed[0]!
    expect(wait).toBeGreaterThanOrEqual(480)
    expect(wait).toBeLessThan(950)
  })
})

describe('RUN-08 heartbeat answer: OPS-16 switches and the drain', () => {
  it('disabledFeatures switches features off until an answer leaves them out', async () => {
    const { r } = reporter()
    const { api, state } = platform()
    const hb = heartbeatFor(api, r)
    expect(isFeatureDisabled('cloud.tasks.start')).toBe(false)
    state.answer = { ...ANSWER, disabledFeatures: ['cloud.tasks.start', 'cloud.browser_tool'] }
    await hb.beat()
    expect(isFeatureDisabled('cloud.tasks.start')).toBe(true)
    expect(isFeatureDisabled('cloud.browser_tool')).toBe(true)
    state.answer = ANSWER
    await hb.beat()
    expect(isFeatureDisabled('cloud.tasks.start')).toBe(false)
    const switched = lines.filter(l => l.event === 'runner.features')
    expect(switched).toHaveLength(2)
  })

  it('desiredState stopped: the next beat says draining, the stop starts after the grace, once', async () => {
    const { r, stops, drains } = reporter()
    const { api, bodies, state } = platform()
    const hb = heartbeatFor(api, r)
    state.answer = { ...ANSWER, desiredState: 'stopped' }
    await hb.beat()
    expect(drains).toEqual([null])
    await hb.beat()
    expect(bodies.at(-1)!.state).toBe('draining')
    await until(() => stops.length === 1)
    expect(stops).toEqual(['drain'])
    // Another stopped answer starts nothing more
    await hb.beat()
    await Bun.sleep(80)
    expect(stops).toEqual(['drain'])
    expect(drains).toHaveLength(1)
    expect(lines.filter(l => l.event === 'drain.started')).toHaveLength(1)
  })

  it('stopBy: the stop starts shutdownMs before it, so it is over by then', () => {
    let now = Date.parse('2026-11-30T00:00:00Z')
    const { r, stops } = reporter({ now: () => now, shutdownMs: 25_000, drainGraceMs: 1_000 })
    const realSetTimeout = globalThis.setTimeout
    const delays: number[] = []
    globalThis.setTimeout = ((fn: () => void, ms: number) => { delays.push(ms); return realSetTimeout(fn, 1_000_000) }) as typeof setTimeout
    try {
      r.drain(new Date(now + 120_000).toISOString())
      // A stopBy closer than the stop takes still waits the grace for the draining beat
      const { r: soon } = reporter({ now: () => now, shutdownMs: 25_000, drainGraceMs: 1_000 })
      soon.drain(new Date(now + 5_000).toISOString())
      // An unreadable stopBy is no deadline
      const { r: bad } = reporter({ now: () => now, shutdownMs: 25_000, drainGraceMs: 1_000 })
      bad.drain('soon')
    } finally {
      globalThis.setTimeout = realSetTimeout
    }
    expect(delays).toEqual([95_000, 1_000, 1_000])
    expect(stops).toEqual([])
    now += 1
  })

  it('no drain while the stop already began', () => {
    const { r, drains, setStopping } = reporter()
    setStopping(true)
    r.onAnswer({ ...ANSWER, desiredState: 'stopped' })
    expect(drains).toEqual([])
    expect(r.draining).toBe(false)
  })
})
