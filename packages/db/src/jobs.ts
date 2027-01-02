/**
 * The job queue on the `jobs` table: at-least-once delivery, retries with backoff, `dead` after `max_attempts`.
 * Claiming uses `select … for update skip locked`, so concurrent workers never take the same row; a job whose lock
 * expired (its worker died) is claimed again with the next attempt. Payloads hold ids, never secrets.
 *
 * Organisations take turns: the next job is of the organisation with the fewest jobs running, and of its kinds the one
 * with the fewest running; only then the one due first. So the ten thousand jobs that an import of one organisation queues
 * hold up neither another organisation's jobs nor its own of another kind (an email, an agent that starts). Of the
 * jobs without an organisation, which serve all of them, each kind takes its turn like one.
 * A job of some milliseconds is over before the next claim could see it running: a worker says which jobs it has just run
 * (`ran`), and among those with equally many running the one with the fewest of them is next.
 */
import { redactSecretsInText } from '@nexgile/redaction'
import type { Db, Tx } from './db.ts'

export const MAX_PAYLOAD_BYTES = 64 * 1024
export const MAX_ERROR_LENGTH = 2000
export const DEFAULT_MAX_ATTEMPTS = 8
export const JOB_KIND = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/

/** EAS-4: how much later a job counts as come for each job of the same person that waited before it. */
export const TURN_SECONDS = 60

/** How many more due jobs a claim looks at than it takes: other workers may be taking the first of them at this moment. */
const SEEN_BY_OTHERS = 50

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'dead'

export interface EnqueueInput {
  kind: string
  payload: Record<string, unknown>
  orgId?: string | null
  runAt?: Date
  /** A second enqueue with the same key returns the existing job and adds nothing, also when that job runs or is over. */
  dedupeKey?: string
  /**
   * With a `dedupeKey`: the job has to see what this transaction writes. One of this key that has not begun does, since it begins only after
   * the commit then. One that runs has read already, and one that is over too: another is queued behind it, with `:2`, `:3`, … after its key.
   * For a key that stands for a time ("once a minute"), where something else may be asked for while the job of that minute is at work (#2506).
   */
  seesThis?: boolean
  maxAttempts?: number
  /**
   * EAS-4: how many jobs of the same person wait already. Each one makes this job wait like one that came `TURN_SECONDS` later, so
   * that whoever adds one file is served between the hundred of somebody else, and nobody waits for ever.
   */
  turn?: number
  /**
   * Somebody waits for it: the workers hear of it when the transaction commits (`JOBS_SOON_CHANNEL`), instead of finding it at their
   * next look, up to a second later. For a job that a person's press begins, not for the hundreds of a night.
   */
  isSoon?: boolean
}

/** Notified at the commit of a job with `isSoon`; the payload is its kind. */
export const JOBS_SOON_CHANNEL = 'jobs_soon'

export interface ClaimedJob {
  id: string
  orgId: string | null
  kind: string
  payload: Record<string, unknown>
  attempt: number
  maxAttempts: number
}

/** So many jobs of one kind and organisation a worker has just run. */
export interface JobsRan {
  orgId: string | null
  kind: string
  jobs: number
}

/** The organisation of the jobs that have none. */
const PLATFORM = '00000000-0000-0000-0000-000000000000'

export interface Schedule {
  kind: string
  everySeconds: number
  payload?: Record<string, unknown>
}

export interface FailResult {
  status: 'failed' | 'dead'
  attempts: number
  runAt: Date
}

/** Delay before the next attempt after `attempts` failed ones: min(2^attempts × 10 s, 1 h). */
export function backoffMs(attempts: number): number {
  return Math.min(2 ** Math.max(0, attempts) * 10_000, 3_600_000)
}

/** The dedupe key of a recurring job for the period that contains `nowMs`. */
export function scheduleKey(kind: string, everySeconds: number, nowMs: number): string {
  return `schedule:${kind}:${Math.floor(nowMs / 1000 / everySeconds)}`
}

