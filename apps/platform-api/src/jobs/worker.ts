/**
 * The worker role: runs background jobs in the same binary as the API (PLATFORM_ROLE=worker or api,worker).
 *
 * Every PLATFORM_JOBS_POLL_MS (default 1 s) it enqueues the scheduled kinds that are due (once per period across all
 * instances) and claims up to PLATFORM_JOBS_CONCURRENCY (default 8) running jobs in total, with a lock of
 * PLATFORM_JOBS_LOCK_SECONDS (default 300) that a heartbeat extends while the handler runs. A worker that dies leaves
 * its jobs `running`; another claims them when the lock passes. At shutdown it stops claiming and waits for the
 * jobs it is running (the shutdown hook has the rest of PLATFORM_SHUTDOWN_GRACE_MS). Kinds with `places` of their own
 * (registry.ts) are claimed after the others, or before them with `isFirst`, and never hold more than those places.
 * A job queued with `isSoon` is claimed at once: the database tells every worker of it.
 * One organisation can hold every place, because nobody else waited when it got them. If what its jobs ask then does not answer (its own Git server, its
 * machine, an address), the others wait for nothing: half as many places again are theirs, beside jobs that have run for three seconds (`claimBeside`).
 * How a job ended that ended while the database was away is told as soon as it answers again (LST-4): else the job stood still until its lock passes,
 * and with it whatever waits for it.
 *
 * Log events: `worker_started`, `worker_stopped`, `job_failed` (kind, id, attempt), `job_dead` (the last attempt),
 * `worker_poll_failed`, `worker_listen_failed`, `worker_beside_slow` (once a minute at most). Metrics: `jobs_claimed_total{kind}`, `jobs_failed_total{kind}`, `jobs_dead_total{kind}`, `jobs_run_seconds_total{kind}`,
 * `jobs_queue_depth{kind}` (sampled every 30 s).
 */
import { createJobQueue, isDbUnavailable, JOBS_SOON_CHANNEL, scheduleKey, type ClaimedJob, type Db, type JobQueue, type JobsRan } from '@nexgile/db'
import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import type { JobsConfig } from '../config.ts'
import type { Lifecycle } from '../lifecycle.ts'
import type { Logger } from '../observability/logger.ts'
import { MetricsRegistry, type Counter, type Gauge } from '../observability/metrics.ts'
import { GitHubRateLimitError } from '../modules/git/github/client.ts'
import { isOwnKeyAway } from '../modules/keys/provider.ts'
import { HostRateLimitError } from '../specs/repo-sync/host-error-types.ts'
import { defaultJobRegistry, RetryJobAt, type JobPlaces, type JobRegistry } from './registry.ts'

export const QUEUE_DEPTH_INTERVAL_MS = 30_000
/** Longest pause between polls while the database is failing. */
export const MAX_POLL_BACKOFF_MS = 30_000
/** How soon the worker looks again after a job has finished: its place is free, and more may be waiting. */
export const SOON_MS = 50
/** How soon when the last look got as many jobs as it had places for, so that others wait for a place. */
export const NEXT_MS = 10
/** How often a worker asks for the time of the database; in between it counts itself. */
export const CLOCK_ASKED_MS = 60_000
/** So long work for later waits while the lines before it keep every place full. From then on it has one place of eight, or the same noise that keeps them full would put it off for good. */
export const LATER_MS = 5_000

/** A job that runs for longer waits for somebody outside, or has much to do. From then on it no longer keeps its place from an organisation that has none. */
export const SLOW_MS = 3_000
/** How often the log says at most that work goes on beside slow jobs. */
const TOLD_EVERY_MS = 60_000

/** So long at least, and at most twice as long, a job that has ended counts for the turn of its organisation (jobs.ts of @nexgile/db). */
export const RAN_MS = 10_000

