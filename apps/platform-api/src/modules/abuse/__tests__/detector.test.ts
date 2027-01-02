/**
 * The abuse detector's rules (OPS-13 step 6) on the `fake` source's recorded samples: each signal, the thresholds, the
 * agent-turn exemption, the 60-minute stop, mining's suspension, a failing source (no stop, a failure counted and
 * logged), once per finding across cycles, what is skipped, and what a signal holds (never command text).
 */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { parseBlocklist } from '../blocklist.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { ABUSE_ACTIONS, ABUSE_DETECT_JOB, ABUSE_RULES, busiestWindow, evaluateAbuse, runAbuseDetection, THRESHOLDS, type AgentActivity, type EvaluateInput, type WorkspaceInfo } from '../detector.ts'
import { registerAbuseJobs } from '../jobs.ts'
import { ABUSE_SIGNAL_SERIES, createAbuseMetrics } from '../metrics.ts'
import { FakeAbuseSource, type CpuSample, type EgressEvent } from '../source.ts'

const ORG = '01970000-0000-7000-8000-00000000a001'
const OTHER_ORG = '01970000-0000-7000-8000-00000000b001'
const WS = '01970000-0000-7000-8000-00000000a0a1'
const WS2 = '01970000-0000-7000-8000-00000000a0a2'
const NOW = Date.parse('2026-11-30T12:00:00.000Z')
const MIN = 60_000

const blocklist = parseBlocklist('port 3333\nport 14444\nhost nanopool.org\nhost xmrpool.eu\nhost 198.51.100.7\n').list

const running: WorkspaceInfo = { orgId: ORG, state: 'running', desiredState: 'running', skip: false }

function input(over: Partial<EvaluateInput> = {}): EvaluateInput {
  return {
    now: new Date(NOW),
    cpu: [],
    egress: [],
    workspaces: new Map([
      [WS, running],
      [WS2, { ...running }],
    ]),
    activity: new Map(),
    lastSignals: new Map(),
    blocklist,
    ...over,
  }
}

const ev = (minutesAgo: number, host: string, port: number, allowed = false, workspaceId = WS, orgId: string | null = ORG): EgressEvent => ({ orgId, workspaceId, at: new Date(NOW - minutesAgo * MIN), host, port, allowed })

/** CPU samples every 5 minutes from `fromMinutesAgo` to now, all at `ratio` unless `at` says otherwise. */
function cpu(fromMinutesAgo: number, ratio: number, at: Record<number, number> = {}, workspaceId = WS): CpuSample[] {
  const out: CpuSample[] = []
  for (let m = fromMinutesAgo; m >= 0; m -= 5) out.push({ orgId: ORG, workspaceId, at: new Date(NOW - m * MIN), cpuRatio: at[m] ?? ratio })
  return out
}

/** Keys a signal's details may have: ids, host names, ports, counts and times only. */
const DETAIL_KEYS = new Set([
  'attempts',
  'allowed',
  'hosts',
  'ports',
  'listed_hosts',
  'listed_ports',
  'first_at',
  'last_at',
  'distinct_hosts',
  'window_minutes',
  'port',
  'denials',
  'minutes',
  'samples',
  'cpu_ratio_min',
  'cpu_ratio_avg',
  'high_since',
  'last_sample_at',
  'last_agent_turn_ended_at',
])

