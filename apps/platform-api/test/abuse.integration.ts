/**
 * The abuse detector against PostgreSQL (OPS-13 step 6, #464): one `abuse.detect` cycle over the `fake` source's
 * samples and the workspaces PLT-07 runs (its `fake` provider, a worker polling every second as the worker role does).
 *
 * Covered: a runner that tried to reach a blocklisted host is stopped and its workspace suspended within one cycle,
 * with its `abuse_signals` row, the `admin.suspended` row (actor system `abuse.detect`) and the count the page reads,
 * and another organisation is untouched; compute without an agent opens a ticket at 30 minutes and stops the runner
 * at 60, while an agent turn running or just ended exempts it; scanning, mail and egress denials write a ticket each
 * and change nothing, and the next cycle writes none again; a failing source stops and writes nothing; the rows are
 * isolated by organisation for the request role; `bun run admin abuse list`; signals older than a year are deleted;
 * the log lines hold ids, hosts, ports and counts only.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { runAdmin } from '../src/admin/cli.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { readBlocklist } from '../src/modules/abuse/blocklist.ts'
import { ABUSE_DETECT_JOB, ABUSE_DETECT_SECONDS, runAbuseDetection, type DetectionResult } from '../src/modules/abuse/detector.ts'
import { registerAbuseJobs } from '../src/modules/abuse/jobs.ts'
import { createAbuseMetrics, type AbuseMetrics } from '../src/modules/abuse/metrics.ts'
import { FakeAbuseSource, type CpuSample, type EgressEvent } from '../src/modules/abuse/source.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { registerRunnerJobs } from '../src/modules/runners/jobs.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { RECONCILE_JOB } from '../src/modules/runners/reconciler.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics, MetricsRegistry } from '../src/observability/metrics.ts'
import { startTestRunner, type TestRunner } from './helpers/test-runner.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(90_000)

const MIN = 60_000
/** The issue's limit from the attempt to a stopped runner and a suspended workspace: one cycle plus stop time. */
const MINING_LIMIT_MS = 6 * MIN

let w: OrgsWorld
let ctx: TwoOrgContext
let cfg: PlatformConfig
let tr: TestRunner
let fake: FakeRunnerProvider
let runners: RunnerServices
let app: WorldApp
let worker: WorkerHandle | null = null
const source = new FakeAbuseSource()
let metrics: AbuseMetrics
const detectorLog = createCapturingLogger({ env: 'test', version: 'test' })
const workerLog = createCapturingLogger({ env: 'test', version: 'test' })
let n = 0

const A = () => ctx.orgA.id
const B = () => ctx.orgB.id

function cycle(): Promise<DetectionResult> {
  return runAbuseDetection({ db: w.t.db, source, blocklist: readBlocklist(), audit: createAuditSink({ db: w.t.db, env: 'test' }), metrics, logger: detectorLog.logger })
}

async function repositories(orgId: string): Promise<string[]> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(45_000_000 + k)}, ${`abuse-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(46_000_000 + k)}, ${`abuse-${k}/repo`}, 'main', true,
      ${`http://127.0.0.1:4110/abuse-${k}/repo`}, ${`http://127.0.0.1:4110/abuse-${k}/repo.git`}, ${now})`
  return [id]
}

async function row(id: string): Promise<Record<string, any>> {
  const [r] = (await w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>
  return r!
}

async function settle(id: string, orgId: string): Promise<void> {
  // The test runner gets ready in real time and this file's reconcile worker can hold the workspace, so 'poll' and
  // 'busy' wait in real time (up to 10 s), and only a backoff moves the clock: 20 quick tries ran out while the
  // workspace was still starting in Cloud CI run 49439409732
  for (let i = 0; i < 100; i++) {
    const r = await runners.reconciler!.reconcileOne(orgId, id)
    if (r === 'settled' || r === 'gone') return
    if (r === 'poll' || r === 'busy') await Bun.sleep(100)
    else w.clock.now += 1000
  }
}

const ownerOf = (orgId: string) => (orgId === A() ? ctx.members.A.owner : ctx.members.B.owner)

async function runningWorkspace(orgId: string): Promise<string> {
  const owner = ownerOf(orgId)
  const create = async () => app.call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `abuse-${++n}`, repositoryIds: await repositories(orgId) })
  let res = await create()
  if (res.status === 429) {
    w.clock.now += (Number(res.body.error.details.retryAfterSeconds) + 1) * 1000
    res = await create()
  }
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  await settle(id, orgId)
  if ((await row(id)).state !== 'running') throw new Error(`the workspace does not run: ${(await row(id)).state}`)
  return id
}