/** What a worker has just run. Quick jobs are over before a claim can see them running, so it tells the claim of them. */
export function createRanJobs(now: () => number = Date.now) {
  let [lately, earlier] = [new Map<string, JobsRan>(), new Map<string, JobsRan>()]
  let since = now()
  const turn = () => {
    const past = now() - since
    if (past < RAN_MS) return
    ;[lately, earlier] = [new Map(), past < 2 * RAN_MS ? lately : new Map()]
    since = now()
  }
  return {
    add({ orgId, kind }: Pick<ClaimedJob, 'orgId' | 'kind'>): void {
      turn()
      const key = `${orgId ?? ''} ${kind}`
      lately.set(key, { orgId, kind, jobs: (lately.get(key)?.jobs ?? 0) + 1 })
    },
    all(): JobsRan[] {
      turn()
      return [...earlier.values(), ...lately.values()]
    },
  }
}

/** So long a job waits that found no room on the disk of the database. */
export const DISK_FULL_AGAIN_MS = 60_000

/** CTL-9: so long a job waits that needed an organisation's own key, and found it refused or away. Once the organisation is locked for it, its jobs are not taken at all. */
export const OWN_KEY_AGAIN_MS = 5 * 60_000

/** A Git host that limits calls is not asked again sooner, whatever time it names. */
export const HOST_WAIT_MIN_MS = 60_000

/** How a job goes on that has thrown. A full disk is not its fault, so the attempt does not count: mails and documents of that hour come when somebody has made room. */
function retryOf(err: unknown): { retryAt: Date; isNotCounted?: boolean } | undefined {
  if (err instanceof RetryJobAt) return { retryAt: err.retryAt, ...(err.isNotCounted ? { isNotCounted: true } : {}) }
  // A Git host that asks for an hour of patience. Most jobs say so themselves; one that does not must not use its attempts up within minutes
  if (err instanceof GitHubRateLimitError || err instanceof HostRateLimitError) return { retryAt: new Date(Math.max(err.resetAt || 0, Date.now() + HOST_WAIT_MIN_MS)) }
  if (isOwnKeyAway(err)) return { retryAt: new Date(Date.now() + OWN_KEY_AGAIN_MS), isNotCounted: true }
  return isDbUnavailable(err) && err.reason === 'disk_full' ? { retryAt: new Date(Date.now() + DISK_FULL_AGAIN_MS), isNotCounted: true } : undefined
}

export interface WorkerHandle {
  readonly running: boolean
  readonly workerId: string
  /** Jobs this worker is running now. */
  readonly active: number
  stop(): Promise<void>
}

export interface WorkerOptions {
  logger: Logger
  lifecycle: Lifecycle
  db: Db
  jobs: JobsConfig
  registry?: JobRegistry
  metrics?: MetricsRegistry
  now?: () => Date
  workerId?: string
  /** Tests pass their own; the queue in `db` when absent. */
  queue?: JobQueue
}

export interface JobMetrics {
  claimed: Counter
  failed: Counter
  dead: Counter
  seconds: Counter
  depth: Gauge
}

export function createJobMetrics(registry: MetricsRegistry): JobMetrics {
  return {
    claimed: registry.counter('jobs_claimed_total', 'Jobs claimed by this worker, by kind.', ['kind']),
    failed: registry.counter('jobs_failed_total', 'Job attempts that threw, by kind.', ['kind']),
    dead: registry.counter('jobs_dead_total', 'Jobs that failed their last attempt, by kind.', ['kind']),
    seconds: registry.counter('jobs_run_seconds_total', 'How long the jobs held a place of this worker, by kind. All of them together in a second, by its places: how full it is.', ['kind']),
    depth: registry.gauge('jobs_queue_depth', 'Jobs waiting to run (queued or waiting for a retry), by kind.', ['kind']),
  }
}

/** How a job ended: null when it went well. */
type End = { err: unknown } | null
interface Untold { job: ClaimedJob; log: Logger; end: End; at: number }