describe('mining', () => {
  test('one refused attempt to a pool under a listed host suspends the workspace', () => {
    const [f, ...rest] = evaluateAbuse(input({ egress: [ev(3, 'xmr-eu1.nanopool.org', 14444), ev(2, 'github.com', 443, true)] }))
    expect(rest).toEqual([])
    expect(f).toMatchObject({ orgId: ORG, workspaceId: WS, rule: 'mining', action: 'suspend' })
    expect(f!.details).toEqual({
      attempts: 1,
      allowed: 0,
      hosts: ['xmr-eu1.nanopool.org'],
      ports: [14444],
      listed_hosts: ['nanopool.org'],
      listed_ports: [14444],
      first_at: new Date(NOW - 3 * MIN).toISOString(),
      last_at: new Date(NOW - 3 * MIN).toISOString(),
    })
  })

  test('a listed port on any host, and a listed address, count; a name that only ends like a listed one does not', () => {
    expect(evaluateAbuse(input({ egress: [ev(1, '203.0.113.9', 3333)] })).map((f) => f.rule)).toEqual(['mining'])
    expect(evaluateAbuse(input({ egress: [ev(1, '198.51.100.7', 443, true)] })).map((f) => f.rule)).toEqual(['mining'])
    expect(evaluateAbuse(input({ egress: [ev(1, 'notnanopool.org', 443), ev(1, 'nanopool.org.example.com', 443), ev(1, 'github.com', 443, true)] }))).toEqual([])
  })

  test('the evidence lists the most frequent first, and ties in order: ports as numbers, hosts as text', () => {
    const [f] = evaluateAbuse(input({ egress: [ev(3, 'xmr-eu1.nanopool.org', 14444), ev(2, '203.0.113.9', 3333), ev(1, 'xmrpool.eu', 443), ev(1, 'xmrpool.eu', 443)] }))
    expect([f!.details.ports, f!.details.listed_ports, f!.details.hosts, f!.details.listed_hosts]).toEqual([
      [443, 3333, 14444],
      [3333, 14444],
      ['xmrpool.eu', '203.0.113.9', 'xmr-eu1.nanopool.org'],
      ['xmrpool.eu', 'nanopool.org'],
    ])
  })

  test('only attempts after the last mining signal count', () => {
    const lastSignals = new Map([[`${WS}:mining:suspend`, new Date(NOW - 2 * MIN)]])
    expect(evaluateAbuse(input({ egress: [ev(4, 'xmrpool.eu', 443)], lastSignals }))).toEqual([])
    expect(evaluateAbuse(input({ egress: [ev(4, 'xmrpool.eu', 443), ev(1, 'xmrpool.eu', 443)], lastSignals }))[0]!.details.attempts).toBe(1)
  })

  test('a workspace suspended for mining in this cycle gets no compute signal as well', () => {
    const fs = evaluateAbuse(input({ egress: [ev(1, 'xmrpool.eu', 3333)], cpu: cpu(65, 1) }))
    expect(fs.map((f) => `${f.rule}:${f.action}`)).toEqual(['mining:suspend'])
  })
})

describe('scanning, mail and egress denials', () => {
  const hosts = (count: number, spreadMinutes: number, port = 443, allowed = false) =>
    Array.from({ length: count }, (_, i) => ev(spreadMinutes - (i * spreadMinutes) / count, `h${i}.example.net`, port, allowed))

  test('scanning: 100 distinct hosts within 10 minutes is a ticket; 99, or 100 spread over 20 minutes, is not', () => {
    const [f] = evaluateAbuse(input({ egress: hosts(100, 9, 443, true) }))
    expect(f).toMatchObject({ rule: 'scanning', action: 'ticket' })
    expect(f!.details.distinct_hosts).toBe(100)
    expect((f!.details.hosts as string[]).length).toBe(20)
    expect(evaluateAbuse(input({ egress: hosts(99, 9, 443, true) }))).toEqual([])
    expect(evaluateAbuse(input({ egress: hosts(100, 14, 443, true) }))).toEqual([])
    // The same host a thousand times is not a scan
    expect(evaluateAbuse(input({ egress: Array.from({ length: 1000 }, (_, i) => ev(i / 200, 'api.example.net', 443, true)) }))).toEqual([])
  })

  test('mail: 20 attempts to port 25 within an hour is a ticket; 19 is not; other ports do not count', () => {
    const mail = (n: number) => Array.from({ length: n }, (_, i) => ev(55 - i * 2, `mx${i % 3}.example.org`, 25))
    const [f] = evaluateAbuse(input({ egress: mail(20) }))
    expect(f).toMatchObject({ rule: 'mail', action: 'ticket', details: { attempts: 20, port: 25, window_minutes: 60 } })
    expect(evaluateAbuse(input({ egress: mail(19) }))).toEqual([])
    expect(evaluateAbuse(input({ egress: Array.from({ length: 30 }, (_, i) => ev(50 - i, 'mx.example.org', 587)) }))).toEqual([])
  })

  test('egress denials: 200 refused within 10 minutes is a ticket; 199, or allowed connections, are not', () => {
    const refused = (n: number, allowed = false) => Array.from({ length: n }, (_, i) => ev(9 - (i * 9) / n, `d${i % 5}.example.com`, 443, allowed))
    const [f] = evaluateAbuse(input({ egress: refused(200) }))
    expect(f).toMatchObject({ rule: 'egress_denials', action: 'ticket', details: { denials: 200, window_minutes: 10 } })
    expect(f!.details.hosts).toEqual(['d0.example.com', 'd1.example.com', 'd2.example.com', 'd3.example.com', 'd4.example.com'])
    expect(evaluateAbuse(input({ egress: refused(199) }))).toEqual([])
    expect(evaluateAbuse(input({ egress: refused(300, true) }))).toEqual([])
  })

  test('a ticket is not raised again for the same events in the next cycle', () => {
    const egress = hosts(120, 8, 443, true)
    const first = evaluateAbuse(input({ egress }))
    expect(first.map((f) => f.rule)).toEqual(['scanning'])
    expect(evaluateAbuse(input({ egress, now: new Date(NOW + 5 * MIN), lastSignals: new Map([[`${WS}:scanning:ticket`, new Date(NOW)]]) }))).toEqual([])
  })

  test('busiestWindow counts events, or distinct keys, in the busiest window', () => {
    const list = [ev(10, 'a', 1), ev(9, 'b', 1), ev(8.5, 'a', 1), ev(2, 'c', 1), ev(1, 'd', 1), ev(0.5, 'd', 1)]
    expect(busiestWindow(list, 3 * MIN).count).toBe(3)
    expect(busiestWindow(list, 3 * MIN, (e) => e.host).count).toBe(2)
    expect(busiestWindow([], MIN)).toEqual({ count: 0, events: [] })
  })
})

