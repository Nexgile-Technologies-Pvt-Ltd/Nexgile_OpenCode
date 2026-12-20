/**
 * The worker role on a real database: a worker killed with SIGKILL leaves its job `running` and another claims and
 * completes it when the lock passes; SIGTERM stops claiming and lets the running job finish; failing jobs are retried
 * and end dead with their log lines and metrics; the retention sweep (fake clock).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createJobQueue, PostgresRateLimitStore, type JobQueue } from '@nexgile/db'
import { registerPlatformJobs } from '../src/jobs/platform-jobs.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import type { PlatformProcess } from './helpers/process.ts'
import { expectNoPassword, platformTestDb, spawnOnDb, within, type PlatformTestDb } from './helpers/platform-db.ts'

let t: PlatformTestDb
let queue: JobQueue
const processes: PlatformProcess[] = []
beforeAll(async () => {
  t = await platformTestDb()
  queue = createJobQueue(t.db)
})
afterAll(async () => {
  for (const p of processes) p.kill('SIGKILL')
  await t?.drop()
})

const worker = (env: Record<string, string> = {}) => {
  const p = spawnOnDb(t.url, { PLATFORM_ROLE: 'worker', PLATFORM_JOBS_POLL_MS: '100', ...env })
  processes.push(p)
  return p
}

async function job(id: string) {
  const [row] = await t.admin`select status, attempts, locked_by, last_error, finished_at from jobs where id = ${id}`
  return row as { status: string; attempts: number; locked_by: string | null; last_error: string | null; finished_at: Date | null }
}

describe('worker processes', () => {
  test('PLATFORM_JOBS_LOCK_SECONDS=2: a worker killed with SIGKILL leaves the job running; a second worker completes it about 2 s later (attempt 2)', async () => {
    const id = await queue.enqueue({ kind: 'test.sleep', payload: { ms: 60_000, firstAttemptOnly: true } })
    const a = worker({ PLATFORM_JOBS_LOCK_SECONDS: '2' })
    await a.waitForListening()
    expect(await within(5000, async () => (await job(id)).status === 'running')).not.toBeNull()
    const holder = (await job(id)).locked_by
    // let the heartbeat run once, so the lock is fresh when the worker dies
    await Bun.sleep(800)
    a.kill('SIGKILL')
    const killedAt = performance.now()
    await a.exited
    expect((await job(id)).status).toBe('running')
    expect((await job(id)).locked_by).toBe(holder)

    const b = worker({ PLATFORM_JOBS_LOCK_SECONDS: '2' })
    const done = await b.waitFor((e) => e.event === 'test_job_done', 10_000)
    const tookMs = performance.now() - killedAt
    console.log(`[worker] the second worker completed the job ${Math.round(tookMs)} ms after the first was killed`)
    expect(done.attempt).toBe(2)
    expect(done.job_id).toBe(id)
    expect(tookMs).toBeGreaterThan(900)
    expect(tookMs).toBeLessThan(5000)
    expect(await within(2000, async () => (await job(id)).status === 'done')).not.toBeNull()
    expect((await job(id)).attempts).toBe(2)
    b.kill('SIGTERM')
    expect(await b.exited).toBe(0)
  }, 30_000)

  test('after SIGTERM the worker claims no new job, the running job completes, and the process exits 0', async () => {
    const running = await queue.enqueue({ kind: 'test.sleep', payload: { ms: 1500 } })
    const p = worker({ PLATFORM_SHUTDOWN_GRACE_MS: '10000' })
    await p.waitForListening()
    expect(await within(5000, async () => (await job(running)).status === 'running')).not.toBeNull()
    const signalled = performance.now()
    p.kill('SIGTERM')
    await p.waitFor((e) => e.event === 'shutdown_started', 2000)
    const late = await queue.enqueue({ kind: 'test.sleep', payload: { ms: 1 } })
    expect(await p.exited).toBe(0)
    const elapsed = performance.now() - signalled
    expect(elapsed).toBeLessThan(10_000)
    expect(await job(running)).toMatchObject({ status: 'done', attempts: 1 })
    expect(await job(late)).toMatchObject({ status: 'queued', attempts: 0 })
    const events = p.entries().map((e) => e.event)
    expect(events.indexOf('test_job_done')).toBeGreaterThan(events.indexOf('shutdown_started'))
    expect(events.indexOf('worker_stopped')).toBeGreaterThan(events.indexOf('test_job_done'))
    expect(events.indexOf('shutdown_done')).toBeGreaterThan(events.indexOf('worker_stopped'))
    // the late job runs on the next worker
    const next = worker()
    await next.waitFor((e) => e.event === 'test_job_done' && e.job_id === late, 10_000)
    next.kill('SIGTERM')
    expect(await next.exited).toBe(0)
  }, 30_000)

  test('a failing job logs job_failed, then job_dead at the last attempt, with metrics', async () => {
    const id = await queue.enqueue({ kind: 'test.fail', payload: { n: 1 }, maxAttempts: 2 })
    const p = worker()
    const { internalPort } = await p.waitForListening()
    const failed = await p.waitFor((e) => e.event === 'job_failed' && e.job_id === id, 10_000)
    expect(failed).toMatchObject({ level: 'warn', kind: 'test.fail', attempt: 1 })
    expect(await job(id)).toMatchObject({ status: 'failed', attempts: 1, last_error: 'Error: test.fail always fails' })
    await t.admin`update jobs set run_at = now() where id = ${id}`
    const dead = await p.waitFor((e) => e.event === 'job_dead' && e.job_id === id, 10_000)
    expect(dead).toMatchObject({ level: 'error', kind: 'test.fail', attempt: 2 })
    expect(await job(id)).toMatchObject({ status: 'dead', attempts: 2 })
    const metrics = await (await fetch(`http://127.0.0.1:${internalPort}/metrics`)).text()
    expect(metrics).toContain('jobs_claimed_total{kind="test.fail"} 2')
    expect(metrics).toContain('jobs_failed_total{kind="test.fail"} 2')
    expect(metrics).toContain('jobs_dead_total{kind="test.fail"} 1')
    expect(metrics).toMatch(/jobs_queue_depth\{kind="test\.sleep"\} \d+/)
    expect(metrics).toMatch(/db_system_access_total\{task="jobs\.claim"\} [1-9]/)
    p.kill('SIGTERM')
    expect(await p.exited).toBe(0)
    expectNoPassword(p, t.url)
  }, 30_000)

  test('two workers enqueue each scheduled kind once per period', async () => {
    await t.admin`delete from jobs where kind in ('retention.sweep', 'rate_limit.cleanup')`
    const a = worker()
    const b = worker()
    await Promise.all([a.waitForListening(), b.waitForListening()])
    await Bun.sleep(1000)
    // Once per period: no period of a kind has two jobs. Its dedupe key names the period, and two workers that start
    // across a period's end (rate_limit.cleanup's is 5 minutes; CI ran this from 20:59:58 to 21:00:00 on 20 Dec)
    // rightly enqueue the next period's job too, so a kind may hold two periods, each once
    const rows = (await t.admin`select kind, dedupe_key, count(*)::int as n from jobs where kind in ('retention.sweep', 'rate_limit.cleanup') group by kind, dedupe_key order by kind, dedupe_key`) as unknown as Array<{ kind: string; dedupe_key: string; n: number }>
    expect(rows.filter((r) => r.n !== 1)).toEqual([])
    expect([...new Set(rows.map((r) => r.kind))]).toEqual(['rate_limit.cleanup', 'retention.sweep'])
    for (const kind of ['rate_limit.cleanup', 'retention.sweep']) expect(rows.filter((r) => r.kind === kind).length).toBeLessThanOrEqual(2)
    a.kill('SIGTERM')
    b.kill('SIGTERM')
    expect(await Promise.all([a.exited, b.exited])).toEqual([0, 0])
  }, 30_000)
})

describe('retention.sweep (fake clock)', () => {
  test('deletes done and dead jobs older than 7 days and ended rate-limit windows, and keeps newer rows', async () => {
    // a clock about 10 minutes ahead (rows of the tests above finished minutes ago and stay), 30 s into its minute,
    // so the window hit 10 s before it is still open
    const now = new Date(Math.floor((Date.now() + 600_000) / 60_000) * 60_000 + 30_000)
    const day = 86_400_000
    const mk = async (status: string, finished: Date | null) => {
      const id = await queue.enqueue({ kind: 'test.retention', payload: {} })
      await t.admin`update jobs set status = ${status}, finished_at = ${finished} where id = ${id}`
      return id
    }
    const old = [await mk('done', new Date(now.getTime() - 8 * day)), await mk('dead', new Date(now.getTime() - 7 * day - 60_000))]
    const kept = [await mk('done', new Date(now.getTime() - 6 * day)), await mk('dead', new Date(now.getTime() - day)), await mk('queued', null), await mk('failed', null)]
    await new PostgresRateLimitStore(t.db, { now: () => now.getTime() - 3600_000 }).hit('sweep:old', 5, 60)
    await new PostgresRateLimitStore(t.db, { now: () => now.getTime() - 10_000 }).hit('sweep:open', 5, 60)

    const registry = new JobRegistry()
    registerPlatformJobs(registry)
    const { logger, entries } = createCapturingLogger()
    const ctx: JobContext = { jobId: 'j', kind: 'retention.sweep', orgId: null, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal, db: t.db, queue, now: () => now }
    await registry.get('retention.sweep')!.handler({}, ctx)

    for (const id of old) expect(await job(id)).toBeUndefined()
    for (const id of kept) expect(await job(id)).toBeDefined()
    const keys = (await t.admin`select key from rate_limit_windows where key like 'sweep:%'`).map((r: { key: string }) => r.key)
    expect(keys).toEqual(['sweep:open|60s'])
    expect(entries().find((e) => e.event === 'retention_sweep')).toMatchObject({ jobs_deleted: 2, rate_limit_windows_deleted: 1 })
  })
})