/** Redacted, at most 2,000 characters. */
export function errorText(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  return redactSecretsInText(raw).slice(0, MAX_ERROR_LENGTH)
}

/** Checks an enqueue before any database call; throws naming the kind. */
export function checkEnqueue(input: EnqueueInput): void {
  if (!JOB_KIND.test(input.kind)) throw new TypeError(`job kind must look like "area.action": ${JSON.stringify(input.kind)}`)
  if (!input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) throw new TypeError(`job payload for "${input.kind}" must be an object`)
  const json = JSON.stringify(input.payload)
  if (Buffer.byteLength(json) > MAX_PAYLOAD_BYTES) throw new RangeError(`job payload for "${input.kind}" is over 64 KiB`)
  if (input.maxAttempts !== undefined && (!Number.isInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > 100)) {
    throw new RangeError('maxAttempts must be a whole number from 1 to 100')
  }
  if (input.isSoon && input.runAt) throw new TypeError(`job "${input.kind}" cannot be for now and for a later time`)
  if (input.seesThis && input.dedupeKey === undefined) throw new TypeError(`job "${input.kind}" has no key: each enqueue is a job of its own`)
  if (input.dedupeKey !== undefined && (typeof input.dedupeKey !== 'string' || input.dedupeKey.length < 1 || input.dedupeKey.length > 300)) {
    throw new TypeError('dedupeKey must be 1 to 300 characters')
  }
}

/** Two clocks that differ by less are right, and the way to the database takes its time. */
const CLOCKS_DIFFER_SECONDS = 5

/**
 * A time that this program worked out with its own clock, as the clock of the database would say it, which decides when a job is due. The clock of a
 * machine that jumps ahead and back again let every job of that while wait for as long as it was wrong (LST-4).
 */
const dueAt = (tx: Tx, at: Date) => {
  const own = new Date()
  return tx.fragment`(${at}::timestamptz - case when abs(extract(epoch from ${own}::timestamptz - clock_timestamp())) > ${CLOCKS_DIFFER_SECONDS}
    then ${own}::timestamptz - clock_timestamp() else interval '0' end)`
}

/**
 * Whether a waiting job's time has come: by the clock of the database, and by this program's own too, by which the job looks whether it has. A machine
 * that is behind by part of a second began the job for 14:05 at 14:04:59.9: it found that it was not time yet, and ended for good (#2506). A clock that
 * is wrong by more than `CLOCKS_DIFFER_SECONDS` does not count, and a job that was due when it was queued waits for no time. A program counts whole
 * milliseconds, the database parts of them.
 */
const isTime = (tx: Tx) => {
  const own = new Date()
  return tx.fragment`(run_at <= now() and (run_at <= created_at or run_at < ${own}::timestamptz + interval '1 millisecond' or ${own}::timestamptz < now() - make_interval(secs => ${CLOCKS_DIFFER_SECONDS})))`
}

async function insertJob(tx: Tx, input: EnqueueInput, orgId: string | null): Promise<string> {
  if (input.dedupeKey === undefined || !input.seesThis) return (await insertOne(tx, input, orgId)) ?? (await jobOfKey(tx, input))
  for (let n = 1; ; n++) {
    const dedupeKey = n === 1 ? input.dedupeKey : `${input.dedupeKey}:${n}`
    const id = (await insertOne(tx, { ...input, dedupeKey }, orgId)) ?? (await heldUntilCommit(tx, dedupeKey))
    if (id) return id
  }
}

async function jobOfKey(tx: Tx, { kind, dedupeKey }: EnqueueInput): Promise<string> {
  const existing = await tx.named('jobs.enqueue')`select id from jobs where dedupe_key = ${dedupeKey ?? null}`
  if (existing.length === 0) throw new Error(`job dedupe key of "${kind}" is taken by a job this transaction cannot see`)
  return existing[0]!.id as string
}

