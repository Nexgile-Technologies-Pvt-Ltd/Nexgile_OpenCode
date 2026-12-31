/**
 * SPC-14's index on PostgreSQL (M1): chunks written after each revision and each comment or work item change,
 * removed in the deleting transaction, brought back after a restore, caught up by `specs.search.verify`, rebuilt by
 * the reindex (twice: the same rows; stopped: resumed), and the issue's timings for the index (lag after 50
 * revisions; a one-paragraph change to a 200 KB document). Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { cpus } from 'node:os'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { startWorker } from '../../../jobs/worker.ts'
import { Lifecycle } from '../../../lifecycle.ts'
import { createCapturingLogger, createLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, restoreSpec, type SpecsContext } from '../../store.ts'
import { SEARCH_CHUNK_CHARS } from '../chunking.ts'
import { SEARCH_HANDLER, startSearchIndex } from '../index.ts'
import { indexDocument, indexThread, wrote } from '../indexer.ts'
import { registerSearchJobs, SEARCH_VERIFY_JOB, verifyFrom, verifySearchIndex } from '../jobs.ts'
import { reindexSearch, type ReindexCursor } from '../reindex.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let queue: JobQueue
let owner: Person
let stopIndex: () => void
let failActivity = false
const registry = new JobRegistry()
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })
const KIND = specsActivityJobKind(SEARCH_HANDLER)
const org = () => `/api/v1/orgs/${A}`
const machine = `${cpus()[0]?.model ?? 'unknown CPU'}, ${cpus().length} cores`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'srch')
  A = c.orgA.id
  owner = c.members.A.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  stopIndex = startSearchIndex({
    db: w.t.db,
    logger: quiet,
    beforeActivityWrite: () => {
      if (failActivity) throw new Error('the indexer failed on purpose')
    },
  })
  registerSpecsActivityJobs(registry)
}, 120_000)

afterAll(async () => {
  stopIndex?.()
  await w?.close()
})

beforeEach(() => {
  w.clock.now += 3_601_000
})

let n = 0

interface Made {
  projectId: string
  key: string
  specId: string
  requirementsId: string
}

async function aProject(): Promise<Made> {
  const actor = { userId: owner.userId, source: 'person' as const }
  const key = `SR${++n}${Date.now().toString(36).slice(-2).toUpperCase()}`.slice(0, 6)
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Search', key, description: 'SPC-14', visibility: 'private' })
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Sign in', type: 'feature', flow: 'requirements-first' })
      return { projectId: project.id, key, specId: spec.id, requirementsId: documents.find((d) => d.kind === 'requirements')!.id }
    },
    { userId: owner.userId },
  )
  // the new spec's own job, so that a test sees the jobs of what it does
  await runActivityJobs()
  return made
}

/** Writes a document's Markdown as the co-editing service does, then runs the materialization handlers. */
async function write(documentId: string, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: owner.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), {
    userId: owner.userId,
  })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, quiet)
}

interface ChunkRow {
  objectType: string
  objectId: string
  documentId: string | null
  specId: string | null
  chunkIndex: number
  headingPath: string | null
  anchor: Record<string, unknown>
  text: string
  textHash: string
}

async function chunks(where: { documentId?: string; projectId?: string; objectId?: string }): Promise<ChunkRow[]> {
  const rows = (await w.t.admin`
    select object_type as "objectType", object_id as "objectId", document_id as "documentId", spec_id as "specId", chunk_index as "chunkIndex",
           heading_path as "headingPath", anchor, text, text_hash as "textHash"
    from spec_search_chunks
    where (${where.documentId ?? null}::uuid is null or document_id = ${where.documentId ?? null}::uuid)
      and (${where.projectId ?? null}::uuid is null or project_id = ${where.projectId ?? null}::uuid)
      and (${where.objectId ?? null}::uuid is null or object_id = ${where.objectId ?? null}::uuid)
    order by object_type, object_id, chunk_index`) as ChunkRow[]
  return rows
}

