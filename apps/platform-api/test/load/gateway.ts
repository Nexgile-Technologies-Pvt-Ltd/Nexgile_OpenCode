/**
 * The runner gateway benchmark of PLT-08 ("Non-functional"): one platform-api instance with the gateway (its real
 * public listener, PostgreSQL, the 30 s touch and 60 s re-check timers on), the test runner (test/helpers/
 * runner-process.ts, a `WsRpcServer`) in a process of its own, and the browsers in this process, so the numbers
 * include the browsers' own cost. It measures three things and prints them with the machine they ran on:
 * 1. added latency: `--requests` (default 1,000) `sessions:get` calls through the gateway and as many straight to the
 *    runner, one at a time and interleaved, 150 per second each; the added p95 is the gateway's p95 minus the direct
 *    p95, which must be at most 5 ms;
 * 2. idle connections: `--idle` (default 1,000) connections through the gateway, handshaken and then quiet; this
 *    process's RSS with them open must stay under 300 MiB;
 * 3. fan-out: `--fanout` (default 200) connections while the runner pushes 100 events per second to each for
 *    `--seconds` (default 10); the p95 of each event's time from the runner's send to the browser's receive (so the
 *    gateway's relay time and more) must stay under 10 ms, and every event must arrive.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/test/load/gateway.ts
 *
 * The gateway's per-connection message limit is raised to 1,000 per second (the default 50 would close the latency
 * connection with 4105; the per-person 200 per second stays) and its connection limits to 5,000, so the benchmark
 * measures the relay and not the limits. The upgrade rate limits stay on: the fake clock moves two minutes every 25
 * upgrades. It creates a database of its own (dropped at the end) and exits 1 when a target is missed.
 */