/** The job of this key if it has not begun: no worker takes it before this transaction is over. Several transactions may hold it at once. */
async function heldUntilCommit(tx: Tx, dedupeKey: string): Promise<string | null> {
  const rows = await tx.named('jobs.enqueue')`select id from jobs where dedupe_key = ${dedupeKey} and status in ('queued', 'failed') for key share skip locked`
  return (rows[0]?.id as string | undefined) ?? null
}

/** Null when a job has this key already. */
async function insertOne(tx: Tx, input: EnqueueInput, orgId: string | null): Promise<string | null> {
  const id = Bun.randomUUIDv7()
  const runAt = input.runAt ? dueAt(tx, input.runAt) : tx.fragment`now()`
  const rows = await tx.named('jobs.enqueue')`
    insert into jobs (id, org_id, kind, payload, run_at, max_attempts, dedupe_key, turn)
    values (${id}, ${orgId}, ${input.kind}, ${input.payload}::jsonb, least(${runAt}, case when ${input.isSoon === true}::boolean then now() end), ${input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS}, ${input.dedupeKey ?? null}, ${input.turn ?? 0})
    on conflict (dedupe_key) do nothing`
  // No RETURNING: a platform row (null org_id) is not visible to nexgile_app, and RETURNING would need it to be.
  if (rows.count !== 1) return null
  if (input.isSoon) await tx.named('jobs.enqueue')`select pg_notify(${JOBS_SOON_CHANNEL}, ${input.kind})`
  return id
}

export interface JobQueue {
  /** Add a job. With `tx` it is part of that transaction (it exists only if the change commits); `orgId` defaults to the transaction's. Returns the id. */
  enqueue(input: EnqueueInput, tx?: Tx & { orgId?: string }): Promise<string>
  /**
   * Lets a job of the transaction's organisation wait until `runAt` instead; false when it has begun already, or is over. Whoever does it again
   * and again before its time says with it that they are still there.
   */
  putOff(dedupeKey: string, runAt: Date, tx: Tx & { orgId: string }): Promise<boolean>
  /**
   * Whether one of these jobs is due and has not begun. It begins only after this transaction then, so it sees what the transaction writes: an event
   * of the same thing needs no job of its own.
   */
  isDue(dedupeKeys: readonly string[], tx: Tx & { orgId: string }): Promise<boolean>
  /** What these jobs were for is done: those that have not begun are over. Returns how many. */
  settle(dedupeKeys: readonly string[], tx: Tx & { orgId: string }): Promise<number>
  /** Register a recurring job; `enqueueDue` adds it once per period across all instances. */
  schedule(schedule: Schedule): void
  readonly schedules: readonly Schedule[]
  /** Enqueue every scheduled kind due in the period that contains `now`; without it, the time of the database. */
  enqueueDue(now?: Date): Promise<void>
  /** The time by the clock of the database, which decides when a job is due. */
  now(): Promise<Date>
  /** Of which kinds a job is due, or one whose worker died: a worker with many lines asks once, and claims only where something waits. */
  dueKinds(): Promise<ReadonlySet<string>>
  /** Take up to `limit` due jobs of these kinds; marks them running with a lock of `lockSeconds`. None of the organisations in `without`. */
  claim(workerId: string, kinds: readonly string[], limit: number, lockSeconds: number, ran?: readonly JobsRan[], evenLocked?: readonly string[], without?: readonly string[]): Promise<ClaimedJob[]>
  /** Push the lock of a running job `lockSeconds` forward (a heartbeat); false when this worker no longer holds it. */
  extendLock(id: string, workerId: string, lockSeconds: number): Promise<boolean>
  /**
   * Puts back what this worker holds without knowing it: the claim was made, but its answer never came (the database was away, and
   * answered nobody any more). Without this such a job waits until its lock passes. `known` are the jobs that the worker knows of; that
   * attempt did not begin, so it does not count. Returns how many.
   */
  giveBack(workerId: string, known: readonly string[]): Promise<number>
  /** Mark done; false when this worker no longer holds the job (its lock expired and another took it). */
  complete(id: string, workerId: string): Promise<boolean>
  /**
   * Retry later with backoff, or `dead` after the last attempt; null when this worker no longer holds the job. With
   * `retryAt` the next attempt waits until then instead (a rate limit's reset time, PLT-05), at most 24 hours ahead.
   * With `isNotCounted` this attempt was none, because the job itself was not the reason (a full disk): it is tried again
   * until it is a day old, and from then on its attempts count.
   */
  fail(id: string, workerId: string, error: unknown, opts?: { retryAt?: Date; isNotCounted?: boolean }): Promise<FailResult | null>
  /**
   * Delete `done` and `dead` jobs that finished before `before`. Returns how many. `ticks`: of these kinds, which the clock queues every few
   * seconds or minutes, those that went well go earlier. Their period must be over by then, or the clock would queue it a second time.
   */
  deleteFinished(before: Date, ticks?: { kinds: readonly string[]; before: Date }): Promise<number>
  /** Queued and failed (waiting for a retry) jobs by kind. */
  depth(): Promise<Record<string, number>>
}

