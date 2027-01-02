/**
 * The worker role on a real database: a worker killed with SIGKILL leaves its job `running` and another claims and
 * completes it when the lock passes; SIGTERM stops claiming and lets the running job finish; failing jobs are retried
 * and end dead with their log lines and metrics; the retention sweep (fake clock).
 */
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { createJobQueue, PostgresRateLimitStore, type JobQueue } from '@nexgile/db'
import { registerPlatformJobs } from '../src/jobs/platform-jobs.ts'
import { JobRegistry, type JobContext, type JobPlaces } from '../src/jobs/registry.ts'
import { SLOW_MS, startWorker } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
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

// a worker that a red test leaves would take the jobs of the next one
afterEach(async () => {
  for (const p of processes) p.kill('SIGKILL')
  await Promise.all(processes.splice(0).map((p) => p.exited))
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
    // the second one is there before the first dies: on a busy machine its start alone takes longer than the lock
    const b = worker({ PLATFORM_JOBS_LOCK_SECONDS: '2' })
    await b.waitForListening()
    // let the heartbeat run once, so the lock is fresh when the worker dies
    await Bun.sleep(800)
    expect((await job(id)).locked_by).toBe(holder)
    a.kill('SIGKILL')
    const killedAt = performance.now()
    await a.exited
    expect((await job(id)).status).toBe('running')
    expect((await job(id)).locked_by).toBe(holder)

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
  }, 90_000)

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
    await next.waitForListening()
    await next.waitFor((e) => e.event === 'test_job_done' && e.job_id === late, 10_000)
    next.kill('SIGTERM')
    expect(await next.exited).toBe(0)
  }, 90_000)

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
  }, 90_000)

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
  }, 90_000)
})

describe('a worker whose clock jumps an hour ahead, and back', () => {
  afterEach(() => void setSystemTime())
  test('runs the recurring jobs all the while, once in a period, and takes none of the periods to come', async () => {
    const registry = new JobRegistry()
    const ran: number[] = []
    registry.register('test.every_second', { samplePayload: {}, schedule: { everySeconds: 1 }, handler: async () => void ran.push(performance.now()) })
    const { logger } = createCapturingLogger()
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db: t.db, jobs: { pollMs: 20, concurrency: 2, lockSeconds: 60 }, registry })
    const runs = async (n: number) => {
      const before = ran.length
      expect(await within(n * 1_000 + 3_000, async () => ran.length >= before + n)).not.toBeNull()
    }
    await runs(1)
    setSystemTime(new Date(Date.now() + 3_600_000))
    await runs(2)
    setSystemTime()
    await runs(2)
    await w.stop()
    const rows = (await t.admin`
      select dedupe_key, extract(epoch from created_at)::float8 as made, extract(epoch from run_at - created_at)::float8 as later from jobs where kind = 'test.every_second'`) as unknown as Array<{ dedupe_key: string; made: number; later: number }>
    expect(rows.length).toBeGreaterThanOrEqual(ran.length)
    for (const row of rows) {
      expect(Math.abs(Number(row.dedupe_key.split(':').at(-1)) - row.made)).toBeLessThan(2)
      expect(row.later).toBeLessThan(1)
    }
  }, 90_000)
})