const skillsOf = async (projectId: string) => (await w.t.admin`select id, name from spec_documents where project_id = ${projectId} and kind = 'skill'`) as Array<{ id: string; name: string }>

/** Claims the queued activity jobs and runs them as the worker would; each run's error, or null. */
async function runActivityJobs(): Promise<Array<Error | null>> {
  const def = registry.get(KIND)!
  const out: Array<Error | null> = []
  const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
  for (const job of await queue.claim('test-worker', [KIND], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: KIND, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'test-worker')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'test-worker', err)
      out.push(err as Error)
    }
  }
  return out
}

const REQUIREMENTS = `# Requirements: Sign in

## Requirement 1: Passwords

**User Story:** As a member, I want to sign in with a password, so that my work is mine.

### Acceptance Criteria

1. WHEN the password is wrong THEN THE SYSTEM SHALL say so without saying which part was wrong.

## Requirement 2

**User Story:** As an admin, I want repeated failures to stop, so that guessing does not work.

### Acceptance Criteria

1. WHEN five sign-ins fail in a row THEN THE SYSTEM SHALL start a lockout of 15 minutes.
2. WHEN the lockout ends THEN THE SYSTEM SHALL email the member.

<!-- reviewers: hiddenword stays out of search -->
`

describe('documents', () => {
  test('a new revision writes its chunks under their headings, without the title or HTML comments; the same text again writes nothing', async () => {
    const m = await aProject()
    await write(m.requirementsId, REQUIREMENTS)
    const rows = await chunks({ documentId: m.requirementsId })
    expect(rows.every((r) => r.objectType === 'document' && r.objectId === m.requirementsId && r.specId === m.specId)).toBe(true)
    const lockout = rows.find((r) => r.text.includes('lockout'))
    expect(lockout).toMatchObject({ headingPath: 'Requirement 2 > Acceptance Criteria', anchor: { block: 7 } })
    expect(rows.map((r) => r.headingPath)).not.toContain('Requirements: Sign in')
    expect(rows.some((r) => r.text.includes('hiddenword'))).toBe(false)
    expect(rows.map((r) => r.chunkIndex)).toEqual(rows.map((_, i) => i))
    // the tsv finds the stemmed and the exact words; the heading path is weighted first
    const [hit] = (await w.t.admin`
      select heading_path as "headingPath" from spec_search_chunks
      where document_id = ${m.requirementsId} and tsv @@ websearch_to_tsquery('english', 'lockouts') limit 1`) as Array<{ headingPath: string }>
    expect(hit?.headingPath).toBe('Requirement 2 > Acceptance Criteria')
    expect(await w.t.db.withOrg(A, (tx) => indexDocument(tx, m.requirementsId))).toEqual({ inserted: 0, updated: 0, deleted: 0 })
  })

  test('deleting the spec removes its chunks in the same transaction; restoring brings them back (activity), and the next revision too', async () => {
    const m = await aProject()
    await write(m.requirementsId, REQUIREMENTS)
    const before = await chunks({ documentId: m.requirementsId })
    expect(before.length).toBeGreaterThan(3)
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, { userId: owner.userId, source: 'person' }, m.specId), { userId: owner.userId })
    // the skills that the project started with stay
    const skills = new Set((await skillsOf(m.projectId)).map((s) => s.id))
    expect((await chunks({ projectId: m.projectId })).filter((r) => r.documentId === null || !skills.has(r.documentId))).toEqual([])
    // the indexer itself keeps nothing of a deleted spec
    expect(await w.t.db.withOrg(A, (tx) => indexDocument(tx, m.requirementsId))).toEqual({ inserted: 0, updated: 0, deleted: 0 })
    await w.t.db.withOrg(A, (tx) => restoreSpec(tx, sctx, { userId: owner.userId, source: 'person' }, m.specId), { userId: owner.userId })
    expect(await runActivityJobs()).toContain(null)
    expect((await chunks({ documentId: m.requirementsId })).map((r) => r.textHash).sort()).toEqual(before.map((r) => r.textHash).sort())
    await write(m.requirementsId, `${REQUIREMENTS}\nA new line about recovery codes.\n`)
    expect((await chunks({ documentId: m.requirementsId })).some((r) => r.text.includes('recovery codes'))).toBe(true)
  })
})

