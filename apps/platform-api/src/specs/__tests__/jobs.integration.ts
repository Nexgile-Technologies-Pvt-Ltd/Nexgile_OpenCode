/**
 * The specs jobs on PostgreSQL (SPC-01 steps 5 and M3): `onSpecsActivity` subscribers get one job per matching
 * activity row, enqueued in the change's transaction (a rolled-back change enqueues nothing); the job reads the row
 * inside the organisation and calls the handler, which a failure retries; and the daily purge deletes specs deleted
 * and projects archived more than 30 days ago, with their documents, versions and activity, and nothing else.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { startWorker } from '../../jobs/worker.ts'
import { Lifecycle } from '../../lifecycle.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { onSpecsActivity, specsActivityJobKind, type SpecsActivityEntry } from '../activity.ts'
import { purgeSpecs, registerSpecsJobs, SPECS_PURGE_EVERY_SECONDS, SPECS_PURGE_JOB } from '../jobs.ts'
import { createProjectDoc, deleteProjectDoc } from '../project-docs.ts'
import { archiveProject, createProject, createSpec, deleteSpec, restoreSpec, updateSpec, type SpecsContext } from '../store.ts'
import { createSpecsFixture, type SpecsFixture } from './fixtures.ts'

const DAY = 86_400_000

let t: PlatformTestDb
let f: SpecsFixture
let queue: JobQueue
const registry = new JobRegistry()
const seen: SpecsActivityEntry[] = []
let failNext = 0
const counted: string[] = []
const unsubscribe: Array<() => void> = []

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  queue = createJobQueue(t.db)
  unsubscribe.push(
    onSpecsActivity('test-specs.created', ['specs.spec.created', 'specs.spec.restored'], async (entry) => {
      if (failNext > 0) {
        failNext--
        throw new Error('the subscriber failed on purpose')
      }
      seen.push(entry)
    }),
    onSpecsActivity('test-specs.members', ['specs.member.added'], async () => {}),
  )
  registerSpecsJobs(registry)
})
afterAll(async () => {
  for (const u of unsubscribe) u()
  await t?.drop()
})

const ctxWith = (now: () => number = Date.now): SpecsContext => ({ ...f.ctx, now, onActivityJob: (name) => void counted.push(name) })

async function jobsOf(kind: string) {
  return (await t.admin`select id, org_id, payload, dedupe_key, status, attempts from jobs where kind = ${kind} order by created_at, id`) as Array<{
    id: string
    org_id: string
    payload: { activityId: string }
    dedupe_key: string
    status: string
    attempts: number
  }>
}

/** Claim the queued jobs of `kind` and run them as the worker would; returns each run's error (null when it passed). */
async function runJobs(kind: string, log = createCapturingLogger({ env: 'test', version: 'test' })) {
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('test-worker', [kind], 50, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'test-worker')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'test-worker', err)
      out.push(err as Error)
    }
  }
  return { out, log }
}