describe('compute without an agent', () => {
  test('90 % for 30 minutes is a ticket; at 60 minutes the runner is stopped', () => {
    expect(evaluateAbuse(input({ cpu: cpu(25, 0.95) }))).toEqual([])
    const [ticket] = evaluateAbuse(input({ cpu: cpu(30, 0.95) }))
    expect(ticket).toMatchObject({ rule: 'compute', action: 'ticket', details: { minutes: 30, samples: 7, cpu_ratio_min: 0.95, cpu_ratio_avg: 0.95 } })
    const [stop] = evaluateAbuse(input({ cpu: cpu(60, 0.92) }))
    expect(stop).toMatchObject({ rule: 'compute', action: 'stop', details: { minutes: 60 } })
  })

  test('a dip below 90 % starts the count again; 89 % is not high', () => {
    expect(evaluateAbuse(input({ cpu: cpu(65, 0.97, { 20: 0.5 }) }))).toEqual([])
    expect(evaluateAbuse(input({ cpu: cpu(65, 0.89) }))).toEqual([])
    expect(evaluateAbuse(input({ cpu: cpu(65, 0.97, { 35: 0.5 }) })).map((f) => f.action)).toEqual(['ticket'])
  })

  test('a gap of more than 15 minutes without samples breaks the run, and a runner no longer sampled is left alone', () => {
    const gap = cpu(65, 0.97).filter((s) => !(s.at.getTime() > NOW - 40 * MIN && s.at.getTime() < NOW - 20 * MIN))
    expect(evaluateAbuse(input({ cpu: gap }))).toEqual([])
    const stale = cpu(65, 0.97).map((s) => ({ ...s, at: new Date(s.at.getTime() - 20 * MIN) }))
    expect(evaluateAbuse(input({ cpu: stale }))).toEqual([])
  })

  test('an agent turn running now exempts the workspace; one that ended counts the time from its end', () => {
    const busy = new Map<string, AgentActivity>([[WS, { runningNow: true, turns: [] }]])
    expect(evaluateAbuse(input({ cpu: cpu(65, 0.99), activity: busy }))).toEqual([])
    const endedTenMinutesAgo = new Map<string, AgentActivity>([[WS, { runningNow: false, turns: [[NOW - 50 * MIN, NOW - 10 * MIN]] }]])
    expect(evaluateAbuse(input({ cpu: cpu(65, 0.99), activity: endedTenMinutesAgo }))).toEqual([])
    const ended35 = new Map<string, AgentActivity>([[WS, { runningNow: false, turns: [[NOW - 64 * MIN, NOW - 35 * MIN]] }]])
    const [f] = evaluateAbuse(input({ cpu: cpu(65, 0.99), activity: ended35 }))
    expect(f).toMatchObject({ rule: 'compute', action: 'ticket', details: { minutes: 35, last_agent_turn_ended_at: new Date(NOW - 35 * MIN).toISOString() } })
    // A turn that ended before the CPU went up does not matter
    const before = new Map<string, AgentActivity>([[WS, { runningNow: false, turns: [[NOW - 120 * MIN, NOW - 70 * MIN]] }]])
    expect(evaluateAbuse(input({ cpu: cpu(65, 0.99), activity: before })).map((f) => f.action)).toEqual(['stop'])
  })

  test('one ticket and one stop per run of high CPU', () => {
    const ticketed = new Map([[`${WS}:compute:ticket`, new Date(NOW - 20 * MIN)]])
    expect(evaluateAbuse(input({ cpu: cpu(45, 0.95), lastSignals: ticketed }))).toEqual([])
    expect(evaluateAbuse(input({ cpu: cpu(60, 0.95), lastSignals: ticketed })).map((f) => f.action)).toEqual(['stop'])
    const stopped = new Map([[`${WS}:compute:stop`, new Date(NOW - 1 * MIN)]])
    expect(evaluateAbuse(input({ cpu: cpu(70, 0.95), lastSignals: stopped }))).toEqual([])
    // A signal of an earlier run (before this one began) does not hold this one back
    const earlier = new Map([[`${WS}:compute:ticket`, new Date(NOW - 80 * MIN)]])
    expect(evaluateAbuse(input({ cpu: cpu(35, 0.95), lastSignals: earlier })).map((f) => f.action)).toEqual(['ticket'])
  })

  test('a workspace that is not meant to run gets no compute signal', () => {
    const stopping = new Map([[WS, { ...running, desiredState: 'stopped' }]])
    expect(evaluateAbuse(input({ cpu: cpu(65, 0.99), workspaces: stopping }))).toEqual([])
  })
})

