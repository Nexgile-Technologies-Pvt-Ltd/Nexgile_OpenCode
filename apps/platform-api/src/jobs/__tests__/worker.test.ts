/** The worker without PostgreSQL: start and stop, backing off while the database fails, and no pause while jobs wait. */
import { DbUnavailableError, type ClaimedJob, type JobQueue } from '@nexgile/db'
import { describe, expect, test } from 'bun:test'
import { Lifecycle } from '../../lifecycle.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { GitHubRateLimitError } from '../../modules/git/github/client.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { HostRateLimitError } from '../../specs/repo-sync/host-error-types.ts'
import { fakeDb } from '../../../test/helpers/fake-db.ts'
import { JobRegistry, RetryJobAt } from '../registry.ts'
import { createRanJobs, DISK_FULL_AGAIN_MS, HOST_WAIT_MIN_MS, LATER_MS, RAN_MS, startWorker } from '../worker.ts'

describe('worker', () => {
  test('logs worker_started, registers its shutdown hook, and stops once', async () => {
    const { logger, entries } = createCapturingLogger()
    const lifecycle = new Lifecycle()
    const registry = new JobRegistry()
    registry.register('x.y', { handler: async () => {}, samplePayload: {} })
    const metrics = new MetricsRegistry()
    const w = startWorker({ logger, lifecycle, db: fakeDb(), jobs: { pollMs: 50, concurrency: 2, lockSeconds: 5 }, registry, metrics, workerId: 'w-test' })
    expect(w.running).toBe(true)
    expect(w.workerId).toBe('w-test')
    expect(lifecycle.hookNames).toEqual(['worker'])
    expect(entries().find((e) => e.event === 'worker_started')).toMatchObject({ worker_id: 'w-test', kinds: ['x.y'], concurrency: 2 })
    await Promise.all([w.stop(), w.stop()])
    expect(w.running).toBe(false)
    expect(entries().filter((e) => e.event === 'worker_stopped')).toHaveLength(1)
    for (const name of ['jobs_claimed_total', 'jobs_failed_total', 'jobs_dead_total', 'jobs_run_seconds_total', 'jobs_queue_depth']) expect(metrics.render()).toContain(`# TYPE ${name}`)
  })

  test('while the database fails it backs off and logs once, not on every poll', async () => {
    const { logger, entries } = createCapturingLogger()
    const registry = new JobRegistry()
    registry.register('x.y', { handler: async () => {}, samplePayload: {} })
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db: fakeDb(), jobs: { pollMs: 10, concurrency: 1, lockSeconds: 5 }, registry })
    await Bun.sleep(400)
    await w.stop()
    const failures = entries().filter((e) => e.event === 'worker_poll_failed')
    expect(failures.length).toBe(1)
    expect(failures[0]!.level).toBe('warn')
    expect(Number(failures[0]!.retry_ms)).toBeGreaterThan(10)
  })

  /** Says of each kind that one of its jobs is due. */
  const every: ReadonlySet<string> = Object.assign(new Set<string>(), { has: () => true })

  /** A queue in memory with `waiting` jobs; each claim takes `claimMs`, as a database does. */
  function memoryQueue(waiting: number, claimMs: number): { queue: JobQueue; done: () => number; add: (jobs: number) => void } {
    let next = 0
    let done = 0
    const queue: JobQueue = {
      schedules: [],
      schedule: () => {},
      enqueue: async () => 'job',
      putOff: async () => true,
      isDue: async () => false,
      settle: async () => 0,
      enqueueDue: async () => {},
      now: async () => new Date(),
      dueKinds: async () => every,
      claim: async (_worker, kinds, limit) => {
        const jobs: ClaimedJob[] = []
        if (kinds.includes('quick.job')) while (jobs.length < limit && next < waiting) jobs.push({ id: `job-${next++}`, orgId: null, kind: 'quick.job', payload: {}, attempt: 1, maxAttempts: 8 })
        await Bun.sleep(claimMs)
        return jobs
      },
      extendLock: async () => true,
      complete: async () => {
        done += 1
        return true
      },
      fail: async () => null,
      giveBack: async () => 0,
      deleteFinished: async () => 0,
      depth: async () => ({}),
    }
    return { queue, done: () => done, add: (jobs) => void (waiting += jobs) }
  }

  test('jobs that are done before the poll is do not leave the others waiting for the next full pause', async () => {
    const { logger } = createCapturingLogger()
    const registry = new JobRegistry()
    registry.register('quick.job', { handler: async () => {}, samplePayload: {} })
    // a kind with places of its own is claimed after the others: by then the quick ones are done
    registry.register('shared.job', { handler: async () => {}, samplePayload: {}, places: { most: () => 1 } })
    const { queue, done } = memoryQueue(80, 5)
    const began = performance.now()
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 2_000, concurrency: 8, lockSeconds: 5 }, registry })
    while (done() < 80 && performance.now() - began < 5_000) await Bun.sleep(5)
    const took = performance.now() - began
    await w.stop()
    expect(done()).toBe(80)
    // ten rounds of eight: each used to wait two seconds
    expect(took).toBeLessThan(1_900)
  })

  test('a place that is free is taken again although another job ends each moment', async () => {
    const { logger } = createCapturingLogger()
    const registry = new JobRegistry()
    // one of the four ends every 30 ms, and the first look after a job that ended comes 50 ms later
    let begun = 0
    const starts: number[] = []
    registry.register('quick.job', {
      handler: async () => {
        starts.push(performance.now())
        await Bun.sleep(30 * (1 + (begun++ % 4)))
      },
      samplePayload: {},
    })
    const { queue, done } = memoryQueue(40, 1)
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db: fakeDb(), jobs: { pollMs: 1000, concurrency: 4, lockSeconds: 30 }, registry, queue })
    for (let i = 0; i < 400 && done() < 40; i++) await Bun.sleep(10)
    await w.stop()
    expect(done()).toBe(40)
    // the fifth begins when the first is over, not when all four are (120 ms and the pause after them)
    expect(starts[4]! - starts[0]!).toBeLessThan(150)
  })

  test('a kind with places of its own that is first gets them while the others are full, unless its places are all there are', async () => {
    const asked = async (most: number): Promise<string[]> => {
      const registry = new JobRegistry()
      registry.register('quick.job', { handler: async () => {}, samplePayload: {} })
      registry.register('late.job', { handler: async () => {}, samplePayload: {}, places: { most: () => 1 } })
      registry.register('first.job', { handler: async () => {}, samplePayload: {}, places: { most: () => most, isFirst: true } })
      const claims: string[] = []
      const queue: JobQueue = { ...memoryQueue(0, 1).queue, claim: async (_worker, kinds, limit) => (claims.push(`${kinds.join()} ${limit}`), []) }
      const w = startWorker({ logger: createCapturingLogger().logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 5_000, concurrency: 4, lockSeconds: 5 }, registry })
      for (let i = 0; i < 200 && claims.length < 3; i++) await Bun.sleep(5)
      await w.stop()
      return claims
    }
    expect(await asked(2)).toEqual(['first.job 2', 'quick.job 2', 'late.job 1'])
    expect(await asked(4)).toEqual(['quick.job 2', 'late.job 1', 'first.job 2'])
  })

  test('work at the runners goes on while a noisy sender keeps the line of the others full', async () => {
    const registry = new JobRegistry()
    const ran: string[] = []
    const handler = (kind: string) => ({ handler: async () => { ran.push(kind); await Bun.sleep(kind === 'noisy.job' ? 5 : 20) }, samplePayload: {} })
    registry.register('noisy.job', handler('noisy.job'))
    registry.register('runner.job', { ...handler('runner.job'), places: { most: (n) => n / 2, isInTurn: true } })
    registry.register('later.job', { ...handler('later.job'), places: { most: () => 1 } })
    let n = 0
    // each line is endless, as it is while more comes than the worker can do
    const queue: JobQueue = {
      ...memoryQueue(0, 1).queue,
      claim: async (_worker, kinds, limit) => {
        await Bun.sleep(1)
        return Array.from({ length: limit }, () => ({ id: `job-${n++}`, orgId: null, kind: kinds[0]!, payload: {}, attempt: 1, maxAttempts: 8 }))
      },
    }
    const w = startWorker({ logger: createCapturingLogger().logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 1_000, concurrency: 4, lockSeconds: 30 }, registry })
    const count = (kind: string) => ran.filter((one) => one === kind).length
    for (let i = 0; i < 300 && (count('runner.job') < 10 || count('noisy.job') < 10); i++) await Bun.sleep(10)
    await w.stop()
    expect(count('runner.job')).toBeGreaterThanOrEqual(10)
    expect(count('noisy.job')).toBeGreaterThanOrEqual(10)
    // work for later still waits for all of them
    expect(count('later.job')).toBe(0)
  })

  test('work for later has one place of eight when it waited for some seconds behind lines that never end, and its lines take turns', async () => {
    const registry = new JobRegistry()
    const ran: Array<{ kind: string; at: number }> = []
    let atWork = 0
    let most = 0
    const began = performance.now()
    registry.register('noisy.job', { handler: async () => { ran.push({ kind: 'noisy.job', at: performance.now() - began }); await Bun.sleep(5) }, samplePayload: {} })
    for (const kind of ['later.one', 'later.two', 'later.none']) {
      registry.register(kind, {
        handler: async () => {
          ran.push({ kind, at: performance.now() - began })
          most = Math.max(most, ++atWork)
          await Bun.sleep(20)
          atWork -= 1
        },
        samplePayload: {},
        places: { most: () => 2 },
      })
    }
    let n = 0
    const asked = new Set<string>()
    const queue: JobQueue = {
      ...memoryQueue(0, 1).queue,
      dueKinds: async () => new Set(['noisy.job', 'later.one', 'later.two']),
      claim: async (_worker, kinds, limit) => {
        kinds.forEach((kind) => asked.add(kind))
        await Bun.sleep(1)
        return Array.from({ length: limit }, () => ({ id: `job-${n++}`, orgId: null, kind: kinds[0]!, payload: {}, attempt: 1, maxAttempts: 8 }))
      },
    }
    const w = startWorker({ logger: createCapturingLogger().logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 1_000, concurrency: 8, lockSeconds: 30 }, registry })
    const of = (kind: string) => ran.filter((one) => one.kind === kind)
    for (let i = 0; i < 900 && (of('later.one').length < 5 || of('later.two').length < 5); i++) await Bun.sleep(10)
    await w.stop()
    const [one, two] = [of('later.one'), of('later.two')]
    expect(one.length).toBeGreaterThanOrEqual(5)
    expect(two.length).toBeGreaterThanOrEqual(5)
    expect(Math.abs(one.length - two.length)).toBeLessThanOrEqual(1)
    expect(Math.min(one[0]!.at, two[0]!.at)).toBeGreaterThanOrEqual(LATER_MS)
    expect(most).toBe(1)
    // the line that was full goes on meanwhile, and where nothing waits no claim is made
    expect(of('noisy.job').filter((job) => job.at > one[0]!.at).length).toBeGreaterThan(one.length)
    expect([...asked].sort()).toEqual(['later.one', 'later.two', 'noisy.job'])
  }, 20_000)

  test('a job waits for a full disk and for a Git host that limits calls, and as long as it says itself; only some of that counts as an attempt', async () => {
    const at = new Date(Date.now() + 5_000)
    const hour = new Date(Date.now() + 3_600_000)
    for (const [error, wanted] of [
      [new DbUnavailableError('disk_full', 'The disk of the database is full'), { retryAt: expect.any(Date), isNotCounted: true }],
      [new DbUnavailableError('statement_timeout', 'Too slow'), undefined],
      [new RetryJobAt(at, 'Later'), { retryAt: at }],
      [new RetryJobAt(at, 'Others are at it', true), { retryAt: at, isNotCounted: true }],
      [new Error('Something else'), undefined],
      [new GitHubRateLimitError('repo.pulls', 403, 'API rate limit exceeded', hour.getTime()), { retryAt: hour }],
      [new HostRateLimitError('gitlab', 'merge_request', 429, hour.getTime()), { retryAt: hour }],
      // one that names no time, or one that is over
      [new HostRateLimitError('bitbucket', 'pull_request', 429, 0), { retryAt: expect.any(Date) }],
    ] as const) {
      const registry = new JobRegistry()
      registry.register('quick.job', { handler: () => Promise.reject(error), samplePayload: {} })
      const heard = Promise.withResolvers<Parameters<JobQueue['fail']>[3]>()
      const queue: JobQueue = { ...memoryQueue(1, 1).queue, fail: async (_id, _worker, _error, options) => (heard.resolve(options), null) }
      const w = startWorker({ logger: createCapturingLogger().logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 5, concurrency: 1, lockSeconds: 5 }, registry })
      const options = await heard.promise
      await w.stop()
      expect(options).toEqual(wanted as never)
      if (error instanceof HostRateLimitError) expect(options!.retryAt!.getTime() - Date.now()).toBeGreaterThan(HOST_WAIT_MIN_MS - 5_000)
      if (error instanceof DbUnavailableError && options?.isNotCounted) expect(Math.abs(options.retryAt!.getTime() - Date.now() - DISK_FULL_AGAIN_MS)).toBeLessThan(5_000)
    }
  })

  test('after a claim without an answer it puts back what it holds without knowing, and nothing that runs or ran here', async () => {
    const registry = new JobRegistry()
    const slow = Promise.withResolvers<void>()
    registry.register('slow.job', { handler: () => slow.promise, samplePayload: {} })
    registry.register('untold.job', { handler: async () => {}, samplePayload: {} })
    const job = (id: string, kind: string) => ({ id, kind, orgId: null, payload: {}, attempt: 1, maxAttempts: 8 })
    const asked: string[][] = []
    let claims = 0
    const away = () => Promise.reject(new DbUnavailableError('statement_timeout', 'The database did not answer'))
    const queue: JobQueue = {
      ...memoryQueue(0, 1).queue,
      claim: async () => {
        claims += 1
        return claims === 1 ? [job('a', 'slow.job'), job('b', 'untold.job')] : claims === 2 ? away() : []
      },
      complete: away,
      fail: away,
      giveBack: async (_worker, known) => (asked.push([...known].sort()), 1),
    }
    const { logger, entries } = createCapturingLogger()
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 5, concurrency: 4, lockSeconds: 5 }, registry })
    const end = Date.now() + 5_000
    while (claims < 5 && Date.now() < end) await Bun.sleep(5)
    slow.resolve()
    await w.stop()
    expect(asked).toEqual([['a', 'b']])
    expect(entries().filter((e) => e.event === 'worker_jobs_given_back')).toHaveLength(1)
  })

  test('how a job ended while the database was away is told when it answers again, and not only after the lock', async () => {
    const registry = new JobRegistry()
    registry.register('good.job', { handler: async () => {}, samplePayload: {} })
    registry.register('bad.job', { handler: () => Promise.reject(new RetryJobAt(new Date('2026-12-31T10:00:00Z'), 'the workspace did not answer')), samplePayload: {} })
    const job = (id: string, kind: string) => ({ id, kind, orgId: null, payload: {}, attempt: 1, maxAttempts: 8 })
    const told: string[] = []
    let isAway = true
    let looks = 0
    const orAway = async <T,>(what: string, answer: T): Promise<T> => {
      if (isAway) throw new DbUnavailableError('connection', 'The database connection failed')
      told.push(what)
      return answer
    }
    const queue: JobQueue = {
      ...memoryQueue(0, 1).queue,
      claim: async () => {
        looks += 1
        if (looks === 1) return [job('a', 'good.job'), job('b', 'bad.job')]
        if (isAway) throw new DbUnavailableError('connection', 'The database connection failed')
        return []
      },
      complete: (id) => orAway(`${id} went well`, true),
      fail: (id, _worker, _error, more) => orAway(`${id} again at ${more?.retryAt?.toISOString()}`, { status: 'failed' as const, attempts: 1, runAt: more!.retryAt! }),
    }
    const { logger, entries } = createCapturingLogger()
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 5, concurrency: 4, lockSeconds: 300 }, registry })
    for (let i = 0; i < 400 && looks < 3; i++) await Bun.sleep(5)
    expect(told).toEqual([])
    isAway = false
    for (let i = 0; i < 400 && told.length < 2; i++) await Bun.sleep(5)
    const seen = looks
    for (let i = 0; i < 400 && looks < seen + 3; i++) await Bun.sleep(5)
    await w.stop()
    // each once
    expect(told.sort()).toEqual(['a went well', 'b again at 2026-12-31T10:00:00.000Z'])
    expect(entries().filter((e) => e.event === 'job_finish_failed')).toHaveLength(2)
    expect(entries().filter((e) => e.event === 'job_failed')).toHaveLength(1)
  })

  test('the lock of a running job goes on: after a third of it, each second while the database is away, and it hears when another worker has the job', async () => {
    const registry = new JobRegistry()
    let heard: unknown
    registry.register('long.job', {
      handler: (_payload, { signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve(void (heard = signal.reason)))),
      samplePayload: {},
    })
    const answers: Array<boolean | null> = [true, null, null, true, false]
    const beats: number[] = []
    let given = false
    const queue: JobQueue = {
      ...memoryQueue(0, 1).queue,
      claim: async () => (given ? [] : ((given = true), [{ id: 'a', kind: 'long.job', orgId: null, payload: {}, attempt: 1, maxAttempts: 8 }])),
      extendLock: async () => {
        beats.push(performance.now())
        const answer = answers.shift()
        if (answer === null) throw new DbUnavailableError('connection', 'The database connection failed')
        return answer ?? true
      },
    }
    const w = startWorker({ logger: createCapturingLogger().logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 50, concurrency: 1, lockSeconds: 4.5 }, registry })
    for (let i = 0; i < 2_000 && heard === undefined; i++) await Bun.sleep(5)
    await w.stop()
    expect(String(heard)).toContain('passed to another worker')
    const between = beats.slice(1).map((at, i) => Math.round((at - beats[i]!) / 500))
    expect(between).toEqual([3, 2, 2, 3])
  }, 15_000)

  test('with nothing left to do it waits its full pause again', async () => {
    const { logger } = createCapturingLogger()
    const registry = new JobRegistry()
    registry.register('quick.job', { handler: async () => {}, samplePayload: {} })
    const { queue, done } = memoryQueue(3, 1)
    let claims = 0
    const counted: JobQueue = { ...queue, claim: (...args) => ((claims += 1), queue.claim(...args)) }
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db: fakeDb(), queue: counted, jobs: { pollMs: 60_000, concurrency: 2, lockSeconds: 5 }, registry })
    await Bun.sleep(500)
    await w.stop()
    expect(done()).toBe(3)
    expect(claims).toBeLessThan(10)
  })

  test('each claim hears what ran here in the last seconds, by organisation and kind, also what failed', async () => {
    const registry = new JobRegistry()
    registry.register('quick.job', { handler: async () => {}, samplePayload: {} })
    registry.register('bad.job', { handler: () => Promise.reject(new Error('no')), samplePayload: {} })
    const job = (id: string, kind: string, orgId: string | null) => ({ id, kind, orgId, payload: {}, attempt: 1, maxAttempts: 8 })
    const given = [[job('1', 'quick.job', 'a'), job('2', 'quick.job', 'a')], [job('3', 'bad.job', 'a'), job('4', 'quick.job', null)]]
    const heard: unknown[] = []
    const queue: JobQueue = { ...memoryQueue(0, 1).queue, claim: async (_worker, _kinds, _limit, _lock, ran) => (heard.push(ran), given.shift() ?? []), fail: async () => null }
    const w = startWorker({ logger: createCapturingLogger().logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 5, concurrency: 2, lockSeconds: 5 }, registry })
    for (let i = 0; i < 200 && heard.length < 6; i++) await Bun.sleep(5)
    await w.stop()
    expect(heard[0]).toEqual([])
    expect(new Set(heard.at(-1) as unknown[])).toEqual(new Set([
      { orgId: 'a', kind: 'quick.job', jobs: 2 },
      { orgId: 'a', kind: 'bad.job', jobs: 1 },
      { orgId: null, kind: 'quick.job', jobs: 1 },
    ]))
  })

  test('what ran counts for ten to twenty seconds, however long the worker had nothing to do after it', () => {
    let at = 0
    const ran = createRanJobs(() => at)
    ran.add({ orgId: 'a', kind: 'quick.job' })
    at = RAN_MS - 1
    ran.add({ orgId: 'a', kind: 'quick.job' })
    at = RAN_MS
    ran.add({ orgId: 'b', kind: 'quick.job' })
    expect(ran.all()).toEqual([{ orgId: 'a', kind: 'quick.job', jobs: 2 }, { orgId: 'b', kind: 'quick.job', jobs: 1 }])
    at = 2 * RAN_MS
    expect(ran.all()).toEqual([{ orgId: 'b', kind: 'quick.job', jobs: 1 }])
    at = 5 * RAN_MS
    expect(ran.all()).toEqual([])
  })

  test('a job that somebody waits for is claimed when the database says so, not at the next look', async () => {
    const { logger, entries } = createCapturingLogger()
    const registry = new JobRegistry()
    registry.register('quick.job', { handler: async () => {}, samplePayload: {} })
    const heard: Array<(payload: string) => void> = []
    let unlistened = 0
    const db = { ...fakeDb(), listen: async (channel: string, fn: (payload: string) => void) => (expect(channel).toBe('jobs_soon'), heard.push(fn), { unlisten: async () => void (unlistened += 1) }) }
    const { queue, done, add } = memoryQueue(0, 20)
    const until = async (n: number) => { for (let i = 0; i < 200 && done() < n; i++) await Bun.sleep(5) }
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db, queue, jobs: { pollMs: 60_000, concurrency: 4, lockSeconds: 5 }, registry })
    await Bun.sleep(100)
    add(1)
    heard[0]!('quick.job')
    await until(1)
    expect(done()).toBe(1)
    // told in the middle of a look that did not see it
    await Bun.sleep(150)
    heard[0]!('quick.job')
    await Bun.sleep(25)
    add(1)
    heard[0]!('quick.job')
    await until(2)
    expect(done()).toBe(2)
    await w.stop()
    expect(heard).toHaveLength(1)
    await Bun.sleep(1)
    expect(unlistened).toBe(1)
    expect(entries().filter((e) => e.event === 'worker_listen_failed')).toHaveLength(0)
  })

  test('a worker that cannot listen says so once and works on', async () => {
    const { logger, entries } = createCapturingLogger()
    const registry = new JobRegistry()
    registry.register('quick.job', { handler: async () => {}, samplePayload: {} })
    const { queue, done } = memoryQueue(3, 1)
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db: fakeDb(), queue, jobs: { pollMs: 20, concurrency: 2, lockSeconds: 5 }, registry })
    for (let i = 0; i < 200 && done() < 3; i++) await Bun.sleep(5)
    await w.stop()
    expect(done()).toBe(3)
    expect(entries().filter((e) => e.event === 'worker_listen_failed')).toHaveLength(1)
  })
})