export function createJobQueue(db: Db): JobQueue {
  const schedules: Schedule[] = []
  const queue: JobQueue = {
    schedules,
    async enqueue(input, tx) {
      checkEnqueue(input)
      const orgId = input.orgId ?? tx?.orgId ?? null
      if (tx) {
        if (tx.orgId !== undefined && orgId !== tx.orgId) throw new Error(`job "${input.kind}": orgId must be the transaction's organisation`)
        return insertJob(tx, input, orgId)
      }
      if (orgId) return db.withOrg(orgId, (t) => insertJob(t, input, orgId), { name: 'jobs.enqueue' })
      // A platform job (no organisation) is invisible to nexgile_app, so its dedupe lookup needs the system role.
      return db.system('jobs.claim', (t) => insertJob(t, input, null), { name: 'jobs.enqueue' })
    },
    async putOff(dedupeKey, runAt, tx) {
      const rows = await tx.named('jobs.put_off')`update jobs set run_at = ${dueAt(tx, runAt)} where dedupe_key = ${dedupeKey} and org_id = ${tx.orgId} and status in ('queued', 'failed') returning id`
      return rows.length > 0
    },
    async isDue(dedupeKeys, tx) {
      if (dedupeKeys.length === 0) return false
      // one that a worker takes at this moment may have looked already
      const rows = await tx.named('jobs.is_due')`
        select id from jobs where dedupe_key = any(${[...dedupeKeys]}::text[]) and org_id = ${tx.orgId} and status = 'queued' and run_at <= now()
        limit 1 for update skip locked`
      return rows.length > 0
    },
    async settle(dedupeKeys, tx) {
      if (dedupeKeys.length === 0) return 0
      const rows = await tx.named('jobs.settle')`
        update jobs set status = 'done', finished_at = now() where id in (
          select id from jobs where dedupe_key = any(${[...dedupeKeys]}::text[]) and org_id = ${tx.orgId} and status = 'queued' for update skip locked)
        returning id`
      return rows.length
    },
    schedule(s) {
      if (!JOB_KIND.test(s.kind)) throw new TypeError(`job kind must look like "area.action": ${s.kind}`)
      if (!Number.isInteger(s.everySeconds) || s.everySeconds < 1) throw new RangeError('everySeconds must be a whole number of at least 1')
      if (schedules.some((x) => x.kind === s.kind)) throw new Error(`job kind scheduled twice: ${s.kind}`)
      schedules.push(s)
    },
    async enqueueDue(now) {
      const at = (now ?? (await queue.now())).getTime()
      for (const s of schedules) await queue.enqueue({ kind: s.kind, payload: s.payload ?? {}, dedupeKey: scheduleKey(s.kind, s.everySeconds, at) })
    },
    async now() {
      const [row] = await db.system('jobs.claim', (tx) => tx.sql<{ at: Date }>`select clock_timestamp() as at`, { name: 'jobs.now' })
      return new Date(row!.at)
    },
    async dueKinds() {
      const rows = await db.system(
        'jobs.claim',
        (tx) => tx.sql<{ kind: string }>`
          select kind from jobs where (status in ('queued', 'failed') and ${isTime(tx)}) or (status = 'running' and locked_until < now()) group by kind`,
        { name: 'jobs.due_kinds', isOneQuestion: true },
      )
      return new Set(rows.map((r) => r.kind))
    },
    async claim(workerId, kinds, limit, lockSeconds, ran = [], evenLocked = [], without = []) {
      if (kinds.length === 0 || limit < 1) return []
      return db.system(
        'jobs.claim',
        async (tx) => {
          // A job whose lock expired after its last attempt is dead: its worker died every time.
          await tx.sql`
            update jobs set status = 'dead', finished_at = now(), locked_by = null, locked_until = null,
              last_error = coalesce(last_error, 'the worker stopped while running the last attempt')
            where status = 'running' and locked_until < now() and attempts >= max_attempts`
          const rows = await tx.sql`
            with held as materialized (
              select coalesce(org_id, ${PLATFORM}::uuid) as org, kind, count(*) as jobs from jobs
              where status = 'running' and locked_until >= now() group by 1, 2),
            held_by_org as (select org, sum(jobs) as jobs from held group by org),
            ran as materialized (
              select org, kind, sum(jobs) as jobs
              from unnest(${ran.map((one) => one.orgId ?? PLATFORM)}::uuid[], ${ran.map((one) => one.kind)}::text[], ${ran.map((one) => one.jobs)}::int[]) as r (org, kind, jobs) group by 1, 2),
            ran_by_org as (select org, sum(jobs) as jobs from ran group by org),
            -- no lock yet: a sort of what is due that keeps only the first few is cheap, however many jobs wait
            due as (
              select j.id, j.run_at + j.turn * make_interval(secs => ${TURN_SECONDS}) as its_turn,
                coalesce(case when j.org = ${PLATFORM}::uuid then k.jobs else o.jobs end, 0) as of_org, coalesce(k.jobs, 0) as of_kind,
                coalesce(case when j.org = ${PLATFORM}::uuid then rk.jobs else ro.jobs end, 0) as ran_of_org, coalesce(rk.jobs, 0) as ran_of_kind
              from (select id, run_at, turn, kind, coalesce(org_id, ${PLATFORM}::uuid) as org from jobs
                    where kind in ${tx.sql([...kinds])}
                      and (org_id is null or org_id <> all(${[...without]}::uuid[]))
                      -- CTL-9: whose own key was taken away, its work waits as it is until the key is back
                      and (not exists (select 1 from organizations where key_locked_at is not null) or kind = any(${[...evenLocked]}::text[])
                        or coalesce(org_id::text, payload->>'org_id', payload->>'orgId', '') not in (select id::text from organizations where key_locked_at is not null))
                      and ((status in ('queued', 'failed') and ${isTime(tx)}) or (status = 'running' and locked_until < now()))) j
              left join held_by_org o on o.org = j.org
              left join held k on k.org = j.org and k.kind = j.kind
              left join ran_by_org ro on ro.org = j.org
              left join ran rk on rk.org = j.org and rk.kind = j.kind
              order by of_org, ran_of_org, of_kind, ran_of_kind, its_turn, j.id
              limit ${limit + SEEN_BY_OTHERS}),
            picked as (
              select j.id from jobs j join due on due.id = j.id
              where (j.status in ('queued', 'failed') and ${isTime(tx)}) or (j.status = 'running' and j.locked_until < now())
              order by due.of_org, due.ran_of_org, due.of_kind, due.ran_of_kind, due.its_turn, due.id
              limit ${limit}
              for update of j skip locked),
            claimed as (
              update jobs j set status = 'running', attempts = j.attempts + 1, locked_by = ${workerId},
                locked_until = now() + make_interval(secs => ${lockSeconds})
              from picked where j.id = picked.id
              returning j.id, j.org_id, j.kind, j.payload, j.attempts, j.max_attempts, j.run_at)
            select * from claimed order by run_at, id`
          return rows.map((r) => ({
            id: r.id as string,
            orgId: (r.org_id as string | null) ?? null,
            kind: r.kind as string,
            payload: (r.payload as Record<string, unknown>) ?? {},
            attempt: r.attempts as number,
            maxAttempts: r.max_attempts as number,
          }))
        },
        { name: 'jobs.claim' },
      )
    },
    async extendLock(id, workerId, lockSeconds) {
      const rows = await db.system(
        'jobs.claim',
        (tx) => tx.sql`
          update jobs set locked_until = now() + make_interval(secs => ${lockSeconds})
          where id = ${id} and locked_by = ${workerId} and status = 'running'
          returning id`,
        { name: 'jobs.extend_lock' },
      )
      return rows.length > 0
    },
    async giveBack(workerId, known) {
      const rows = await db.system(
        'jobs.claim',
        (tx) => tx.sql`
          update jobs set status = 'queued', attempts = greatest(attempts - 1, 0), locked_by = null, locked_until = null
          where status = 'running' and locked_by = ${workerId} and id <> all(${`{${known.join(',')}}`}::uuid[])
          returning id`,
        { name: 'jobs.give_back' },
      )
      return rows.length
    },
    async complete(id, workerId) {
      const rows = await db.system(
        'jobs.claim',
        (tx) => tx.sql`
          update jobs set status = 'done', finished_at = now(), locked_by = null, locked_until = null
          where id = ${id} and locked_by = ${workerId} and status = 'running'
          returning id`,
        { name: 'jobs.complete' },
      )
      return rows.length > 0
    },
    async fail(id, workerId, error, opts) {
      const text = errorText(error)
      const retryAt = opts?.retryAt && Number.isFinite(opts.retryAt.getTime()) ? opts.retryAt : null
      const rows = await db.system(
        'jobs.claim',
        (tx) => {
          const isFree = tx.fragment`(${opts?.isNotCounted ?? false}::boolean and created_at > now() - interval '1 day')`
          const isLast = tx.fragment`(attempts >= max_attempts and not ${isFree})`
          return tx.sql`
          update jobs set
            attempts = attempts - case when ${isFree} then 1 else 0 end,
            status = case when ${isLast} then 'dead' else 'failed' end,
            run_at = case when ${isLast} then run_at
                          when ${retryAt !== null} then least(greatest(${retryAt ? dueAt(tx, retryAt) : tx.fragment`now()`}, now()), now() + interval '24 hours')
                          else now() + make_interval(secs => least(power(2, attempts) * 10, 3600)) end,
            finished_at = case when ${isLast} then now() else null end,
            last_error = ${text}, locked_by = null, locked_until = null
          where id = ${id} and locked_by = ${workerId} and status = 'running'
          returning status, attempts, run_at`
        },
        { name: 'jobs.fail' },
      )
      const r = rows[0]
      return r ? { status: r.status as 'failed' | 'dead', attempts: r.attempts as number, runAt: new Date(r.run_at as string) } : null
    },
    async deleteFinished(before, ticks = { kinds: [], before }) {
      const rows = await db.system(
        'retention.sweep',
        (tx) => tx.sql`
          delete from jobs where status in ('done', 'dead') and finished_at < greatest(${before}::timestamptz, ${ticks.before}::timestamptz)
            and (finished_at < ${before} or (status = 'done' and kind = any(${ticks.kinds}::text[]) and dedupe_key like 'schedule:%'))
          returning id`,
        { name: 'jobs.retention' },
      )
      return rows.length
    },
    async depth() {
      const rows = await db.system(
        'jobs.claim',
        (tx) => tx.sql`select kind, count(*)::int as n from jobs where status in ('queued', 'failed') group by kind`,
        { name: 'jobs.depth' },
      )
      return Object.fromEntries(rows.map((r) => [r.kind as string, r.n as number]))
    },
  }
  return queue
}