describe('onSpecsActivity jobs', () => {
  const kind = specsActivityJobKind('test-specs.created')

  test('registerSpecsJobs registers each subscriber kind (hyphens written _) and the daily purge', () => {
    expect(kind).toBe('specs.activity.test_specs.created')
    expect(registry.names).toEqual(expect.arrayContaining([kind, 'specs.activity.test_specs.members', SPECS_PURGE_JOB]))
    expect(registry.get(SPECS_PURGE_JOB)?.schedule).toEqual({ everySeconds: SPECS_PURGE_EVERY_SECONDS })
    expect(SPECS_PURGE_EVERY_SECONDS).toBe(86_400)
    // a subscriber registered later joins the registry too
    const late = onSpecsActivity('test-specs.late', ['specs.spec.deleted'], async () => {})
    unsubscribe.push(late)
    expect(registry.has('specs.activity.test_specs.late')).toBe(true)
  })

  test('a change enqueues one job per matching subscriber in its transaction, with the dedupe key; others get none', async () => {
    counted.length = 0
    const created = await f.inA((tx) => createSpec(tx, ctxWith(), f.people.owner, f.project.id, { name: 'Jobs one', type: 'feature' }), f.people.owner.userId)
    const jobs = await jobsOf(kind)
    expect(jobs).toHaveLength(1)
    const [activity] = (await t.admin`select id::text as id from spec_activity where object_id = ${created.spec.id} and verb = 'specs.spec.created'`) as Array<{ id: string }>
    expect(jobs[0]).toMatchObject({ org_id: f.orgA.id, payload: { activityId: activity?.id }, dedupe_key: `specs-activity:test-specs.created:${activity?.id}`, status: 'queued' })
    expect(await jobsOf('specs.activity.test_specs.members')).toHaveLength(0)
    expect(counted).toEqual(['test-specs.created'])
  })

  test('a rolled-back change enqueues nothing and writes no activity', async () => {
    const before = (await jobsOf(kind)).length
    await expect(
      f.inA(async (tx) => {
        await createSpec(tx, ctxWith(), f.people.owner, f.project.id, { name: 'Jobs rolled back', type: 'feature' })
        throw new Error('roll back')
      }, f.people.owner.userId),
    ).rejects.toThrow('roll back')
    expect(await jobsOf(kind)).toHaveLength(before)
    expect(await t.admin`select 1 from specs where slug = 'jobs-rolled-back'`).toHaveLength(0)
  })

  test('the job reads the row inside the organisation and calls the handler with it', async () => {
    seen.length = 0
    const { out } = await runJobs(kind)
    expect(out).toEqual([null])
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ orgId: f.orgA.id, projectId: f.project.id, verb: 'specs.spec.created', objectType: 'spec', source: 'person', actorUserId: f.people.owner.userId, chainDepth: 0 })
    expect(seen[0]?.data).toMatchObject({ type: 'feature', documents: 3 })
    expect((await jobsOf(kind)).map((j) => j.status)).toEqual(['done'])
  })

  test('a handler that throws fails the job (retried with backoff), logged with subscriber, activity id and attempt', async () => {
    seen.length = 0
    await f.inA((tx) => createSpec(tx, ctxWith(), f.people.owner, f.project.id, { name: 'Jobs two', type: 'bugfix' }), f.people.owner.userId)
    failNext = 1
    const first = await runJobs(kind)
    expect(first.out.map((e) => e?.message)).toEqual(['the subscriber failed on purpose'])
    const failed = (await jobsOf(kind)).at(-1)
    expect(failed).toMatchObject({ status: 'failed', attempts: 1 })
    const line = first.log.entries().find((e) => e.event === 'specs.activity.handler_failed')
    expect(line).toMatchObject({ subscriber: 'test-specs.created', activity_id: failed?.payload.activityId, attempt: 1 })
    // the retry (due at once here) passes
    await t.admin`update jobs set run_at = now() where id = ${failed?.id}`
    const second = await runJobs(kind)
    expect(second.out).toEqual([null])
    expect(seen.map((e) => e.data.type)).toEqual(['bugfix'])
  })

  test('a job whose activity row is gone ends without calling the handler; a payload without an activity id fails', async () => {
    seen.length = 0
    await queue.enqueue({ kind, orgId: f.orgA.id, payload: { activityId: '999999999' } })
    const gone = await runJobs(kind)
    expect(gone.out).toEqual([null])
    expect(seen).toHaveLength(0)
    expect(gone.log.entries().find((e) => e.event === 'specs.activity.row_gone')).toMatchObject({ subscriber: 'test-specs.created', activity_id: '999999999' })
    await queue.enqueue({ kind, orgId: f.orgA.id, payload: {} })
    const bad = await runJobs(kind)
    expect(bad.out.map((e) => e?.message)).toEqual([`${kind} needs the job's organisation and payload.activityId`])
  })
})