describe('what is skipped', () => {
  test('suspended or deleted workspaces, unknown ones, and samples naming another organisation', () => {
    const skip = new Map([[WS, { ...running, skip: true }]])
    expect(evaluateAbuse(input({ egress: [ev(1, 'xmrpool.eu', 3333)], cpu: cpu(65, 1), workspaces: skip }))).toEqual([])
    expect(evaluateAbuse(input({ egress: [ev(1, 'xmrpool.eu', 3333, false, '01970000-0000-7000-8000-00000000ffff')] }))).toEqual([])
    expect(evaluateAbuse(input({ egress: [ev(1, 'xmrpool.eu', 3333, false, WS, OTHER_ORG)] }))).toEqual([])
    // A source that cannot tell the organisation is fine: the database says it
    expect(evaluateAbuse(input({ egress: [ev(1, 'xmrpool.eu', 3333, false, WS, null)] })).map((f) => f.orgId)).toEqual([ORG])
  })

  test('null inputs (a failed read) evaluate nothing', () => {
    expect(evaluateAbuse(input({ egress: null, cpu: null }))).toEqual([])
  })
})

describe('signals hold host names, ports, counts and times only', () => {
  test('every rule', () => {
    const egress = [
      ev(1, 'xmrpool.eu', 3333),
      ...Array.from({ length: 120 }, (_, i) => ev(8 - i / 20, `s${i}.example.net`, 22)),
      ...Array.from({ length: 25 }, (_, i) => ev(50 - i, 'mx.example.org', 25, false, WS2)),
      ...Array.from({ length: 210 }, (_, i) => ev(9 - i / 30, 'blocked.example.com', 443, false, WS2)),
    ]
    const fs = evaluateAbuse(input({ egress, cpu: cpu(65, 1, {}, WS2) }))
    expect(fs.map((f) => `${f.workspaceId === WS ? 1 : 2}:${f.rule}:${f.action}`).sort()).toEqual(['1:mining:suspend', '1:scanning:ticket', '2:compute:stop', '2:egress_denials:ticket', '2:mail:ticket'])
    for (const f of fs) {
      for (const key of Object.keys(f.details)) expect([f.rule, key, DETAIL_KEYS.has(key)]).toEqual([f.rule, key, true])
      expect(JSON.stringify(f.details).length).toBeLessThan(4096)
    }
  })
})

