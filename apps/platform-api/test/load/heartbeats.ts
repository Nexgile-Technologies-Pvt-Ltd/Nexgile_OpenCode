/**
 * The heartbeat load test of PLT-15: platform-api (role `api`, real listeners, the PostgreSQL rate-limit store as in
 * staging and production) and PostgreSQL on one machine, `--runners` registered runners each posting a heartbeat
 * every `--interval` seconds (spread evenly, so 1,000 runners every 30 s is about 33 requests per second) for
 * `--minutes`. It prints two p95 values:
 * - heartbeat handling: the time platform-api took for `runner.heartbeat` (its request log's `duration_ms`), which
 *   must stay under 20 ms;
 * - end to end: the time a runner waited for its answer over HTTP, which must stay under 50 ms.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres \
 *     bun apps/platform-api/test/load/heartbeats.ts --runners 1000 --minutes 5
 *
 * Options: `--runners <n>` (default 1000), `--minutes <m>` (default 5, fractions allowed), `--interval <s>` (default
 * 30), `--rate-limit-store postgres|memory` (default postgres), `--watches <n>` watched pull requests per heartbeat
 * (default 2, so the watch comparison runs on every heartbeat). It creates a database of its own from the migration
 * template (dropped at the end), runners with the fake provider (four organisations), and exits 1 when a heartbeat
 * fails or a p95 is over its limit. It never prints a token.
 */
import { SQL } from 'bun'
import { createTestDatabase, testDatabaseReachable } from '@nexgile/db/src/testing.ts'
import { loadConfig, TEST_MASTER_KEY } from '../../src/config.ts'
import { startPlatform } from '../../src/main.ts'
import { insertWorkspace } from '../../src/modules/runners/store.ts'
import type { FakeRunnerProvider } from '../../src/modules/runners/providers/fake.ts'
import { createLogger } from '../../src/observability/logger.ts'

const HANDLING_P95_LIMIT_MS = 20
const END_TO_END_P95_LIMIT_MS = 50
const ORGS = 4

function option(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback
}

const runnersWanted = Number.parseInt(option('runners', '1000'), 10)
const minutes = Number.parseFloat(option('minutes', '5'))
const intervalSeconds = Number.parseFloat(option('interval', '30'))
const rateLimitStore = option('rate-limit-store', 'postgres')
const watches = Number.parseInt(option('watches', '2'), 10)
if (!(runnersWanted >= 1 && runnersWanted <= 20_000) || !(minutes > 0 && minutes <= 120) || !(intervalSeconds >= 1) || !['postgres', 'memory'].includes(rateLimitStore) || !(watches >= 0 && watches <= 500)) {
  console.error('usage: bun apps/platform-api/test/load/heartbeats.ts [--runners 1..20000] [--minutes 0..120] [--interval >=1] [--rate-limit-store postgres|memory] [--watches 0..500]')
  process.exit(2)
}
if (!(await testDatabaseReachable())) {
  console.error('TEST_DATABASE_URL must name a reachable PostgreSQL 16 server (an admin URL; docs/cloud/database.md)')
  process.exit(2)
}

const percentile = (sorted: number[], p: number) => (sorted.length === 0 ? Number.NaN : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!)
const fmt = (ms: number) => `${ms.toFixed(1)} ms`

const t = await createTestDatabase({ report: false })
const admin = new SQL(t.url, { max: 2 })
// Server-side times of runner.heartbeat, from platform-api's own request log; other lines are dropped (warnings kept).
const handling: number[] = []
const warnings: string[] = []
const logger = createLogger({
  env: 'test',
  version: 'load',
  level: 'info',
  format: 'json',
  write: (line) => {
    if (line.includes('"route":"runner.heartbeat"')) {
      const entry = JSON.parse(line) as { duration_ms?: number }
      if (typeof entry.duration_ms === 'number') handling.push(entry.duration_ms)
    } else if (line.includes('"level":"warn"') || line.includes('"level":"error"')) {
      if (warnings.length < 20) warnings.push(line.slice(0, 400))
    }
  },
})