export function startWorker(options: WorkerOptions): WorkerHandle {
  const { logger, lifecycle, db } = options
  const registry = options.registry ?? defaultJobRegistry
  const now = options.now ?? (() => new Date())
  /** The database's time and when it was asked for, by the clock that only counts how long this program runs: that one never jumps. */
  const asked = { time: 0, at: -Infinity }
  const { pollMs, concurrency, lockSeconds } = options.jobs
  const workerId = options.workerId ?? `${hostname().slice(0, 60)}:${process.pid}:${randomBytes(3).toString('hex')}`
  const metrics = createJobMetrics(options.metrics ?? new MetricsRegistry())
  const queue: JobQueue = options.queue ?? createJobQueue(db)
  for (const [kind, def] of registry.entries()) if (def.schedule) queue.schedule({ kind, everySeconds: def.schedule.everySeconds, payload: def.schedule.payload })
  const lastScheduled = new Map<string, string>()
  const shared = new Map<JobPlaces, string[]>()
  const unshared: string[] = []
  for (const [kind, def] of registry.entries()) {
    if (def.places) shared.set(def.places, [...(shared.get(def.places) ?? []), kind])
    else unshared.push(kind)
  }

  const beatMs = Math.max(500, (lockSeconds * 1000) / 3)
  const running = new Map<string, Promise<void>>()
  /** What runs here, whose it is and since when. */
  const here = new Map<string, { orgId: string | null; places: JobPlaces | undefined; since: number }>()
  let toldOfSlow = -Infinity
  const ran = createRanJobs()
  /** Jobs running now in each kind of shared places. */
  const taken = new Map<JobPlaces, number>()
  /** Since when something of these places waits that no look came to, because the lines before it took every place. */
  const passedOver = new Map<JobPlaces, number>()
  /** The claim in which the kinds of these places got something last. */
  const gotLast = new Map<JobPlaces | null, number>()
  let claims = 0
  let stopping = false
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let pollAt = 0
  let ticking = false
  /** A job finished while a poll was going on, which may have asked for less than is free now. */
  let freed = false
  /** The last look got as many jobs as it had places for: others wait. */
  let others = false
  const soon = () => Math.min(pollMs, others ? NEXT_MS : SOON_MS)
  let failures = 0
  let lastFailureLog = 0
  /** Jobs that ended here while the database could not be told. They are not given back, because they ran. */
  const untold = new Map<string, Untold>()

  const schedulePoll = (delayMs: number) => {
    if (stopping) return
    const at = performance.now() + delayMs
    if (pollTimer) {
      // a job that ends never puts off the look that the one before it asked for: eight quick ones would leave their places empty until the last
      if (at >= pollAt) return
      clearTimeout(pollTimer)
    }
    pollAt = at
    pollTimer = setTimeout(() => void poll(), delayMs)
  }

  /** A recurring job is due once in a period of the database's clock: with a clock of its own that jumped ahead, a worker would take the periods to come (LST-4). */
  async function timeOfAll(): Promise<number> {
    if (options.now) return options.now().getTime()
    if (performance.now() - asked.at >= CLOCK_ASKED_MS) Object.assign(asked, { time: (await queue.now()).getTime(), at: performance.now() })
    return asked.time + performance.now() - asked.at
  }

  async function enqueueDue(): Promise<void> {
    const at = await timeOfAll()
    for (const s of queue.schedules) {
      const key = scheduleKey(s.kind, s.everySeconds, at)
      if (lastScheduled.get(s.kind) === key) continue
      const def = registry.get(s.kind)
      await queue.enqueue({ kind: s.kind, payload: s.payload ?? {}, dedupeKey: key, maxAttempts: def?.maxAttempts })
      lastScheduled.set(s.kind, key)
    }
  }

  async function poll(): Promise<void> {
    pollTimer = null
    if (stopping || ticking) return
    ticking = true
    freed = false
    others = false
    let next = pollMs
    try {
      if (failures > 0) {
        // the claim that failed may have taken jobs all the same: the database did it, and only its answer was lost
        const back = await queue.giveBack(workerId, [...running.keys(), ...untold.keys()])
        if (back > 0) logger.info('Jobs of a claim without an answer wait again', { event: 'worker_jobs_given_back', jobs: back })
      }
      await enqueueDue()
      // One claim takes at most half of the worker's places: the next one sees what those hold, so whoever queued a thousand
      // jobs first does not get every place of a worker that had nothing to do (jobs.ts of @nexgile/db: organisations take turns).
      const half = Math.ceil(concurrency / 2)
      /** A line has more than the worker had room for. A place that gets free meanwhile is its, at the next look, and not one for work that may wait. */
      let isFull = false
      const claim = async (kinds: string[], of: JobPlaces | null, places: number) => {
        const room = Math.max(0, concurrency - running.size)
        let free = Math.min(places, room)
        while (kinds.length > 0 && free > 0 && !stopping) {
          const ask = Math.min(free, half)
          const jobs = await queue.claim(workerId, kinds, ask, lockSeconds, ran.all(), kinds.filter((kind) => registry.get(kind)?.evenLocked))
          for (const job of jobs) startJob(job)
          if (jobs.length > 0) gotLast.set(of, ++claims)
          if (jobs.length < ask) return
          free -= ask
        }
        others ||= free === 0
        isFull ||= free === 0 && room <= places
      }
      // One question for all lines: each claim is several more, and with a dozen lines most of them found nothing, while places that had got free stood empty
      const due = shared.size > 0 && running.size < concurrency ? await queue.dueKinds() : null
      const waiting = (kinds: string[]) => (due ? kinds.filter((kind) => due.has(kind)) : kinds)
      const isFree = (places: JobPlaces) => Math.max(0, places.most(concurrency) - (taken.get(places) ?? 0))
      // null: the kinds without places of their own
      const rank = (places: JobPlaces | null) => (places === null || places.isInTurn ? 1 : places.isFirst && places.most(concurrency) < concurrency ? 0 : 2)
      const inOrder = [null, ...shared.keys()].sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? (gotLast.get(a) ?? 0) - (gotLast.get(b) ?? 0) : 0))
      if (due) {
        const later = [...shared.keys()].filter((places) => rank(places) === 2)
        for (const places of later) if (waiting(shared.get(places)!).length === 0) passedOver.delete(places)
        const late = [...passedOver].filter(([places, since]) => performance.now() - since >= LATER_MS && isFree(places) > 0).sort((a, b) => a[1] - b[1])[0]?.[0]
        if (late && later.reduce((sum, places) => sum + (taken.get(places) ?? 0), 0) < Math.floor(concurrency / 8)) {
          await claim(waiting(shared.get(late)!), late, 1)
          // those that wait for longer are before it now
          passedOver.set(late, performance.now() - LATER_MS)
        }
      }
      for (const places of inOrder) {
        const kinds = waiting(places ? shared.get(places)! : unshared)
        if (isFull && places && rank(places) === 2) {
          if (due && kinds.length > 0 && !passedOver.has(places)) passedOver.set(places, performance.now())
          continue
        }
        if (places) passedOver.delete(places)
        await claim(kinds, places, places ? isFree(places) : concurrency)
      }
      await claimBeside(inOrder, due, isFree)
      if (failures > 0) logger.info('Worker polls the database again', { event: 'worker_poll_recovered', failures })
      failures = 0
      await tellUntold()
      // Quick jobs are done before the claims are: whoever waited its full time then let them wait for nothing
      if (freed) next = soon()
    } catch (err) {
      failures += 1
      next = Math.min(MAX_POLL_BACKOFF_MS, pollMs * 2 ** Math.min(failures, 10))
      if (failures === 1 || Date.now() - lastFailureLog > MAX_POLL_BACKOFF_MS) {
        lastFailureLog = Date.now()
        logger.warn('Worker could not poll for jobs', { event: 'worker_poll_failed', failures, retry_ms: next, err })
      }
    } finally {
      ticking = false
      schedulePoll(next)
    }
  }

  /**
   * Places beside slow jobs, where those hold all that there are: half as many again at most, and none for an organisation that has several slow ones here.
   * `inOrder`: the lines in the order of this look; null are the kinds without places of their own.
   */
  async function claimBeside(inOrder: ReadonlyArray<JobPlaces | null>, known: ReadonlySet<string> | null, isFree: (places: JobPlaces) => number): Promise<void> {
    const at = performance.now()
    const slow = [...here.values()].filter(({ since }) => at - since >= SLOW_MS)
    const roomBeside = (most: number, held: number, slowOnes: number) => most + Math.min(slowOnes, Math.ceil(most / 2)) - held
    const room = () => roomBeside(concurrency, running.size, slow.length)
    if (slow.length === 0 || room() <= 0) return
    const due = known ?? (await queue.dueKinds())
    const slowOf = new Map<string, number>()
    for (const { orgId } of slow) if (orgId) slowOf.set(orgId, (slowOf.get(orgId) ?? 0) + 1)
    const without = [...slowOf].filter(([, jobs]) => jobs >= Math.ceil(concurrency / 4)).map(([orgId]) => orgId)
    let begun = 0
    for (const places of inOrder) {
      const kinds = (places ? shared.get(places)! : unshared).filter((kind) => due.has(kind))
      // where there is a place as always, this look has taken what was due
      if (kinds.length === 0 || (running.size < concurrency && (!places || isFree(places) > 0))) continue
      const ofLine = !places ? concurrency : places.isWaiting ? roomBeside(places.most(concurrency), taken.get(places) ?? 0, slow.filter((one) => one.places === places).length) : isFree(places)
      const free = Math.min(ofLine, room())
      if (free <= 0 || stopping) continue
      const jobs = await queue.claim(workerId, kinds, free, lockSeconds, ran.all(), kinds.filter((kind) => registry.get(kind)?.evenLocked), without)
      for (const job of jobs) startJob(job)
      begun += jobs.length
    }
    if (begun === 0 || at - toldOfSlow < TOLD_EVERY_MS) return
    toldOfSlow = at
    const [most] = [...slowOf].sort((a, b) => b[1] - a[1])
    logger.info('Slow jobs hold the places of this worker; other organisations go on beside them', { event: 'worker_beside_slow', jobs: slow.length, ...(most ? { org_id: most[0], jobs_of_org: most[1] } : {}) })
  }

  /** Throws while the database is away. */
  async function tell(job: ClaimedJob, log: Logger, end: End): Promise<void> {
    if (!end) {
      if (!(await queue.complete(job.id, workerId))) log.warn('Job finished after its lock passed to another worker', { event: 'job_lock_lost', attempt: job.attempt })
      return
    }
    const { err } = end
    const result = await queue.fail(job.id, workerId, err, retryOf(err))
    if (result?.status === 'dead') {
      metrics.dead.inc({ kind: job.kind })
      log.error('Job failed its last attempt', { event: 'job_dead', attempt: job.attempt, max_attempts: job.maxAttempts, err })
    } else if (result) {
      log.warn('Job failed; it will be retried', { event: 'job_failed', attempt: job.attempt, retry_at: result.runAt.toISOString(), err })
    }
  }

  /** What could not be told before. One that still cannot be told waits for the next look; after its lock another worker has the job. */
  async function tellUntold(): Promise<void> {
    for (const [id, { job, log, end, at }] of [...untold]) {
      if (performance.now() - at < lockSeconds * 1000) {
        try {
          await tell(job, log, end)
        } catch {
          return
        }
      }
      untold.delete(id)
    }
  }

  function startJob(job: ClaimedJob): void {
    untold.delete(job.id)
    const def = registry.get(job.kind)
    const log = logger.child({ job_id: job.id, kind: job.kind })
    metrics.claimed.inc({ kind: job.kind })
    const places = def?.places
    if (places) taken.set(places, (taken.get(places) ?? 0) + 1)
    const lost = new AbortController()
    let isOver = false
    let heartbeat: ReturnType<typeof setTimeout> | undefined
    const beatIn = (ms: number) => {
      heartbeat = setTimeout(async () => {
        const held = await queue.extendLock(job.id, workerId, lockSeconds).catch(() => null)
        if (isOver) return
        if (held === false) lost.abort(new Error('the job lock passed to another worker'))
        // while the database is away it asks often: the lock is short, and another worker takes the job as soon as it has passed
        else beatIn(held ? beatMs : Math.min(beatMs, 1_000))
      }, ms)
    }
    beatIn(beatMs)
    const since = performance.now()
    here.set(job.id, { orgId: job.orgId, places, since })
    const run = (async () => {
      let end: End = null
      try {
        if (!def) throw new Error(`no handler for job kind ${job.kind}`)
        await def.handler(job.payload, {
          jobId: job.id,
          kind: job.kind,
          orgId: job.orgId,
          attempt: job.attempt,
          maxAttempts: job.maxAttempts,
          log,
          signal: lost.signal,
          db,
          queue,
          now,
        })
      } catch (err) {
        metrics.failed.inc({ kind: job.kind })
        end = { err }
      }
      isOver = true
      clearTimeout(heartbeat)
      try {
        await tell(job, log, end)
      } catch (err) {
        untold.set(job.id, { job, log, end, at: performance.now() })
        log.warn('Could not record how the job ended; the database hears it when it answers again', { event: 'job_finish_failed', err })
      } finally {
        running.delete(job.id)
        here.delete(job.id)
        metrics.seconds.inc({ kind: job.kind }, (performance.now() - since) / 1000)
        ran.add(job)
        if (places) taken.set(places, (taken.get(places) ?? 1) - 1)
        // A free slot: look for more work soon instead of waiting for the next poll.
        if (ticking) freed = true
        else if (!stopping) schedulePoll(soon())
      }
    })()
    running.set(job.id, run)
  }

  async function sampleDepth(): Promise<void> {
    try {
      const depth = await queue.depth()
      for (const kind of new Set([...registry.names, ...Object.keys(depth)])) metrics.depth.set(depth[kind] ?? 0, { kind })
    } catch {
      // the next sample tries again; poll failures are logged by poll()
    }
  }
  const depthTimer = setInterval(() => void sampleDepth(), QUEUE_DEPTH_INTERVAL_MS)
  ;(depthTimer as { unref?: () => void }).unref?.()
  void sampleDepth()

  logger.info('Worker started', { event: 'worker_started', worker_id: workerId, kinds: registry.names, concurrency, poll_ms: pollMs, lock_seconds: lockSeconds })
  schedulePoll(0)

  // While the worker looks already, `freed` lets it look again soon: that look may have begun before the job was there
  const lookNow = () => {
    if (ticking) freed = true
    else schedulePoll(0)
  }
  const listening = Promise.resolve().then(() => db.listen(JOBS_SOON_CHANNEL, lookNow)).catch((err: unknown) => {
    logger.warn('Worker cannot listen for jobs that somebody waits for; it finds them at its next look', { event: 'worker_listen_failed', err })
    return null
  })

  let stopped: Promise<void> | null = null
  const handle: WorkerHandle = {
    get running() {
      return !stopping
    },
    workerId,
    get active() {
      return running.size
    },
    stop() {
      stopped ??= (async () => {
        stopping = true
        if (pollTimer) clearTimeout(pollTimer)
        clearInterval(depthTimer)
        void listening.then((subscription) => subscription?.unlisten()).catch(() => {})
        const waiting = running.size
        await Promise.allSettled([...running.values()])
        logger.info('Worker stopped', { event: 'worker_stopped', worker_id: workerId, jobs_finished_at_stop: waiting })
      })()
      return stopped
    },
  }
  lifecycle.onShutdown('worker', () => handle.stop())
  return handle
}