import { cpus, release, totalmem } from 'node:os'
import { createAuditSink } from '../../src/audit/sink.ts'
import { dbAuthorizer } from '../../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../../src/config.ts'
import { Lifecycle } from '../../src/lifecycle.ts'
import { createGateway } from '../../src/modules/gateway/index.ts'
import { countWorkspaceConnections } from '../../src/modules/gateway/registry.ts'
import { createRunnerServices } from '../../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { createHttpMetrics } from '../../src/observability/metrics.ts'
import { startServers, WebSocketRouteRegistry } from '../../src/server.ts'
import { PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import { isRefused, RawWs } from '../../scripts/lib/raw-ws.ts'
import { startRunnerProcess } from '../helpers/runner-process.ts'
import { BASE, createOrg, orgsWorld, uniqueEmail, type Person } from '../helpers/two-orgs.ts'

const ADDED_P95_LIMIT_MS = 5
const IDLE_RSS_LIMIT_MIB = 300
const FANOUT_P95_LIMIT_MS = 10
const MiB = 1024 * 1024

function option(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`)
  const raw = i >= 0 ? process.argv[i + 1] : undefined
  const n = raw === undefined ? fallback : Number(raw)
  if (!Number.isInteger(n) || n < 1) {
    console.error(`--${name} must be a whole number of at least 1\nusage: bun apps/platform-api/test/load/gateway.ts [--requests 1000] [--idle 1000] [--fanout 200] [--seconds 10]`)
    process.exit(2)
  }
  return n
}
const requests = option('requests', 1000)
const idleWanted = option('idle', 1000)
const fanout = option('fanout', 200)
const seconds = option('seconds', 10)
if (!process.env.TEST_DATABASE_URL) {
  console.error('TEST_DATABASE_URL must name a reachable PostgreSQL 16 server (an admin URL; docs/cloud/database.md)')
  process.exit(2)
}

const percentile = (sorted: number[], p: number) => (sorted.length === 0 ? Number.NaN : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!)
const ms = (v: number) => `${v.toFixed(2)} ms`
const rssMiB = () => process.memoryUsage().rss / MiB
const wallMs = () => performance.timeOrigin + performance.now()

const cpu = cpus()
console.log(`[load] machine: ${cpu.length} x ${cpu[0]?.model ?? 'unknown CPU'}, ${(totalmem() / 1024 ** 3).toFixed(1)} GiB, ${process.platform} ${release()}, Bun ${Bun.version}`)

const w = await orgsWorld()
const runner = await startRunnerProcess()
const base = testConfig()
const cfg: PlatformConfig = {
  ...base,
  runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 },
  gateway: { ...base.gateway, messagesPerSecond: 1000, maxConnectionsPerUser: 5000, maxConnectionsPerWorkspace: 5000, maxConnectionsPerOrg: 5000 },
}
const fake = new FakeRunnerProvider({ endpoint: () => runner.endpoint })
const runners = createRunnerServices({
  config: cfg,
  db: w.t.db,
  logger: createCapturingLogger({ env: 'test', version: 'load' }).logger,
  metrics: createHttpMetrics(),
  auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
  keys: w.deps.keys,
  now: () => w.clock.now,
  provider: fake,
  inProcess: false,
  activity: { openConnections: (wsId, orgId) => countWorkspaceConnections(w.t.db, orgId, wsId, new Date(w.clock.now)), runnerBusy: async () => false },
})
const app = w.app({
  config: { port: 0, internalPort: 0, runners: cfg.runners, gateway: cfg.gateway },
  deps: { runners, metrics: createHttpMetrics(), authorizer: dbAuthorizer(w.t.db), lifecycle: new Lifecycle() },
})
const gateway = createGateway(app.deps, { instanceId: 'load' })
const webSockets = new WebSocketRouteRegistry()
webSockets.register(gateway.route)
await gateway.start()
const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
const gatewayUrl = `ws://127.0.0.1:${servers.public.port}`
const origin = new URL(BASE).origin

let failed = false
try {
  // ---- set up: an organisation, its owner, one running workspace whose runner is the runner process ----
  const owner: Person = await w.signIn(uniqueEmail('gw-load-owner'))
  const org = await createOrg(w, owner, 'Gateway load', `gw-load-${Date.now().toString(36)}`)
  const now = new Date(w.clock.now)
  const inst = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${org.id}, 'github', '27000001', 'gw-load', 'organization', 'selected', ${now}, ${now})`
  const repo = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repo}, ${org.id}, ${inst}, 'github', '27000002', 'gw-load/repo', 'main', true, 'http://127.0.0.1:4110/gw-load/repo', 'http://127.0.0.1:4110/gw-load/repo.git', ${now})`
  const created = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/workspaces`, { name: 'gw-load', repositoryIds: [repo] })
  if (created.status !== 201) throw new Error(`create answered ${created.status}`)
  const wsId = created.body.workspace.id as string
  for (let i = 0; i < 20; i++) {
    const r = await runners.reconciler!.reconcileOne(org.id, wsId)
    if (r === 'settled') break
    w.clock.now += 1000
  }

  let upgrades = 0
  const open = async (): Promise<RawWs> => {
    // 30 upgrades a minute per person and 60 per address, in a sliding window (the previous minute counts too): the
    // fake clock moves two minutes every 25
    if (++upgrades % 25 === 0) w.clock.now += 121_000
    const r = await RawWs.open(`${gatewayUrl}/api/v1/orgs/${org.id}/workspaces/${wsId}/rpc`, { headers: { Origin: origin, Cookie: owner.cookie } })
    if (isRefused(r)) throw new Error(`upgrade refused: ${r.status} ${r.body.slice(0, 200)}`)
    r.sendJson({ id: `h-${upgrades}`, type: 'handshake', protocolVersion: PROTOCOL_VERSION, clientCapabilities: [] })
    const ack = await r.next(15_000)
    if (ack.type !== 'handshake_ack') throw new Error(`expected handshake_ack, got ${String(ack.type)}`)
    return r
  }
  const openMany = async (count: number): Promise<RawWs[]> => {
    const out: RawWs[] = []
    while (out.length < count) {
      const batch = Math.min(25, count - out.length)
      // one batch per clock step (open() moves the clock on the 25th)
      out.push(...(await Promise.all(Array.from({ length: batch }, () => open()))))
    }
    return out
  }
  const closeAll = async (list: RawWs[]) => {
    for (const ws of list) ws.close(1000)
    await Promise.all(list.map((ws) => ws.waitClose(10_000)))
    for (let i = 0; i < 200 && gateway.size > 0; i++) await Bun.sleep(25)
    await gateway.idle()
  }

  // ---- 1. added latency ----
  const direct = await RawWs.open(runner.endpoint.rpcUrl)
  if (isRefused(direct)) throw new Error(`the runner refused a direct connection: ${direct.status}`)
  direct.sendJson({ id: 'direct-h', type: 'handshake', protocolVersion: PROTOCOL_VERSION, token: 'direct', clientCapabilities: [] })
  if ((await direct.next(5_000)).type !== 'handshake_ack') throw new Error('no handshake_ack from the runner')
  const [via] = await openMany(1)
  const call = async (ws: RawWs, id: string): Promise<number> => {
    const t0 = performance.now()
    ws.sendJson({ id, type: 'request', channel: 'sessions:get', args: ['load'] })
    const answer = await ws.until((m) => m.id === id, 5_000)
    if (answer.type !== 'response' || answer.error) throw new Error(`call failed: ${JSON.stringify(answer).slice(0, 200)}`)
    return performance.now() - t0
  }
  for (let i = 0; i < 50; i++) {
    await call(direct, `warm-d-${i}`)
    await call(via!, `warm-g-${i}`)
  }
  const viaTimes: number[] = []
  const directTimes: number[] = []
  const paceStart = performance.now()
  for (let i = 0; i < requests; i++) {
    const wait = paceStart + (i * 1000) / 150 - performance.now()
    if (wait > 0) await Bun.sleep(wait)
    if (i % 2 === 0) {
      viaTimes.push(await call(via!, `g-${i}`))
      directTimes.push(await call(direct, `d-${i}`))
    } else {
      directTimes.push(await call(direct, `d-${i}`))
      viaTimes.push(await call(via!, `g-${i}`))
    }
  }
  viaTimes.sort((a, b) => a - b)
  directTimes.sort((a, b) => a - b)
  const added95 = percentile(viaTimes, 95) - percentile(directTimes, 95)
  console.log(
    `[load] latency over ${requests} calls: through the gateway p50 ${ms(percentile(viaTimes, 50))} p95 ${ms(percentile(viaTimes, 95))}; direct p50 ${ms(percentile(directTimes, 50))} p95 ${ms(percentile(directTimes, 95))}; added p50 ${ms(percentile(viaTimes, 50) - percentile(directTimes, 50))} p95 ${ms(added95)} (limit ${ADDED_P95_LIMIT_MS} ms)`,
  )
  if (!(added95 <= ADDED_P95_LIMIT_MS)) failed = true
  direct.close(1000)
  await closeAll([via!])

  // ---- 2. idle connections ----
  Bun.gc(true)
  const rssBefore = rssMiB()
  const idleStarted = performance.now()
  const idle = await openMany(idleWanted)
  const openedIn = performance.now() - idleStarted
  await Bun.sleep(2_000)
  Bun.gc(true)
  await Bun.sleep(500)
  const rssIdle = rssMiB()
  // open rows (the fake clock moved on while they opened, so the 90 s freshness of the idle stop does not apply here)
  const [{ n: rows }] = (await w.t.admin`select count(*)::int as n from gateway_connections where workspace_id = ${wsId} and closed_at is null`) as [{ n: number }]
  const stillOpen = idle.filter((ws) => !ws.closed).length
  console.log(
    `[load] idle: ${stillOpen} connections open (${rows} rows) in ${(openedIn / 1000).toFixed(1)} s; RSS ${rssIdle.toFixed(1)} MiB (limit ${IDLE_RSS_LIMIT_MIB} MiB), ${(rssIdle - rssBefore).toFixed(1)} MiB more than before them (${(((rssIdle - rssBefore) * 1024) / Math.max(1, stillOpen)).toFixed(1)} KiB each, browsers included)`,
  )
  if (stillOpen !== idleWanted || !(rssIdle < IDLE_RSS_LIMIT_MIB)) failed = true
  await closeAll(idle)

  // ---- 3. fan-out ----
  const streams = await openMany(fanout)
  const latencies: number[] = []
  let received = 0
  for (const ws of streams) {
    ws.onMessage = (text) => {
      const m = /"at":([\d.]+)/.exec(text)
      if (!m) return
      received++
      latencies.push(wallMs() - Number(m[1]))
    }
  }
  const rssFanBefore = rssMiB()
  runner.send(`rate 100 ${seconds}`)
  await runner.done()
  const expected = fanout * 100 * seconds
  for (let i = 0; i < 100 && received < expected; i++) await Bun.sleep(50)
  latencies.sort((a, b) => a - b)
  const fan95 = percentile(latencies, 95)
  const closedStreams = streams.filter((ws) => ws.closed).length
  console.log(
    `[load] fan-out: ${fanout} connections x 100 events/s for ${seconds} s: ${received} of ${expected} events arrived; runner send to browser receive p50 ${ms(percentile(latencies, 50))} p95 ${ms(fan95)} p99 ${ms(percentile(latencies, 99))} (limit ${FANOUT_P95_LIMIT_MS} ms); ${closedStreams} connections closed; RSS ${rssFanBefore.toFixed(1)} -> ${rssMiB().toFixed(1)} MiB`,
  )
  if (received !== expected || closedStreams > 0 || !(fan95 < FANOUT_P95_LIMIT_MS)) failed = true
  await closeAll(streams)
} catch (err) {
  failed = true
  console.error(`[load] failed: ${err instanceof Error ? err.message : String(err)}`)
} finally {
  await gateway.shutdown()
  servers.forceClose()
  await runner.stop()
  fake.close()
  await runners.close()
  await w.close().catch((err: unknown) => console.error(`[load] clean-up: ${err instanceof Error ? err.message : String(err)}`))
}
console.log(failed ? '[load] FAILED: a target was missed (see above)' : '[load] all targets met')
process.exit(failed ? 1 : 0)