describe('a new document', () => {
  test('is indexed when it is made, with the text it came with, before anybody edits it', async () => {
    const m = await aProject()
    const actor = { userId: owner.userId, source: 'person' as const }
    const made = await w.t.db.withOrg(
      A,
      async (tx) => {
        const design = await createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'system_design', scope: 'service', name: 'billing', title: 'Kestrel billing' })
        const feature = await createProjectDoc(tx, sctx, actor, m.projectId, { kind: 'feature', name: 'rounding', title: 'Rounding', markdown: '# Rounding\n\n## Rules\n\nEach kestrel is rounded up.\n' })
        const { documents } = await createSpec(tx, sctx, actor, m.projectId, { name: 'Refunds', type: 'feature', flow: 'requirements-first', markdown: { requirements: '# Refunds\n\n## Requirement 1\n\nA kestrel is paid back.\n' } })
        return [design.id, feature.id, documents.find((d) => d.kind === 'requirements')!.id]
      },
      { userId: owner.userId },
    )
    expect(await runActivityJobs()).toEqual([null, null, null])
    for (const documentId of made) expect((await chunks({ documentId })).map((r) => r.text).join('\n').toLowerCase()).toContain('kestrel')
  })

  test('the skills that a new project starts with are indexed with it, though nobody made them one by one', async () => {
    const m = await aProject()
    const skills = await skillsOf(m.projectId)
    expect(skills.length).toBeGreaterThan(0)
    const found = new Set((await chunks({ projectId: m.projectId })).map((r) => r.documentId))
    expect(skills.filter((s) => !found.has(s.id)).map((s) => s.name)).toEqual([])
  })
})