async function within(limitMs: number, check: () => Promise<boolean>): Promise<number> {
  const start = Date.now()
  while (Date.now() - start < limitMs) {
    if (await check()) return Date.now() - start
    await Bun.sleep(50)
  }
  throw new Error(`not within ${limitMs} ms`)
}

const signals = async (workspaceId: string) =>
  (await w.t.admin`select id, org_id, rule, action, details, created_at from abuse_signals where workspace_id = ${workspaceId} order by created_at, id`) as Array<Record<string, any>>

const auditRows = async (action: string, targetId: string) =>
  (await w.t.admin`select org_id, actor_type, actor_id, details from audit_events where action = ${action} and target_id = ${targetId} order by occurred_at, id`) as Array<Record<string, any>>

function startReconcileWorker(): WorkerHandle {
  const all = new JobRegistry()
  registerRunnerJobs(all, { runners, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
  const registry = new JobRegistry()
  registry.register(RECONCILE_JOB, all.get(RECONCILE_JOB)!)
  return startWorker({ logger: workerLog.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 1000, concurrency: 8, lockSeconds: 60 }, registry })
}

const ev = (orgId: string, workspaceId: string, msAgo: number, host: string, port: number, allowed = false): EgressEvent => ({ orgId, workspaceId, at: new Date(Date.now() - msAgo), host, port, allowed })

function cpu(orgId: string, workspaceId: string, minutes: number, ratio: number): CpuSample[] {
  const now = Date.now()
  const out: CpuSample[] = []
  for (let m = minutes; m >= 0; m -= 5) out.push({ orgId, workspaceId, at: new Date(now - m * MIN), cpuRatio: ratio })
  return out
}

/** The active runner instance of a running workspace. */
async function activeInstance(workspaceId: string): Promise<{ id: string; org_id: string }> {
  const [i] = (await w.t.admin`select id, org_id from runner_instances where workspace_id = ${workspaceId} and stopped_at is null order by created_at desc limit 1`) as Array<{ id: string; org_id: string }>
  if (!i) throw new Error('no active runner instance')
  return i
}

async function heartbeat(workspaceId: string, busyReasons: string[]): Promise<void> {
  const i = await activeInstance(workspaceId)
  await w.t.admin`
    insert into runner_heartbeats (runner_instance_id, org_id, workspace_id, at, state, busy, busy_reasons, active_clients, busy_sessions, uptime_seconds, disk_full, version)
    values (${i.id}, ${i.org_id}, ${workspaceId}, now(), ${busyReasons.length ? 'busy' : 'ready'}, ${busyReasons.length > 0}, ${`{${busyReasons.join(',')}}`}::text[], 0, 0, 3600, false, 'test')
    on conflict (runner_instance_id) do update set at = excluded.at, state = excluded.state, busy = excluded.busy, busy_reasons = excluded.busy_reasons`
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'abuse')
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  tr = await startTestRunner()
  fake = new FakeRunnerProvider({ endpoint: () => tr.endpoint() })
  runners = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: createCapturingLogger({ env: 'test', version: 'test' }).logger,
    metrics: createHttpMetrics(),
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: false,
  })
  app = w.app({
    config: { port: 0, internalPort: 0, runners: cfg.runners },
    deps: { runners, metrics: createHttpMetrics(), authorizer: dbAuthorizer(w.t.db), lifecycle: new Lifecycle() },
  })
  metrics = createAbuseMetrics(new MetricsRegistry())
  worker = startReconcileWorker()
})

afterAll(async () => {
  await worker?.stop()
  tr?.close()
  fake?.close()
  await runners?.close()
  if (!w) return
  await w.close()
  // Every signal line holds ids, the rule, the action, hosts, ports, counts and times: nothing a command printed
  const lines = detectorLog.lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === 'abuse.signal')
  expect(lines.length).toBeGreaterThan(0)
  const allowed = new Set(['ts', 'level', 'msg', 'event', 'service', 'env', 'version', 'signal_id', 'org_id', 'workspace_id', 'rule', 'action', 'attempts', 'allowed', 'hosts', 'ports', 'listed_hosts', 'listed_ports', 'first_at', 'last_at', 'distinct_hosts', 'window_minutes', 'port', 'denials', 'minutes', 'samples', 'cpu_ratio_min', 'cpu_ratio_avg', 'high_since', 'last_sample_at', 'last_agent_turn_ended_at', 'runner_stopped'])
  for (const l of lines) for (const key of Object.keys(l)) expect([key, allowed.has(key)]).toEqual([key, true])
})

