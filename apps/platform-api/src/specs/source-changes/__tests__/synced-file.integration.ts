/**
 * TRC-2 from end to end against PostgreSQL and a made-up SharePoint: a requirement quotes a file of a library, somebody
 * changes the file there, the next run of the sync copies it, its text is read, and the page "Sources to check" has the
 * sentence as it was and as it is. A change in another chapter gives no entry. "Still right" closes the entry, and the
 * next change is found again.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { SourcesToCheck } from '@nexgile/platform-client'
import { closeGraphWorld, freshGraph, graphDeps, library, librarySource, openGraphWorld, server } from '../../../knowledge/__tests__/graph-world.ts'
import { A, clearSources, files, log, MANY, P, project, sync, w } from '../../../knowledge/__tests__/sync-world.ts'
import { processExtractor } from '../../../knowledge/extractor.ts'
import { createIngestHandler } from '../../../knowledge/ingest.ts'
import { SYNC_INGEST_JOB } from '../../../knowledge/queue.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { createSpec, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import { runSourceChanges } from '../job.ts'
import { useShownSourcesSwitch, useSourceChangesSwitch } from '../switch.ts'

setDefaultTimeout(60_000)

let service: CollabService
beforeAll(async () => {
  await openGraphWorld('srcsync')
  const app = w.app({ config: { port: 0, internalPort: 0 } })
  service = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
}, 120_000)
afterAll(async () => {
  await service?.close()
  await closeGraphWorld()
}, 60_000)
beforeEach(async () => {
  await clearSources()
  await freshGraph()
  useSourceChangesSwitch(() => true)
  useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: true, measurements: true, shared: true }))
})

const extractor = processExtractor({ timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1024 })

/** What the queue does after a run of the sync: each copied file is read, then the job of TRC-2 has its next turn. */
async function readAndCompare(): Promise<Awaited<ReturnType<typeof runSourceChanges>>> {
  const ingest = createIngestHandler(() => ({ objects: w.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }))
  const ctx = { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) }
  for (const job of (await w.t.admin`select id, payload from jobs where kind = ${SYNC_INGEST_JOB} and org_id = ${A} and status = 'queued' order by created_at`) as Array<{ id: string; payload: Record<string, unknown> }>) {
    await ingest(job.payload, ctx)
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return runSourceChanges({ db: w.t.db, signal: ctx.signal, log: log.logger }, undefined, { events: { audit: w.deps.auditSink }, notifier: createSpecsNotifier(w.deps.notifier), now: () => w.clock.now })
}

const POLICY = (days: number, gifts = 'the giver') => `# Refund policy\n\n## Time limit\n\nRefund within ${days} days of the purchase.\n\n## Gifts\n\nA gift is paid back to ${gifts} only.\n`

test('a sentence changed in SharePoint is on the page with both versions after the next sync; "Still right" closes it', async () => {
  library.addFile('Policies/Refunds.md', POLICY(14))
  const sourceId = await librarySource()
  await sync(sourceId, { deps: graphDeps(), options: MANY })
  await readAndCompare()
  const [file] = await files(sourceId)
  expect(file).toMatchObject({ name: 'Refunds.md', status: 'ready', version: 1 })

  const actor = { userId: P.editor.userId, source: 'person' as const }
  const spec = await w.t.db.withOrg(A, (tx) => createSpec(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, actor, project, {
    name: 'Refunds', type: 'feature', description: '', markdown: { requirements: '# Requirements: Refunds\n\n## Requirements\n\n### Requirement 1: Refund\n\n#### Acceptance Criteria\n\n1. WHEN a buyer asks within 14 days THE SYSTEM SHALL pay the money back.\n' },
  }), { userId: P.editor.userId })
  const documentId = spec.documents.find((d) => d.kind === 'requirements')!.id
  const named = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/sources`, { anchor: '1.1', target: { kind: 'knowledge', fileId: file!.id, quote: 'Refund within 14 days of the purchase.' } })
  expect(named.status).toBe(201)
  await readAndCompare()

  const page = async () => SourcesToCheck.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/sources-to-check`)).body)
  /** The library's file changes; the next run of the sync is an hour later. */
  const changeAndSync = async (text: string) => {
    library.change('Policies/Refunds.md', text)
    w.clock.now += 3_600_000
    server.forget()
    expect((await sync(sourceId, { deps: graphDeps(), options: MANY })).run).toMatchObject({ state: 'done', changed: 1 })
    return readAndCompare()
  }

  expect(await changeAndSync(POLICY(14, 'the buyer'))).toMatchObject({ files: 1, same: 1, changed: 0 })
  expect((await page()).counts.all).toBe(0)

  const started = performance.now()
  expect(await changeAndSync(POLICY(7, 'the buyer'))).toMatchObject({ files: 1, changed: 1 })
  // the job has its turn every 15 seconds: with what the run itself needs, far below the five minutes it may take
  expect(performance.now() - started).toBeLessThan(60_000)
  const [item] = (await page()).items
  expect(item!.source).toMatchObject({
    anchor: '1.1', name: 'Refunds.md', fileVersion: 2, fileCurrentVersion: 3, quote: 'Refund within 14 days of the purchase.',
    change: { state: 'changed', readBetter: false, was: 'Refund within 14 days of the purchase.', now: { version: 3, headingPath: ['Refund policy', 'Time limit'], passage: 'Refund within 7 days of the purchase.' } },
  })

  const said = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/sources/${item!.source.id}/confirm`, { changedAt: item!.source.change!.changedAt })
  expect([said.status, said.body.fileVersion, said.body.quote, said.body.change]).toEqual([200, 3, 'Refund within 7 days of the purchase.', null])
  expect((await page()).counts.all).toBe(0)
  await changeAndSync(POLICY(30, 'the buyer'))
  expect((await page()).items[0]!.source.change).toMatchObject({ was: 'Refund within 7 days of the purchase.', now: { version: 4, passage: 'Refund within 30 days of the purchase.' } })
})