describe('comments and work items', () => {
  test('a thread: each comment is one chunk with mentions as names and the resolved flag; a deleted comment goes at once', async () => {
    const m = await aProject()
    const created = await w.call(owner, 'POST', `${org()}/documents/${m.requirementsId}/comment-threads`, { anchor: { type: 'document' }, body: 'Lockout stays at 15 minutes, decided with security' })
    expect(created.status).toBe(201)
    const thread = created.body as { id: string; comments: Array<{ id: string }> }
    const reply = await w.call(owner, 'POST', `${org()}/comment-threads/${thread.id}/comments`, { body: `Agreed @[Org Owner](user:${owner.userId}) keep it` })
    expect(reply.status).toBe(201)
    expect(await runActivityJobs()).toEqual([null, null])
    let rows = (await chunks({ documentId: m.requirementsId })).filter((r) => r.objectType === 'comment')
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.anchor.threadId === thread.id && r.anchor.resolved === false && r.headingPath === null)).toBe(true)
    expect(rows.map((r) => r.text).join('\n')).not.toContain('user:')
    expect((await w.call(owner, 'POST', `${org()}/comment-threads/${thread.id}/resolve`, {})).status).toBe(200)
    await runActivityJobs()
    rows = (await chunks({ documentId: m.requirementsId })).filter((r) => r.objectType === 'comment')
    expect(rows.every((r) => r.anchor.resolved === true)).toBe(true)
    // the quote of a range thread is searched with each comment (set here as SPC-05 stores it)
    await w.t.admin`update spec_comment_threads set anchor = ${{ type: 'range', start: 'x', end: 'y', quote: { exact: 'five sign-ins fail', prefix: '', suffix: '' } }}::jsonb where id = ${thread.id}`
    await w.t.db.withOrg(A, (tx) => indexThread(tx, thread.id))
    expect((await chunks({ documentId: m.requirementsId })).filter((r) => r.objectType === 'comment').every((r) => r.text.includes('> five sign-ins fail'))).toBe(true)
    const first = thread.comments[0]!.id
    expect((await w.call(owner, 'DELETE', `${org()}/comments/${first}`)).status).toBe(200)
    // no job ran: the deleting transaction removed it
    expect(await chunks({ objectId: first })).toEqual([])
  })

  test('a work item: key, title, description and labels in one chunk; an update rewrites it; deleting removes it at once', async () => {
    const m = await aProject()
    const made = await w.call(owner, 'POST', `${org()}/spec-projects/${m.projectId}/work-items`, {
      title: 'Password reset by email',
      specId: m.specId,
      description: { purpose: 'People who forget their password get back in.', acceptance: ['A reset link expires after an hour'], outOfScope: 'SMS codes' },
    })
    expect(made.status).toBe(201)
    const item = made.body as { id: string; key: string; version: number }
    await runActivityJobs()
    let [row] = await chunks({ objectId: item.id })
    expect(row).toMatchObject({ objectType: 'work_item', documentId: null, specId: m.specId, headingPath: null, anchor: { key: item.key } })
    expect(row!.text.startsWith(`${item.key} Password reset by email`)).toBe(true)
    expect(row!.text).toContain('- A reset link expires after an hour')
    expect(row!.text).toContain('SMS codes')
    const updated = await w.call(owner, 'PATCH', `${org()}/work-items/${item.key}`, { title: 'Password reset by email or passkey', version: item.version })
    expect(updated.status).toBe(200)
    await runActivityJobs()
    ;[row] = await chunks({ objectId: item.id })
    expect(row!.text).toContain('or passkey')
    expect((await w.call(owner, 'DELETE', `${org()}/work-items/${item.key}`)).status).toBe(204)
    expect(await chunks({ objectId: item.id })).toEqual([])
  })
})

describe('when indexing fails', () => {
  test('the change commits, the job retries until dead (jobs_dead_total), and the next specs.search.verify brings the chunk up to date', async () => {
    const m = await aProject()
    const made = await w.call(owner, 'POST', `${org()}/spec-projects/${m.projectId}/work-items`, { title: 'Audit trail of sign-ins', specId: m.specId })
    const item = made.body as { id: string; key: string }
    failActivity = true
    const dead = new JobRegistry()
    registerSpecsActivityJobs(dead)
    const [job] = (await w.t.admin`select id from jobs where kind = ${KIND} and status = 'queued' order by created_at desc limit 1`) as Array<{ id: string }>
    await w.t.admin`update jobs set max_attempts = 3 where kind = ${KIND} and status = 'queued'`
    const metrics = new MetricsRegistry()
    const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
    const worker = startWorker({ logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 20, concurrency: 1, lockSeconds: 30 }, registry: dead, metrics })
    try {
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        const [r] = (await w.t.admin`select status from jobs where id = ${job!.id}`) as Array<{ status: string }>
        if (r?.status === 'dead') break
        if (r?.status === 'failed') await w.t.admin`update jobs set run_at = now() where id = ${job!.id} and status = 'failed'`
        await Bun.sleep(50)
      }
    } finally {
      await worker.stop()
      failActivity = false
    }
    expect(metrics.render()).toContain(`jobs_dead_total{kind="${KIND}"} 1`)
    expect(((await w.t.admin`select title from work_items where id = ${item.id}`) as Array<{ title: string }>)[0]?.title).toBe('Audit trail of sign-ins')
    expect(await chunks({ objectId: item.id })).toEqual([])
    const verified = await verifySearchIndex(w.t.db, Date.now())
    expect(verified.fixed).toBeGreaterThanOrEqual(1)
    expect((await chunks({ objectId: item.id }))[0]?.text).toContain('Audit trail of sign-ins')
    // a second run finds nothing to fix
    expect((await verifySearchIndex(w.t.db, Date.now())).fixed).toBe(0)
  })
})

