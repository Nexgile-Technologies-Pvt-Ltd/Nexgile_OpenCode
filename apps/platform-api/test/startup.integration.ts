/**
 * Startup against a real database: the migration check (missing newest migration refuses; a newer unknown one is
 * accepted), the real entry serving /healthz, /readyz and /metrics, audit rows, and no password in the log.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readMigrationFiles, scheduleKey } from '@nexgile/db'
import { RATE_LIMIT_CLEANUP_EVERY_SECONDS, RETENTION_SWEEP_EVERY_SECONDS } from '../src/jobs/platform-jobs.ts'
import type { PlatformProcess } from './helpers/process.ts'
import { REPO_ROOT, baseEnv, spawnPlatform } from './helpers/process.ts'
import { expectNoPassword, getJson, platformTestDb, spawnOnDb, within, type PlatformTestDb } from './helpers/platform-db.ts'

const cleanups: Array<() => Promise<void> | void> = []
afterAll(async () => {
  for (const c of cleanups.reverse()) await c()
})
const track = (p: PlatformProcess) => (cleanups.push(() => p.kill('SIGKILL')), p)
const newest = readMigrationFiles().at(-1)!

async function db(options: Parameters<typeof platformTestDb>[0] = {}): Promise<PlatformTestDb> {
  const t = await platformTestDb(options)
  cleanups.push(() => t.drop())
  return t
}

describe('the startup migration check', () => {
  test('a database missing the newest migration: refuses to start with "run bun run db:migrate" and opens no port', async () => {
    const t = await db()
    await t.admin`delete from schema_migrations where id = ${newest.id}`
    const p = track(spawnOnDb(t.url))
    expect(await p.exited).toBe(1)
    const fatal = p.entries().find((e) => e.level === 'fatal')
    expect(fatal?.event).toBe('migrations_missing')
    expect(String(fatal?.msg)).toContain('run bun run db:migrate')
    expect(fatal?.pending).toEqual([newest.file])
    expect(p.entries().some((e) => e.event === 'listening')).toBe(false)
    expectNoPassword(p, t.url)
  }, 20_000)

  test('an empty database (never migrated) is refused the same way', async () => {
    const t = await db({ migrate: false })
    const p = track(spawnOnDb(t.url))
    expect(await p.exited).toBe(1)
    expect(p.entries().find((e) => e.level === 'fatal')?.event).toBe('migrations_missing')
  }, 20_000)

  test('a database with one extra migration unknown to the code starts and /readyz answers 200', async () => {
    const t = await db()
    await t.admin`insert into schema_migrations (id, name, sha256, duration_ms) values (${newest.id + 1}, 'from_a_newer_release', 'x', 1)`
    const p = track(spawnOnDb(t.url, { PLATFORM_ROLE: 'api' }))
    const { publicPort } = await p.waitForListening()
    expect(await getJson(`http://127.0.0.1:${publicPort}/readyz`)).toEqual({ status: 200, body: { status: 'ready', checks: { database: 'ok', object_storage: 'ok' } } })
    expect(p.entries().find((e) => e.event === 'migrations_newer')?.migration_ids).toEqual([newest.id + 1])
    p.kill('SIGTERM')
    expect(await p.exited).toBe(0)
  }, 20_000)
})

describe('the real entry with a database', () => {
  test('`bun run --cwd apps/platform-api start` serves /healthz, /readyz and /metrics, counts system access, and exits 0 on SIGTERM', async () => {
    const t = await db()
    const startedAt = Date.now()
    const p = track(
      spawnPlatform(['bun', 'run', '--cwd', 'apps/platform-api', 'start'], {
        cwd: REPO_ROOT,
        env: baseEnv({ NEXGILE_ENV: 'development', NEXGILE_TEST_FAKE_DB: '', DATABASE_URL: t.url, DATABASE_POOL_MAX: '4', PLATFORM_JOBS_POLL_MS: '100' }),
      }),
    )
    const { publicPort, internalPort } = await p.waitForListening()
    expect(await getJson(`http://127.0.0.1:${publicPort}/healthz`)).toEqual({ status: 200, body: { status: 'ok', version: 'dev' } })
    expect(await getJson(`http://127.0.0.1:${publicPort}/readyz`)).toEqual({ status: 200, body: { status: 'ready', checks: { database: 'ok', object_storage: 'ok' } } })
    let metrics = ''
    // Wait for a claim, not only for system access of the task jobs.claim: enqueueing a scheduled platform job is
    // such access too, so that counter moves after the first of the worker's ~47 schedules is enqueued. The worker
    // claims only once its poll has enqueued them all.
    const seen = await within(10_000, async () => {
      metrics = await (await fetch(`http://127.0.0.1:${internalPort}/metrics`)).text()
      return /db_system_access_total\{task="jobs\.claim"\} [1-9]/.test(metrics) && /^jobs_claimed_total\{[^}]*\} [1-9]/m.test(metrics)
    })
    expect(seen).not.toBeNull()
    for (const name of ['db_query_duration_seconds_bucket', 'db_pool_in_use', 'db_pool_waiting', 'jobs_claimed_total', 'jobs_queue_depth']) expect(metrics).toContain(name)
    // which migrations are missing, and whether the server has the vector extension
    expect(metrics).toContain('db_system_access_total{task="migrations"} 2')
    // the worker's schedules were enqueued once per period each (a run that crosses the end of rate_limit.cleanup's
    // 5 minutes may also hold the next period's)
    const periods = (kind: string, everySeconds: number) => [...new Set([startedAt, Date.now()].map((ms) => scheduleKey(kind, everySeconds, ms)))]
    const scheduled = await t.admin`select kind, dedupe_key from jobs where kind in ('retention.sweep', 'rate_limit.cleanup') order by kind, dedupe_key`
    const keys = (kind: string) => scheduled.filter((r: { kind: string }) => r.kind === kind).map((r: { dedupe_key: string }) => r.dedupe_key)
    for (const [kind, every] of [['rate_limit.cleanup', RATE_LIMIT_CLEANUP_EVERY_SECONDS], ['retention.sweep', RETENTION_SWEEP_EVERY_SECONDS]] as const) {
      expect(keys(kind).length).toBeGreaterThanOrEqual(1)
      expect(periods(kind, every)).toEqual(expect.arrayContaining(keys(kind)))
    }
    p.kill('SIGTERM')
    expect(await p.exited).toBe(0)
    const events = p.entries().map((e) => e.event)
    expect(events.indexOf('worker_stopped')).toBeLessThan(events.indexOf('shutdown_done'))
    expectNoPassword(p, t.url)
  }, 30_000)

  test('an audited route writes one audit_events row through the AuditSink', async () => {
    const t = await db()
    const p = track(spawnOnDb(t.url, { PLATFORM_ROLE: 'api' }))
    const { publicPort } = await p.waitForListening()
    const res = await getJson(`http://127.0.0.1:${publicPort}/api/v1/test/audited`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: 'hello' }) })
    expect(res.status).toBe(200)
    const rows = await t.admin`select org_id, actor_type, action, outcome, ip::text as ip, user_agent, details from audit_events where action = 'org.updated'`
    expect(rows.length).toBe(1)
    expect(rows[0]).toMatchObject({ org_id: null, actor_type: 'anonymous', action: 'org.updated', outcome: 'success' })
    expect(rows[0].details).toEqual({ fields: ['name'] })
    expect(String(rows[0].user_agent)).not.toBe('null')
    expect(String(rows[0].ip)).toMatch(/127\.0\.0\.1/)
    expect(p.entries().some((e) => e.event === 'audit' && e.action === 'org.updated')).toBe(true)
    p.kill('SIGTERM')
    expect(await p.exited).toBe(0)
  }, 20_000)
})