describe('onSpecsActivity jobs in the worker', () => {
  test('a handler that keeps throwing is retried until the job is dead (jobs_dead_total); the change stays', async () => {
    const calls: string[] = []
    const registry = new JobRegistry()
    const off = onSpecsActivity('test-specs.always-fails', ['specs.spec.updated'], async (entry) => {
      calls.push(entry.id)
      throw new Error('always fails')
    })
    unsubscribe.push(off)
    registerSpecsJobs(registry)
    const kind = specsActivityJobKind('test-specs.always-fails')
    const created = await f.inA((tx) => createSpec(tx, ctxWith(), f.people.owner, f.project.id, { name: 'Jobs dead', type: 'feature' }), f.people.owner.userId)
    await f.inA((tx) => updateSpec(tx, ctxWith(), f.people.owner, created.spec.id, { title: 'Jobs dead, renamed' }), f.people.owner.userId)
    const [job] = await jobsOf(kind)
    expect(job).toBeDefined()
    // three attempts instead of eight, and each retry brought forward instead of waiting for the backoff
    await t.admin`update jobs set max_attempts = 3 where id = ${job?.id}`
    const metrics = new MetricsRegistry()
    const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
    const worker = startWorker({ logger, lifecycle: new Lifecycle(), db: t.db, jobs: { pollMs: 20, concurrency: 1, lockSeconds: 30 }, registry, metrics })
    try {
      const deadline = Date.now() + 15_000
      let row: { status: string; attempts: number } | undefined
      while (Date.now() < deadline) {
        ;[row] = (await t.admin`select status, attempts from jobs where id = ${job?.id}`) as Array<{ status: string; attempts: number }>
        if (row?.status === 'dead') break
        if (row?.status === 'failed') await t.admin`update jobs set run_at = now() where id = ${job?.id} and status = 'failed'`
        await Bun.sleep(20)
      }
      expect(row).toEqual({ status: 'dead', attempts: 3 })
    } finally {
      await worker.stop()
    }
    expect(calls).toHaveLength(3)
    expect(metrics.render()).toContain(`jobs_dead_total{kind="${kind}"} 1`)
    // the change that caused it is committed
    expect(((await t.admin`select title from specs where id = ${created.spec.id}`) as Array<{ title: string }>)[0]?.title).toBe('Jobs dead, renamed')
  }, 30_000)
})