const config = loadConfig({
  NEXGILE_ENV: 'test',
  NEXGILE_VERSION: 'load',
  DATABASE_URL: t.url,
  DATABASE_POOL_MAX: '20',
  PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
  PLATFORM_ROLE: 'api',
  PLATFORM_PORT: '0',
  PLATFORM_INTERNAL_PORT: '0',
  PLATFORM_RATE_LIMIT_STORE: rateLimitStore,
  RUNNER_PROVIDER: 'fake',
  PLATFORM_DEFAULT_MAX_WORKSPACES: String(Math.ceil(runnersWanted / ORGS) + 1),
  PLATFORM_DEFAULT_MAX_RUNNING: String(Math.ceil(runnersWanted / ORGS) + 1),
})
const started = await startPlatform(config, logger)
let failed = false
try {
  const internal = `http://127.0.0.1:${started.servers.internal!.port}`
  const runners = started.deps.runners
  const fake = runners.provider as FakeRunnerProvider

  // ---- set up: organisations, workspaces, a pass of the reconciler, one register per runner ----
  const setupStarted = performance.now()
  const owner = Bun.randomUUIDv7()
  await admin`insert into users (id, primary_email, email_verified, display_name) values (${owner}, ${`load-owner-${owner.slice(-8)}@acme.test`}, true, 'Load owner')`
  const workspaces: Array<{ orgId: string; id: string }> = []
  for (let o = 0; o < ORGS; o++) {
    const orgId = Bun.randomUUIDv7()
    await admin`insert into organizations (id, slug, name) values (${orgId}, ${`load-${o}-${orgId.slice(-8)}`}, ${`Load ${o}`})`
    await admin`insert into memberships (org_id, user_id, role) values (${orgId}, ${owner}, 'owner')`
    const count = Math.floor(runnersWanted / ORGS) + (o < runnersWanted % ORGS ? 1 : 0)
    const ids = Array.from({ length: count }, () => Bun.randomUUIDv7())
    await t.db.withOrg(orgId, async (tx) => {
      for (const id of ids) {
        await insertWorkspace(tx, {
          id,
          name: `load-${workspaces.length}`,
          ownerUserId: owner,
          kind: 'interactive',
          specProjectId: null,
          resourceClass: 'small',
          idleStopMinutes: 240,
          timeZone: 'UTC',
          provider: 'fake',
          repositoryIds: [],
          ownerAccess: true,
          desiredReason: 'created',
          at: new Date(),
        })
        workspaces.push({ orgId, id })
      }
    })
  }
  for (let i = 0; i < 30; i++) {
    const r = await runners.reconciler!.pass()
    if (r.results.poll === 0 && r.results.busy === 0 && r.results.backoff === 0 && r.results.again === 0) break
    await Bun.sleep(200)
  }
  const sessions: Array<{ token: string; workspaceId: string }> = []
  let next = 0
  await Promise.all(
    Array.from({ length: 20 }, async () => {
      for (;;) {
        const i = next++
        if (i >= workspaces.length) return
        const ws = workspaces[i]!
        const res = await fetch(`${internal}/internal/v1/runner/register`, {
          method: 'POST',
          headers: { authorization: `Bearer ${fake.bootstrapTokenOf(ws.id)}`, 'content-type': 'application/json' },
          body: JSON.stringify({ runnerVersion: 'load', protocolVersion: 1 }),
        })
        const body = (await res.json()) as { sessionToken?: string }
        if (res.status !== 200 || !body.sessionToken) throw new Error(`register answered ${res.status} for workspace ${ws.id}`)
        sessions.push({ token: body.sessionToken, workspaceId: ws.id })
      }
    }),
  )
  const states = (await admin`select state, count(*)::int as n from workspaces group by state order by state`) as Array<{ state: string; n: number }>
  console.log(`[load] set up ${sessions.length} registered runners in ${ORGS} organisations in ${Math.round(performance.now() - setupStarted)} ms (workspaces: ${states.map((s) => `${s.n} ${s.state}`).join(', ')})`)
  handling.length = 0

  // ---- the load: each runner every interval, spread evenly ----
  const durationMs = minutes * 60_000
  const intervalMs = intervalSeconds * 1000
  const endToEnd: number[] = []
  const statuses = new Map<number, number>()
  let errors = 0
  const loadStarted = performance.now()
  const body = (i: number) =>
    JSON.stringify({
      state: 'ready',
      busy: false,
      busyReasons: [],
      idleSince: new Date(Date.now() - 60_000).toISOString(),
      activeClients: i % 10 === 0 ? 1 : 0,
      busySessions: 0,
      lastActivityAt: null,
      uptimeSeconds: Math.round((performance.now() - loadStarted) / 1000) + 60,
      nextWakeAt: null,
      watchedPullRequests: Array.from({ length: watches }, (_, k) => ({ repo: `acme-dev/load-${i % 50}`, number: k + 1 })),
      githubTriggers: [],
      diskFull: false,
      credentialKeyId: null,
      version: 'load',
    })
  const beat = async (i: number) => {
    const s = sessions[i]!
    const t0 = performance.now()
    try {
      const res = await fetch(`${internal}/internal/v1/runner/heartbeat`, { method: 'POST', headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' }, body: body(i) })
      await res.arrayBuffer()
      endToEnd.push(performance.now() - t0)
      statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1)
    } catch {
      errors++
    }
  }
  const pending = new Set<Promise<void>>()
  await Promise.all(
    sessions.map(async (_s, i) => {
      // Runner i beats at offset i * interval / runners, then every interval.
      let at = (i * intervalMs) / sessions.length
      while (at < durationMs) {
        const wait = loadStarted + at - performance.now()
        if (wait > 0) await Bun.sleep(wait)
        const p = beat(i)
        pending.add(p)
        void p.finally(() => pending.delete(p))
        at += intervalMs
      }
    }),
  )
  await Promise.all([...pending])
  const elapsed = (performance.now() - loadStarted) / 1000

  const e2e = [...endToEnd].sort((a, b) => a - b)
  const srv = [...handling].sort((a, b) => a - b)
  const ok = statuses.get(200) ?? 0
  const total = endToEnd.length + errors
  console.log(`[load] ${total} heartbeats from ${sessions.length} runners every ${intervalSeconds} s over ${elapsed.toFixed(0)} s: ${(total / elapsed).toFixed(1)} per second; statuses ${JSON.stringify(Object.fromEntries(statuses))}, network errors ${errors}`)
  console.log(`[load] heartbeat handling (server): p50 ${fmt(percentile(srv, 50))}, p95 ${fmt(percentile(srv, 95))}, p99 ${fmt(percentile(srv, 99))}, max ${fmt(srv.at(-1) ?? Number.NaN)} (${srv.length} requests; limit p95 < ${HANDLING_P95_LIMIT_MS} ms)`)
  console.log(`[load] end to end (runner side): p50 ${fmt(percentile(e2e, 50))}, p95 ${fmt(percentile(e2e, 95))}, p99 ${fmt(percentile(e2e, 99))}, max ${fmt(e2e.at(-1) ?? Number.NaN)} (limit p95 < ${END_TO_END_P95_LIMIT_MS} ms)`)
  if (warnings.length > 0) console.log(`[load] platform-api warnings (first ${warnings.length}):\n${warnings.join('\n')}`)
  const handlingOk = percentile(srv, 95) < HANDLING_P95_LIMIT_MS
  const endToEndOk = percentile(e2e, 95) < END_TO_END_P95_LIMIT_MS
  failed = ok !== total || !handlingOk || !endToEndOk
  console.log(`[load] ${failed ? 'FAIL' : 'PASS'}: every heartbeat 200 ${ok === total ? 'yes' : 'no'}, handling p95 ${handlingOk ? 'ok' : 'over'}, end-to-end p95 ${endToEndOk ? 'ok' : 'over'}`)
} finally {
  await started.shutdown('load-test-done')
  fakeClose(started.deps.runners.provider)
  await admin.close().catch(() => {})
  await t.drop()
}
process.exit(failed ? 1 : 0)

function fakeClose(provider: unknown): void {
  ;(provider as { close?: () => void } | null)?.close?.()
}