describe('an index that is a day behind', () => {
  const DAY = 86_400_000
  /** What the worker does every 10 minutes. */
  const verify = async (now: number) => {
    const jobs = new JobRegistry()
    registerSearchJobs(jobs)
    const { logger, lines } = createCapturingLogger({ env: 'test', version: 'test' })
    const ctx = { jobId: 'job', kind: SEARCH_VERIFY_JOB, orgId: null, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(now) } as unknown as JobContext
    await jobs.get(SEARCH_VERIFY_JOB)!.handler({}, ctx)
    return lines
  }
  /** The last run that came through, and one after it that failed. */
  const ranAt = async (at: number) => void await w.t.admin`
    insert into jobs (id, kind, payload, status, run_at, finished_at, dedupe_key) values
      (gen_random_uuid(), ${SEARCH_VERIFY_JOB}, '{}', 'done', ${new Date(at)}, ${new Date(at + 5_000)}, ${`verified ${at}`}),
      (gen_random_uuid(), ${SEARCH_VERIFY_JOB}, '{}', 'dead', ${new Date(at + 600_000)}, ${new Date(at + 900_000)}, ${`failed ${at}`})`
  /** An item whose own job failed for good. */
  const lateItem = async (title: string, at: number) => {
    const m = await aProject()
    const { body } = await w.call(owner, 'POST', `${org()}/spec-projects/${m.projectId}/work-items`, { title, specId: m.specId })
    await w.t.admin`update specs set updated_at = ${new Date(at)} where id = ${m.specId}`
    await w.t.admin`update work_items set updated_at = ${new Date(at)} where id = ${body.id}`
    await w.t.admin`delete from spec_search_chunks where object_id = ${body.id}`
    return body.id as string
  }

  beforeEach(async () => {
    await w.t.admin`delete from jobs where kind = ${SEARCH_VERIFY_JOB}`
  })

  test('what changed since the last run that came through is found again, however long ago that was', async () => {
    const now = Date.now()
    const item = await lateItem('Lanterns for the harbour', now - 20 * 3_600_000)
    // the hour before now has nothing of it
    await verifySearchIndex(w.t.db, now)
    expect(await chunks({ objectId: item })).toEqual([])
    await ranAt(now - DAY)
    await verify(now)
    expect((await chunks({ objectId: item }))[0]?.text).toContain('Lanterns for the harbour')
  })

  test('it looks back an hour at least, to ten minutes before that run, and a week at most', async () => {
    const now = Date.now()
    expect(await verifyFrom(w.t.db, now)).toBe(now - 7 * DAY)
    await ranAt(now - 30 * DAY)
    expect(await verifyFrom(w.t.db, now)).toBe(now - 7 * DAY)
    await ranAt(now - 2 * DAY)
    expect(await verifyFrom(w.t.db, now)).toBe(now - 2 * DAY - 600_000)
    await ranAt(now - 600_000)
    expect(await verifyFrom(w.t.db, now)).toBe(now - 3_600_000)
  })

  test('one thing that cannot be indexed holds up no other, and the job says so and does not count as done', async () => {
    const now = Date.now()
    await ranAt(now - DAY)
    const [bad, good] = [await lateItem('Broken bell', now - 20 * 3_600_000), await lateItem('Mended bell', now - 20 * 3_600_000)]
    // the first one's job ran while the second one was made
    await w.t.admin`delete from spec_search_chunks where object_id in (${bad}, ${good})`
    await w.t.admin`alter table spec_search_chunks add constraint no_broken check (text not like '%Broken bell%') not valid`
    try {
      await expect(verify(now)).rejects.toThrow(/^1 of \d+ changed things could not be indexed; \d+ others were$/)
      expect((await chunks({ objectId: good }))[0]?.text).toContain('Mended bell')
      expect(await chunks({ objectId: bad })).toEqual([])
    } finally {
      await w.t.admin`alter table spec_search_chunks drop constraint no_broken`
    }
    await verify(now)
    expect((await chunks({ objectId: bad }))[0]?.text).toContain('Broken bell')
  })
})