describe('specs.purge', () => {
  const count = async (table: string, column: string, id: string) =>
    ((await t.admin.unsafe(`select count(*)::int as n from ${table} where ${column} = $1`, [id])) as Array<{ n: number }>)[0]?.n ?? 0

  test('deletes specs deleted and projects archived more than 30 days ago, with their rows; nothing else', async () => {
    const now = Date.now()
    const at = (days: number) => () => now - days * DAY
    const owner = f.people.owner
    // project P: spec old (deleted 31 days ago), spec recent (deleted 29 days ago), spec live
    const p = await f.inA((tx) => createProject(tx, ctxWith(), owner, { name: 'Purge', key: `PG${Date.now().toString(36).slice(-3).toUpperCase()}`.slice(0, 6), visibility: 'private' }), owner.userId)
    const make = (name: string) => f.inA((tx) => createSpec(tx, ctxWith(), owner, p.id, { name, type: 'feature' }), owner.userId)
    const old = await make('Old')
    const recent = await make('Recent')
    const live = await make('Live')
    await f.inA((tx) => deleteSpec(tx, ctxWith(at(31)), owner, old.spec.id), owner.userId)
    await f.inA((tx) => deleteSpec(tx, ctxWith(at(29)), owner, recent.spec.id), owner.userId)
    // SPC-08: steering documents of P deleted 31 and 29 days ago, and one not deleted
    const doc = (name: string) => f.inA((tx) => createProjectDoc(tx, ctxWith(), owner, p.id, { kind: 'steering', name, title: name }), owner.userId)
    const [oldDoc, recentDoc, liveDoc] = [await doc('old-doc'), await doc('recent-doc'), await doc('live-doc')]
    await f.inA((tx) => deleteProjectDoc(tx, ctxWith(at(31)), owner, oldDoc.id), owner.userId)
    await f.inA((tx) => deleteProjectDoc(tx, ctxWith(at(29)), owner, recentDoc.id), owner.userId)
    // project Q archived 31 days ago, project R 29 days ago
    const q = await f.inA((tx) => createProject(tx, ctxWith(), owner, { name: 'Archived long ago', key: `QA${Date.now().toString(36).slice(-3).toUpperCase()}`.slice(0, 6), visibility: 'private' }), owner.userId)
    const qSpec = await f.inA((tx) => createSpec(tx, ctxWith(), owner, q.id, { name: 'In Q', type: 'feature' }), owner.userId)
    await f.inA((tx) => archiveProject(tx, ctxWith(at(31)), owner, q.id), owner.userId)
    const r = await f.inA((tx) => createProject(tx, ctxWith(), owner, { name: 'Archived lately', key: `RA${Date.now().toString(36).slice(-3).toUpperCase()}`.slice(0, 6), visibility: 'private' }), owner.userId)
    await f.inA((tx) => archiveProject(tx, ctxWith(at(29)), owner, r.id), owner.userId)
    const oldDocs = old.documents.map((d) => d.id)
    expect(await count('spec_activity', 'spec_id', old.spec.id)).toBe(2) // created, deleted
    expect(await count('spec_document_versions', 'document_id', oldDocs[0] as string)).toBe(1)

    const purged = await purgeSpecs(t.db, now, { batch: 1 })
    expect(purged.specs).toBeGreaterThanOrEqual(1)
    expect(purged.projects).toBeGreaterThanOrEqual(1)
    expect(purged.documents).toBeGreaterThanOrEqual(1)
    // the steering document deleted 31 days ago is gone with its versions; the others stay
    expect(await count('spec_documents', 'id', oldDoc.id)).toBe(0)
    expect(await count('spec_document_versions', 'document_id', oldDoc.id)).toBe(0)
    expect(await count('spec_documents', 'id', recentDoc.id)).toBe(1)
    expect(await count('spec_documents', 'id', liveDoc.id)).toBe(1)
    // the old spec, its documents, versions and activity are gone
    expect(await count('specs', 'id', old.spec.id)).toBe(0)
    for (const d of oldDocs) {
      expect(await count('spec_documents', 'id', d)).toBe(0)
      expect(await count('spec_document_versions', 'document_id', d)).toBe(0)
    }
    expect(await count('spec_activity', 'spec_id', old.spec.id)).toBe(0)
    // the recently deleted and the live spec, and project P's own activity, stay
    expect(await count('specs', 'id', recent.spec.id)).toBe(1)
    expect(await count('specs', 'id', live.spec.id)).toBe(1)
    expect(await count('spec_documents', 'spec_id', live.spec.id)).toBe(3)
    expect(await count('spec_activity', 'spec_id', live.spec.id)).toBe(1)
    expect((await t.admin`select verb from spec_activity where project_id = ${p.id} and spec_id is null and verb not like 'specs.project_document.%'`).map((x: { verb: string }) => x.verb)).toEqual(['specs.project.created'])
    // project Q is gone with its members, spec, documents and activity; R stays
    expect(await count('spec_projects', 'id', q.id)).toBe(0)
    expect(await count('spec_project_members', 'project_id', q.id)).toBe(0)
    expect(await count('specs', 'id', qSpec.spec.id)).toBe(0)
    expect(await count('spec_documents', 'project_id', q.id)).toBe(0)
    expect(await count('spec_activity', 'project_id', q.id)).toBe(0)
    expect(await count('spec_projects', 'id', r.id)).toBe(1)
    // the fixture's project and spec are untouched
    expect(await count('specs', 'id', f.spec.id)).toBe(1)
    // a restore of the purged spec answers 404; of the recent one it works
    const refused = await f.inA((tx) => restoreSpec(tx, ctxWith(), owner, old.spec.id), owner.userId).catch((err: unknown) => err)
    expect(refused instanceof ApiError && refused.code).toBe('not_found')
    expect((await f.inA((tx) => restoreSpec(tx, ctxWith(), owner, recent.spec.id), owner.userId)).deletedAt).toBeNull()
    // a second purge finds nothing more
    expect(await purgeSpecs(t.db, now)).toEqual({ specs: 0, projects: 0, documents: 0, kept: 0, failed: [] })
  })

  test('the job runs the purge and logs the counts', async () => {
    const { out, log } = await (async () => {
      await queue.enqueue({ kind: SPECS_PURGE_JOB, payload: {} })
      return runJobs(SPECS_PURGE_JOB)
    })()
    expect(out).toEqual([null])
    expect(log.entries().find((e) => e.event === 'specs.purge')).toMatchObject({ specs_deleted: 0, projects_deleted: 0 })
  })
})