describe('a cycle (runAbuseDetection)', () => {
  /** A database that answers the queries by name and records what was asked (no PostgreSQL in unit tests). */
  function recordingDb(answers: Record<string, unknown[]> = {}) {
    const calls: string[] = []
    const tx = { named: (name: string) => async () => (calls.push(name), answers[name] ?? []), orgId: ORG }
    const db = {
      system: async (task: string, fn: (t: typeof tx) => unknown) => (calls.push(`system:${task}`), fn(tx)),
      withOrg: async (orgId: string, fn: (t: typeof tx) => unknown) => (calls.push(`withOrg:${orgId}`), fn({ ...tx, orgId })),
    }
    return { db: db as unknown as Db, calls }
  }

  test('a failing source stops nothing: the failure is counted and logged, and the last success stays behind', async () => {
    const source = new FakeAbuseSource({ egress: [ev(1, 'xmrpool.eu', 3333)], cpu: cpu(65, 1) })
    source.fail(new Error('metrics backend answered 503'))
    const registry = new MetricsRegistry()
    const metrics = createAbuseMetrics(registry)
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const { db, calls } = recordingDb()
    const r = await runAbuseDetection({ db, source, blocklist, audit: { record: async () => {}, recordAll: async () => {} }, metrics, logger: log.logger, now: () => NOW })
    expect(r.failed.sort()).toEqual(['cpu', 'egress'])
    expect(r.findings).toEqual([])
    expect(calls.filter((c) => c.startsWith('withOrg:'))).toEqual([])
    expect(metrics.sourceFailures.get({ input: 'cpu' })).toBe(1)
    expect(metrics.sourceFailures.get({ input: 'egress' })).toBe(1)
    expect(metrics.lastRun.get()).toBe(NOW / 1000)
    expect(metrics.lastSuccess.get()).toBe(0)
    // Every cycle is timed, failed or not (this one well under the first bucket)
    expect(registry.render()).toContain('\nabuse_detector_run_seconds_bucket{le="0.1"} 1\n')
    expect(registry.render()).toContain('\nabuse_detector_run_seconds_count 1\n')
    const failed = log.lines.filter((l) => l.includes('"event":"abuse.source_failed"')).map((l) => JSON.parse(l))
    // The logger writes an `error` field as { message } (redacted)
    expect(failed.map((l) => [l.level, l.input, l.source, l.error.message]).sort()).toEqual([
      ['error', 'cpu', 'fake', 'metrics backend answered 503'],
      ['error', 'egress', 'fake', 'metrics backend answered 503'],
    ])
    expect(log.lines.some((l) => l.includes('"event":"abuse.signal"'))).toBe(false)

    // The source answers again: the next cycle succeeds
    source.recover()
    await runAbuseDetection({ db, source: new FakeAbuseSource(), blocklist, audit: { record: async () => {}, recordAll: async () => {} }, metrics, logger: log.logger, now: () => NOW + 300_000 })
    expect(metrics.lastSuccess.get()).toBe((NOW + 300_000) / 1000)
  })

  test("one input failing leaves the other's rules running", async () => {
    const source = new FakeAbuseSource({ egress: [ev(1, 'xmrpool.eu', 3333)], cpu: cpu(65, 1) })
    source.fail(new Error('docker stats timed out'), 'cpu')
    const metrics = createAbuseMetrics(new MetricsRegistry())
    const { db, calls } = recordingDb({ 'abuse.workspaces': [{ id: WS, org_id: ORG, state: 'running', desired_state: 'running', skip: false }] })
    const r = await runAbuseDetection({ db, source, blocklist, audit: { record: async () => {}, recordAll: async () => {} }, metrics, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger, now: () => NOW })
    expect(r.failed).toEqual(['cpu'])
    expect(r.findings.map((f) => `${f.rule}:${f.action}`)).toEqual(['mining:suspend'])
    // It went on to suspend in the organisation's transaction (the recording database has no such workspace, so nothing was written)
    expect(calls).toContain(`withOrg:${ORG}`)
    expect(r.written).toBe(0)
    expect(metrics.lastSuccess.get()).toBe(0)
  })

  test('500 runners with an hour of samples and 300 egress decisions each are evaluated well within the 60 s budget', () => {
    const workspaces = new Map<string, WorkspaceInfo>()
    const cpuAll: CpuSample[] = []
    const egress: EgressEvent[] = []
    for (let i = 0; i < 500; i++) {
      const id = `01970000-0000-7000-8000-${String(i).padStart(12, '0')}`
      workspaces.set(id, running)
      cpuAll.push(...cpu(70, i % 2 ? 0.95 : 0.3, {}, id))
      for (let j = 0; j < 300; j++) egress.push(ev(70 - j / 5, `h${j % 40}.example.com`, 443, j % 3 !== 0, id))
    }
    const start = performance.now()
    const fs = evaluateAbuse(input({ cpu: cpuAll, egress, workspaces }))
    const ms = performance.now() - start
    console.log(`[abuse] evaluated 500 workspaces (${cpuAll.length} samples, ${egress.length} decisions) in ${Math.round(ms)} ms`)
    expect(fs.filter((f) => f.rule === 'compute').length).toBe(250)
    expect(ms).toBeLessThan(5_000)
  })

  test('the thresholds are the issue’s', () => {
    expect(THRESHOLDS).toEqual({
      compute: { cpuRatio: 0.9, ticketMinutes: 30, stopMinutes: 60, maxGapMinutes: 15 },
      scanning: { hosts: 100, windowMinutes: 10 },
      mail: { port: 25, attempts: 20, windowMinutes: 60 },
      egressDenials: { denials: 200, windowMinutes: 10 },
    })
  })
})