describe('the reindex', () => {
  test('run twice: the same rows and hashes, nothing written the second time; stopped after a batch, it resumes where it stopped', async () => {
    const m = await aProject()
    await write(m.requirementsId, REQUIREMENTS)
    for (let i = 0; i < 3; i++) await w.call(owner, 'POST', `${org()}/spec-projects/${m.projectId}/work-items`, { title: `Reindex item ${i}`, specId: m.specId })
    await w.call(owner, 'POST', `${org()}/documents/${m.requirementsId}/comment-threads`, { anchor: { type: 'document' }, body: 'Reindex me' })
    // nothing indexed for the items and the thread yet (their jobs have not run): the reindex writes them
    await w.t.admin`delete from jobs where kind = ${KIND} and status = 'queued'`
    await w.t.admin`delete from spec_search_chunks where project_id = ${m.projectId}`
    const first = await reindexSearch({ db: w.t.db, auditSink: w.deps.auditSink }, { projectId: m.projectId })
    const rows = await chunks({ projectId: m.projectId })
    expect(first).toMatchObject({ organisations: 1, threads: 1, workItems: 3, finished: true, chunks: rows.length })
    expect(first.write.inserted).toBe(rows.length)
    const second = await reindexSearch({ db: w.t.db }, { projectId: m.projectId })
    expect(second.write).toEqual({ inserted: 0, updated: 0, deleted: 0 })
    expect((await chunks({ projectId: m.projectId })).map((r) => r.textHash)).toEqual(rows.map((r) => r.textHash))
    const [audit] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.search.reindexed' order by occurred_at desc limit 1`) as Array<{ details: Record<string, unknown> }>
    expect(audit?.details).toMatchObject({ project_id: m.projectId, work_items: 3, threads: 1 })

    // stopped after two batches of two, then resumed from the last position it reported
    await w.t.admin`delete from spec_search_chunks where project_id = ${m.projectId}`
    let at: ReindexCursor | null = null
    const stopped = await reindexSearch({ db: w.t.db }, { projectId: m.projectId, batch: 2, maxBatches: 2, onBatch: (cursor) => void (at = cursor) })
    expect(stopped.finished).toBe(false)
    expect(at).not.toBeNull()
    const seen = stopped.documents + stopped.threads + stopped.workItems
    const resumed = await reindexSearch({ db: w.t.db }, { projectId: m.projectId, batch: 2, from: at })
    expect(resumed.finished).toBe(true)
    // the resumed run did not read again what the first one had done
    const docCount = ((await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${m.projectId}`) as Array<{ n: number }>)[0]!.n
    expect(seen + resumed.documents + resumed.threads + resumed.workItems).toBe(docCount + 1 + 3)
    expect((await chunks({ projectId: m.projectId })).map((r) => r.textHash)).toEqual(rows.map((r) => r.textHash))
  })
})

describe('timings', () => {
  test('index lag over 50 revisions through SPC-02: under 5 s at the 95th percentile (from the materialization commit to the chunk write)', async () => {
    const m = await aProject()
    const lags: number[] = []
    for (let i = 0; i < 50; i++) {
      await write(m.requirementsId, `${REQUIREMENTS}\nEdit number ${i}: lockout wording ${'x'.repeat(i)}.\n`)
      const [r] = (await w.t.admin`
        select extract(epoch from (max(c.updated_at) - d.updated_at))::float8 * 1000 as ms
        from spec_search_chunks c join spec_documents d on d.id = c.document_id
        where c.document_id = ${m.requirementsId} and c.object_type = 'document' and c.text like ${`%Edit number ${i}:%`}
        group by d.updated_at`) as Array<{ ms: number }>
      lags.push(r!.ms)
    }
    lags.sort((a, b) => a - b)
    const p = (q: number) => lags[Math.min(lags.length - 1, Math.ceil(q * lags.length) - 1)]!
    console.log(`[spc-14] index lag over 50 revisions: p50 ${p(0.5).toFixed(1)} ms, p95 ${p(0.95).toFixed(1)} ms, max ${lags[lags.length - 1]!.toFixed(1)} ms (${machine})`)
    expect(p(0.95)).toBeLessThan(5000)
  })

  test('a one-paragraph change to a 200 KB document rewrites at most two chunks', async () => {
    const m = await aProject()
    const paragraph = (s: number, p: number) => `Section ${s} paragraph ${p} explains how sign-in failures are counted and when a lockout starts for the member account number ${s * 100 + p}. `.repeat(3).trim()
    const sections: string[] = ['# Design: Sign in', '']
    for (let s = 0; sections.join('\n\n').length < 204_800; s++) {
      sections.push(`## Area ${s}`)
      for (let p = 0; p < 6; p++) sections.push(paragraph(s, p))
    }
    const big = `${sections.join('\n\n')}\n`
    expect(big.length).toBeGreaterThanOrEqual(204_800)
    const designId = ((await w.t.admin`select id from spec_documents where spec_id = ${m.specId} and kind = 'design'`) as Array<{ id: string }>)[0]!.id
    await write(designId, big)
    const total = (await chunks({ documentId: designId })).length
    expect(total).toBeGreaterThan(50)
    expect((await chunks({ documentId: designId })).every((r) => r.text.length <= SEARCH_CHUNK_CHARS)).toBe(true)
    const edited = big.replace(paragraph(17, 3), paragraph(17, 3).replace('when a lockout starts', 'when a lockout of 30 minutes starts'))
    expect(edited).not.toBe(big)
    const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: designId, markdown: edited, actorUserId: owner.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: owner.userId })
    expect(out.status).toBe('changed')
    // the table's own counters for the indexing transaction (pg_stat_user_tables' n_tup_* as this transaction moves
    // them: the shared view is flushed by each connection when it goes idle, up to 10 s later). Read before and after
    // the indexing, in the same transaction: since PostgreSQL 15 pg_stat_xact_* also holds what earlier transactions
    // of this connection wrote and have not flushed yet (32 rows of them in a CI run made this read 33 for 1 insert).
    const { write1, counted } = await w.t.db.withOrg(A, async (tx) => {
      const read = async () => {
        const [row] = await tx.named('test.pg_stat_xact')<{ ins: number; upd: number; del: number }>`
          select coalesce(sum(n_tup_ins), 0)::int as ins, coalesce(sum(n_tup_upd), 0)::int as upd, coalesce(sum(n_tup_del), 0)::int as del
          from pg_stat_xact_user_tables where relid = 'spec_search_chunks'::regclass`
        return row!
      }
      const before = await read()
      const write1 = await indexDocument(tx, designId)
      const after = await read()
      return { write1, counted: { ins: after.ins - before.ins, upd: after.upd - before.upd, del: after.del - before.del } }
    })
    console.log(`[spc-14] one paragraph changed in a ${(big.length / 1024).toFixed(0)} KB document of ${total} chunks: indexer ${JSON.stringify(write1)}; the indexing transaction's n_tup_ins +${counted.ins}, n_tup_upd +${counted.upd}, n_tup_del +${counted.del} (${machine})`)
    expect(wrote(write1)).toBeLessThanOrEqual(4)
    expect(write1.inserted).toBeLessThanOrEqual(2)
    expect(counted.ins + counted.upd).toBeLessThanOrEqual(2)
    expect(counted.del).toBeLessThanOrEqual(2)
  })
})