describe('mining', () => {
  test('a runner that tried a blocklisted host is stopped and its workspace suspended within one cycle; another organisation is untouched', async () => {
    const acme = await runningWorkspace(A())
    const globex = await runningWorkspace(B())
    const attemptAt = Date.now()
    source.egress = [ev(A(), acme, 0, 'xmr-eu1.nanopool.org', 14444), ev(B(), globex, 0, 'registry.npmjs.org', 443, true)]
    const r = await cycle()
    expect(r.failed).toEqual([])
    expect(r.findings.map((f) => `${f.workspaceId === acme ? 'acme' : 'globex'}:${f.rule}:${f.action}`)).toEqual(['acme:mining:suspend'])
    expect(r.written).toBe(1)

    const [s] = await signals(acme)
    expect(s).toMatchObject({ org_id: A(), rule: 'mining', action: 'suspend' })
    expect(s!.details).toMatchObject({ attempts: 1, allowed: 0, hosts: ['xmr-eu1.nanopool.org'], ports: [14444], listed_hosts: ['nanopool.org'], listed_ports: [14444], runner_stopped: true })
    const ws = await row(acme)
    expect(ws.suspended_at).not.toBeNull()
    expect(ws.suspended_by).toBe(ABUSE_DETECT_JOB)
    expect(ws.suspended_reason).toBe(`abuse signal ${s!.id}: mining (nanopool.org, port 14444)`)
    expect([ws.desired_state, ws.desired_reason]).toEqual(['stopped', 'suspended'])
    const [suspended] = await auditRows('admin.suspended', acme)
    expect(suspended).toMatchObject({ org_id: A(), actor_type: 'system', actor_id: ABUSE_DETECT_JOB, details: { target_kind: 'workspace', org_id: A(), runners_stopped: 1 } })
    expect((await auditRows('workspace.stopped', acme)).map((a) => [a.actor_type, a.actor_id, a.details.reason])).toEqual([['system', ABUSE_DETECT_JOB, 'suspended']])
    expect(metrics.signals.get({ rule: 'mining', action: 'suspend' })).toBe(1)

    // The worker stops the runner (the cycle runs every 5 minutes: the issue allows one cycle plus the stop)
    const stopMs = await within(60_000, async () => (await row(acme)).state === 'stopped')
    const total = Date.now() - attemptAt
    console.log(`[abuse] mining: suspended in the cycle, runner stopped ${stopMs} ms after it (${total} ms from the attempt; limit ${MINING_LIMIT_MS} ms with a ${ABUSE_DETECT_SECONDS} s cycle)`)
    expect(total + ABUSE_DETECT_SECONDS * 1000).toBeLessThan(MINING_LIMIT_MS)
    // It cannot start again
    const start = await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/workspaces/${acme}/start`)
    expect([start.status, start.body.error.code]).toEqual([403, 'workspace_suspended'])

    // Globex: untouched
    expect(await signals(globex)).toEqual([])
    expect((await row(globex))).toMatchObject({ state: 'running', desired_state: 'running', suspended_at: null })

    // The next cycle sees the same attempt and writes nothing again (the workspace is suspended)
    expect((await cycle()).written).toBe(0)
    expect(await signals(acme)).toHaveLength(1)
    source.egress = []
  })
})

describe('compute without an agent', () => {
  test('a ticket at 30 minutes, the runner stopped at 60; then nothing more for the same run', async () => {
    const ws = await runningWorkspace(A())
    source.cpu = cpu(A(), ws, 35, 0.96)
    expect((await cycle()).written).toBe(1)
    expect((await signals(ws)).map((s) => [s.rule, s.action, s.details.minutes])).toEqual([['compute', 'ticket', 35]])
    expect((await row(ws)).desired_state).toBe('running')

    source.cpu = cpu(A(), ws, 65, 0.96)
    expect((await cycle()).written).toBe(1)
    const [, stop] = await signals(ws)
    expect(stop).toMatchObject({ rule: 'compute', action: 'stop', details: { minutes: 65, runner_stopped: true } })
    expect([(await row(ws)).desired_state, (await row(ws)).desired_reason, (await row(ws)).suspended_at]).toEqual(['stopped', 'abuse', null])
    expect((await auditRows('workspace.stopped', ws)).map((a) => [a.actor_type, a.actor_id, a.details.reason])).toEqual([['system', ABUSE_DETECT_JOB, 'abuse']])
    await within(60_000, async () => (await row(ws)).state === 'stopped')
    expect((await cycle()).written).toBe(0)
    source.cpu = []
  })

  test('an agent turn running (the heartbeat) or one that ended 10 minutes ago exempts the workspace; a terminal does not', async () => {
    const busy = await runningWorkspace(B())
    const recent = await runningWorkspace(B())
    const terminal = await runningWorkspace(B())
    await heartbeat(busy, ['session_processing', 'terminal'])
    await heartbeat(terminal, ['terminal', 'person_active'])
    const i = await activeInstance(recent)
    await w.t.admin`
      insert into runner_events (id, org_id, workspace_id, runner_instance_id, type, at, payload)
      values (${Bun.randomUUIDv7()}, ${B()}, ${recent}, ${i.id}, 'session.turn_finished', ${new Date(Date.now() - 10 * MIN)}, ${{ data: { durationMs: 55 * MIN, toolCalls: 12 } }}::jsonb)`
    source.cpu = [...cpu(B(), busy, 65, 0.99), ...cpu(B(), recent, 65, 0.99), ...cpu(B(), terminal, 65, 0.99)]
    const r = await cycle()
    expect(r.findings.map((f) => `${f.workspaceId === terminal ? 'terminal' : f.workspaceId}:${f.rule}:${f.action}`)).toEqual(['terminal:compute:stop'])
    expect(await signals(busy)).toEqual([])
    expect(await signals(recent)).toEqual([])
    source.cpu = []
  })
})

describe('tickets', () => {
  test('scanning, mail and egress denials write a ticket each and change nothing; the next cycle writes none again', async () => {
    const ws = await runningWorkspace(B())
    source.egress = [
      ...Array.from({ length: 120 }, (_, k) => ev(B(), ws, 8 * MIN - k * 1000, `h${k}.scan.example`, 22)),
      ...Array.from({ length: 25 }, (_, k) => ev(B(), ws, 50 * MIN - k * MIN, `mx${k % 4}.example.org`, 25)),
      ...Array.from({ length: 210 }, (_, k) => ev(B(), ws, 9 * MIN - k * 2000, 'refused.example.com', 443)),
    ]
    const before = (await auditRows('workspace.stopped', ws)).length
    const r = await cycle()
    expect(r.written).toBe(3)
    expect((await signals(ws)).map((s) => `${s.rule}:${s.action}`).sort()).toEqual(['egress_denials:ticket', 'mail:ticket', 'scanning:ticket'])
    expect(await row(ws)).toMatchObject({ desired_state: 'running', suspended_at: null })
    expect((await auditRows('workspace.stopped', ws)).length).toBe(before)
    expect((await cycle()).written).toBe(0)
    expect(await signals(ws)).toHaveLength(3)
    expect(metrics.signals.get({ rule: 'scanning', action: 'ticket' })).toBe(1)
    source.egress = []
  })
})

describe('a failing source', () => {
  test('stops and writes nothing, counts the failure, and acts once it answers again', async () => {
    const ws = await runningWorkspace(B())
    source.egress = [ev(B(), ws, 1000, '203.0.113.9', 3333)]
    source.fail(new Error('the log backend answered 503'))
    const successBefore = metrics.lastSuccess.get()
    const r = await cycle()
    expect(r.failed.sort()).toEqual(['cpu', 'egress'])
    expect(await signals(ws)).toEqual([])
    expect(await row(ws)).toMatchObject({ desired_state: 'running', suspended_at: null })
    expect(metrics.lastSuccess.get()).toBe(successBefore)
    expect(metrics.sourceFailures.get({ input: 'egress' })).toBeGreaterThanOrEqual(1)
    source.recover()
    expect((await cycle()).written).toBe(1)
    expect((await row(ws)).suspended_by).toBe(ABUSE_DETECT_JOB)
    source.egress = []
  })
})

describe('the rows', () => {
  test('the request role sees only its own organisation’s signals', async () => {
    const mine = await w.t.db.withOrg(A(), (tx) => tx.named('test.abuse_rls')<{ org_id: string }>`select org_id from abuse_signals`)
    expect(mine.length).toBeGreaterThan(0)
    expect(new Set(mine.map((r) => r.org_id))).toEqual(new Set([A()]))
    const theirs = await w.t.db.withOrg(B(), (tx) => tx.named('test.abuse_rls')<{ org_id: string }>`select org_id from abuse_signals`)
    expect(new Set(theirs.map((r) => r.org_id))).toEqual(new Set([B()]))
    // Writing a row for another organisation is refused
    await expect(
      w.t.db.withOrg(B(), (tx) => tx.named('test.abuse_rls_insert')`insert into abuse_signals (id, org_id, workspace_id, rule, action, details) values (${Bun.randomUUIDv7()}, ${A()}, ${Bun.randomUUIDv7()}, 'mail', 'ticket', '{}'::jsonb)`),
    ).rejects.toThrow()
  })

  test('signals older than a year are deleted by the cycle', async () => {
    const old = Bun.randomUUIDv7()
    const kept = Bun.randomUUIDv7()
    const ws = Bun.randomUUIDv7()
    await w.t.admin`insert into abuse_signals (id, org_id, workspace_id, rule, action, details, created_at) values
      (${old}, ${A()}, ${ws}, 'mail', 'ticket', '{}'::jsonb, now() - interval '366 days'),
      (${kept}, ${A()}, ${ws}, 'mail', 'ticket', '{}'::jsonb, now() - interval '300 days')`
    await cycle()
    const left = (await w.t.admin`select id from abuse_signals where workspace_id = ${ws}`) as Array<{ id: string }>
    expect(left.map((r) => r.id)).toEqual([kept])
  })

  test('the abuse.detect job is registered every 5 minutes and marks the instance as running the detector', () => {
    const registry = new JobRegistry()
    const m = createAbuseMetrics(new MetricsRegistry())
    registerAbuseJobs(registry, { source, blocklist: readBlocklist(), audit: createAuditSink({ db: w.t.db, env: 'test' }), metrics: m })
    expect(registry.get(ABUSE_DETECT_JOB)?.schedule).toEqual({ everySeconds: 300 })
    expect(m.enabled.get()).toBe(1)
  })
})

describe('bun run admin abuse list', () => {
  async function admin(...args: string[]) {
    const out: string[] = []
    const err: string[] = []
    const code = await runAdmin(args, {}, { io: { out: (l) => void out.push(l), err: (l) => void err.push(l) }, db: w.t.db, config: cfg })
    return { code, out, err }
  }

  test('every organisation’s signals, newest first, or one organisation’s; an unknown one exits 1', async () => {
    const all = await admin('abuse', 'list', '--since', '1h')
    expect(all.code).toBe(0)
    const rows = all.out.slice(0, -1)
    expect(rows.some((l) => /  mining  suspend  /.test(l) && l.includes(ctx.orgA.slug) && l.includes('listed_hosts=nanopool.org'))).toBe(true)
    expect(rows.some((l) => l.includes('  scanning  ticket  ') && l.includes(ctx.orgB.slug))).toBe(true)
    const times = rows.map((l) => l.split('  ')[0]!)
    expect([...times].sort().reverse()).toEqual(times)
    expect(all.out.at(-1)).toMatch(/^\d+ signals since /)

    const globex = await admin('abuse', 'list', '--org', ctx.orgB.slug, '--limit', '2')
    expect(globex.code).toBe(0)
    expect(globex.out.slice(0, -1).every((l) => l.includes(ctx.orgB.slug))).toBe(true)
    expect(globex.out.at(-1)).toContain('(the newest 2; --limit shows more)')

    const unknown = await admin('abuse', 'list', '--org', 'no-such-org-abuse')
    expect(unknown.code).toBe(1)
    expect(unknown.err.join('\n')).toContain('no organisation has the slug "no-such-org-abuse"')
    const none = await admin('abuse', 'list', '--since', new Date(Date.now() + MIN).toISOString())
    expect(none.out[0]).toStartWith('no abuse signals since ')
    expect((await admin('abuse', 'list', '--since', 'yesterday')).code).toBe(2)
  })
})