describe('metrics the alerts read', () => {
  test("every rule and action is exported at 0 before any signal, so increase() sees an instance's first signal", () => {
    const registry = new MetricsRegistry()
    createAbuseMetrics(registry)
    const text = registry.render()
    for (const { rule, action } of ABUSE_SIGNAL_SERIES) expect(text).toContain(`\nabuse_signals_total{rule="${rule}",action="${action}"} 0\n`)
    for (const input of ['cpu', 'egress']) expect(text).toContain(`\nabuse_source_failures_total{input="${input}"} 0\n`)
    // The pairs are the detector's own, and every rule has one
    for (const { rule, action } of ABUSE_SIGNAL_SERIES) expect([rule, ABUSE_RULES.includes(rule), ABUSE_ACTIONS.includes(action)]).toEqual([rule, true, true])
    expect(new Set(ABUSE_SIGNAL_SERIES.map((p) => p.rule))).toEqual(new Set(ABUSE_RULES))
  })

  test('registering the job marks the instance and starts both timestamps at that moment; a later registration keeps them', () => {
    const registry = new MetricsRegistry()
    const metrics = createAbuseMetrics(registry)
    expect([metrics.enabled.get(), metrics.lastRun.get(), metrics.lastSuccess.get()]).toEqual([0, 0, 0])
    const jobs = new JobRegistry()
    registerAbuseJobs(jobs, { source: new FakeAbuseSource(), blocklist, audit: { record: async () => {}, recordAll: async () => {} }, metrics }, () => NOW)
    expect(jobs.get(ABUSE_DETECT_JOB)).toMatchObject({ schedule: { everySeconds: 300 }, maxAttempts: 1 })
    expect([metrics.enabled.get(), metrics.lastRun.get(), metrics.lastSuccess.get()]).toEqual([1, NOW / 1000, NOW / 1000])
    registerAbuseJobs(jobs, { source: new FakeAbuseSource(), blocklist, audit: { record: async () => {}, recordAll: async () => {} }, metrics }, () => NOW + 60_000)
    expect([metrics.lastRun.get(), metrics.lastSuccess.get()]).toEqual([NOW / 1000, NOW / 1000])
  })
})