describe('organisations take turns', () => {
  const BIG = '00000000-0000-7000-8000-0000000000b1'
  const SMALL = '00000000-0000-7000-8000-0000000000b2'
  /** `n` jobs of one organisation, due `minutesAgo` minutes ago, one after the other. */
  const jobsOf = (org: string, kind: string, n: number, minutesAgo: number) => t.admin`
    insert into jobs (id, org_id, kind, payload, run_at)
    select gen_random_uuid(), ${org}, ${kind}, '{}'::jsonb, now() - ${minutesAgo} * interval '1 minute' + i * interval '1 millisecond' from generate_series(1, ${n}) i`

  beforeAll(async () => {
    await t.admin`insert into organizations (id, name, slug) values (${BIG}, 'Big', 'turns-big'), (${SMALL}, 'Small', 'turns-small')`
  })

  /** A worker of this process whose jobs last until `open()`; `now` holds the organisation of each job that runs. */
  function heldWorker(kinds: Record<string, JobPlaces | undefined>) {
    const now: string[] = []
    const waiting: Array<() => void> = []
    let opened = false
    const registry = new JobRegistry()
    for (const [kind, places] of Object.entries(kinds)) {
      registry.register(kind, {
        samplePayload: {},
        places,
        async handler(_payload, ctx) {
          now.push(`${ctx.kind} ${ctx.orgId === BIG ? 'big' : 'small'}`)
          if (!opened) await new Promise<void>((resolve) => waiting.push(resolve))
        },
      })
    }
    const log = createCapturingLogger()
    const w = startWorker({ logger: log.logger, lifecycle: new Lifecycle(), db: t.db, jobs: { pollMs: 20, concurrency: 8, lockSeconds: 60 }, registry })
    const open = () => {
      opened = true
      for (const go of waiting.splice(0)) go()
    }
    return { now, w, open, log }
  }

  test('a worker with nothing to do does not give all its places to whoever queued first', async () => {
    await jobsOf(BIG, 'test.turns', 200, 60)
    await jobsOf(SMALL, 'test.turns', 2, 1)
    const { now, w, open } = heldWorker({ 'test.turns': undefined })
    expect(await within(5000, async () => now.length === 8)).not.toBeNull()
    expect(now.filter((x) => x === 'test.turns small')).toHaveLength(2)
    open()
    expect(await within(20_000, async () => now.length === 202)).not.toBeNull()
    await w.stop()
    const [left] = (await t.admin`select count(*)::int as n from jobs where kind = 'test.turns' and status <> 'done'`) as unknown as Array<{ n: number }>
    expect(left!.n).toBe(0)
  }, 90_000)

  test('one organisation whose own systems hang holds every place: from the third second on the others get places beside it, and it gets no more', async () => {
    await jobsOf(BIG, 'test.hangs', 60, 60)
    const { now, w, open, log } = heldWorker({ 'test.hangs': undefined, 'test.other': undefined })
    expect(await within(5000, async () => now.length === 8)).not.toBeNull()
    await Bun.sleep(SLOW_MS + 500)
    expect(now).toHaveLength(8)
    await jobsOf(SMALL, 'test.other', 10, 0)
    expect(await within(2_000, async () => now.length > 8)).not.toBeNull()
    // theirs hang as well: half as many places again, and not one more
    await Bun.sleep(SLOW_MS + 500)
    expect(now.slice(8)).toEqual(Array(4).fill('test.other small'))
    expect(log.entries().filter((line) => line.event === 'worker_beside_slow')).toEqual([expect.objectContaining({ org_id: BIG, jobs: 8, jobs_of_org: 8 })])
    open()
    expect(await within(20_000, async () => now.length === 70)).not.toBeNull()
    await w.stop()
    const [left] = (await t.admin`select count(*)::int as n from jobs where kind in ('test.hangs', 'test.other') and status <> 'done'`) as unknown as Array<{ n: number }>
    expect(left!.n).toBe(0)
  }, 60_000)

  test('places of their own that wait for somebody outside have such places too, and those that spare this computer do not', async () => {
    const [waiting, spared] = [{ most: () => 2, isWaiting: true }, { most: () => 2 }]
    await jobsOf(BIG, 'test.waiting_hangs', 9, 60)
    await jobsOf(BIG, 'test.spared_hangs', 9, 60)
    const { now, w, open } = heldWorker({ 'test.waiting_hangs': waiting, 'test.waiting_other': waiting, 'test.spared_hangs': spared, 'test.spared_other': spared, 'test.free': undefined })
    expect(await within(5000, async () => now.length === 4)).not.toBeNull()
    await jobsOf(SMALL, 'test.waiting_other', 3, 0)
    await jobsOf(SMALL, 'test.spared_other', 3, 0)
    expect(await within(8_000, async () => now.length > 4)).not.toBeNull()
    // four of eight places are free all the while, and are for everybody
    await jobsOf(BIG, 'test.free', 2, 0)
    expect(await within(2_000, async () => now.length === 7)).not.toBeNull()
    await Bun.sleep(500)
    expect(now.slice(4).sort()).toEqual(['test.free big', 'test.free big', 'test.waiting_other small'])
    open()
    expect(await within(20_000, async () => now.length === 26)).not.toBeNull()
    await w.stop()
  }, 60_000)

  test('who has one slow job goes on beside those of another', async () => {
    await jobsOf(SMALL, 'test.long', 1, 60)
    await jobsOf(BIG, 'test.hangs_too', 20, 30)
    const { now, w, open } = heldWorker({ 'test.long': undefined, 'test.hangs_too': undefined, 'test.after': undefined })
    expect(await within(5000, async () => now.length === 8)).not.toBeNull()
    expect(now).toContain('test.long small')
    await jobsOf(SMALL, 'test.after', 1, 0)
    expect(await within(8_000, async () => now.length === 9)).not.toBeNull()
    expect(now.at(-1)).toBe('test.after small')
    open()
    expect(await within(20_000, async () => now.length === 22)).not.toBeNull()
    await w.stop()
  }, 60_000)

  test('kinds that share places keep to them, however many claims a look takes', async () => {
    await jobsOf(BIG, 'test.shared_one', 20, 60)
    await jobsOf(SMALL, 'test.shared_two', 20, 30)
    await jobsOf(SMALL, 'test.alone', 3, 1)
    const places: JobPlaces = { most: () => 5 }
    const { now, w, open } = heldWorker({ 'test.shared_one': places, 'test.shared_two': places, 'test.alone': undefined })
    expect(await within(5000, async () => now.length === 8)).not.toBeNull()
    await Bun.sleep(200)
    expect(now.filter((x) => x.startsWith('test.alone'))).toHaveLength(3)
    expect(now.filter((x) => x.startsWith('test.shared'))).toHaveLength(5)
    open()
    expect(await within(20_000, async () => now.length === 43)).not.toBeNull()
    await w.stop()
  }, 90_000)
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
