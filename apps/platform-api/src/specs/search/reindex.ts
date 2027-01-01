/**
 * SPC-14 step 7: rebuild the search chunks of every object, or of one project's (`scripts/specs-search-reindex.ts`,
 * `bun run --cwd apps/platform-api specs:search:reindex [--project <id>]`).
 *
 * Organisations in id order (`db.system('specs.search.reindex')`, ids only), and in each the documents, then the
 * comment threads, then the work items, the test cases (TST-1), the open points (REG-1) and the messages of Feedback (EAS-5), in id order and in batches of `REINDEX_BATCH` per transaction of the
 * organisation. After each batch the position is handed to `onBatch` (the script keeps it in a state file), so a run
 * that stopped resumes after the last batch it finished. Each object goes through the indexer, which writes only what
 * differs from the source: a second run writes nothing (but, after a run that met a language of the organisation for the
 * first time, LNG-2's short texts of no certain language that came before it, now read in that one too). Each organisation finished gets an audit row
 * `specs.search.reindexed` with its counts.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { addWrites, indexDocument, indexEach, indexFeedback, indexing, indexOpenPoint, indexTestCase, indexThread, indexWorkItem, NO_WRITE, type ContractsRead, type IndexWrite } from './indexer.ts'

export const REINDEX_BATCH = 500
export const REINDEX_TYPES = ['document', 'thread', 'work_item', 'test_case', 'open_point', 'feedback'] as const
export type ReindexType = (typeof REINDEX_TYPES)[number]

const INDEX: Readonly<Record<ReindexType, (tx: OrgTx, id: string, contracts: ContractsRead) => Promise<IndexWrite>>> = { document: indexDocument, thread: indexThread, work_item: indexWorkItem, test_case: indexTestCase, open_point: indexOpenPoint, feedback: indexFeedback }
const COUNTED = { document: 'documents', thread: 'threads', work_item: 'workItems', test_case: 'testCases', open_point: 'openPoints', feedback: 'feedback' } as const satisfies Record<ReindexType, keyof ReindexCounts>

/** Where a run is: the next object is after `afterId` of `type` in `orgId`. */
export interface ReindexCursor {
  orgId: string
  type: ReindexType
  afterId: string | null
}

export interface ReindexCounts {
  documents: number
  threads: number
  workItems: number
  testCases: number
  openPoints: number
  /** Messages of Feedback. */
  feedback: number
  write: IndexWrite
}

export interface ReindexResult extends ReindexCounts {
  organisations: number
  /** Chunks held after the run (of the project, or of the organisations run). */
  chunks: number
  /** False when `maxBatches` stopped it first. */
  finished: boolean
}

export interface ReindexOptions {
  projectId?: string | null
  /** Resume after this position. */
  from?: ReindexCursor | null
  batch?: number
  onBatch?: (cursor: ReindexCursor, counts: ReindexCounts) => void | Promise<void>
  /** Tests: stop after this many batches, as a run that was killed. */
  maxBatches?: number
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class ReindexError extends Error {}

async function organisations(db: Db, projectId: string | null): Promise<string[]> {
  if (projectId !== null && !UUID.test(projectId)) throw new ReindexError(`--project: "${projectId.slice(0, 80)}" is not a project id`)
  const rows = await db.system(
    'specs.search.reindex',
    (tx) =>
      projectId === null
        ? tx.named('specs.search.reindex.orgs')<{ orgId: string }>`select distinct org_id as "orgId" from spec_projects order by 1`
        : tx.named('specs.search.reindex.project_org')<{ orgId: string }>`select org_id as "orgId" from spec_projects where id = ${projectId}`,
    { name: 'specs.search.reindex.orgs' },
  )
  if (projectId !== null && rows.length === 0) throw new ReindexError(`--project: no project ${projectId}`)
  return rows.map((r) => r.orgId)
}

async function nextIds(tx: OrgTx, type: ReindexType, projectId: string | null, afterId: string | null, limit: number): Promise<string[]> {
  const after = afterId ?? '00000000-0000-0000-0000-000000000000'
  const project = projectId === null ? tx.fragment`true` : tx.fragment`project_id = ${projectId}`
  const rows =
    type === 'document'
      ? await tx.named('specs.search.reindex.documents')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and ${project} and id > ${after} order by id limit ${limit}`
      : type === 'thread'
        ? await tx.named('specs.search.reindex.threads')<{ id: string }>`select id from spec_comment_threads where org_id = ${tx.orgId} and ${project} and id > ${after} order by id limit ${limit}`
        : type === 'work_item'
          ? await tx.named('specs.search.reindex.items')<{ id: string }>`select id from work_items where org_id = ${tx.orgId} and ${project} and id > ${after} order by id limit ${limit}`
          : type === 'test_case'
            ? await tx.named('specs.search.reindex.test_cases')<{ id: string }>`select id from test_cases where org_id = ${tx.orgId} and ${project} and id > ${after} order by id limit ${limit}`
            : type === 'open_point'
              ? await tx.named('specs.search.reindex.open_points')<{ id: string }>`select id from open_points where org_id = ${tx.orgId} and ${project} and id > ${after} order by id limit ${limit}`
              : await tx.named('specs.search.reindex.feedback')<{ id: string }>`select id from feedback_items where org_id = ${tx.orgId} and ${project} and id > ${after} order by id limit ${limit}`
  return rows.map((r) => r.id)
}

async function chunkCount(db: Db, orgId: string, projectId: string | null): Promise<number> {
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('specs.search.reindex.count')<{ n: number }>`
      select count(*)::float8 as n from spec_search_chunks where org_id = ${orgId} and ${projectId === null ? tx.fragment`true` : tx.fragment`project_id = ${projectId}`}`,
    { name: 'specs.search.reindex.count' },
  )
  return Number(rows[0]?.n ?? 0)
}

const empty = (): ReindexCounts => ({ documents: 0, threads: 0, workItems: 0, testCases: 0, openPoints: 0, feedback: 0, write: NO_WRITE })

/** Runs (or resumes) a reindex; see the file comment. */
export async function reindexSearch(deps: { db: Db; auditSink?: AuditSink }, opts: ReindexOptions = {}): Promise<ReindexResult> {
  const projectId = opts.projectId ?? null
  const batch = opts.batch ?? REINDEX_BATCH
  const orgs = await organisations(deps.db, projectId)
  const total = empty()
  let chunks = 0
  let batches = 0
  let ran = 0
  for (const orgId of orgs) {
    if (opts.from && orgId < opts.from.orgId) continue
    const counts = empty()
    for (const type of REINDEX_TYPES) {
      const resuming = opts.from && opts.from.orgId === orgId
      if (resuming && REINDEX_TYPES.indexOf(type) < REINDEX_TYPES.indexOf(opts.from!.type)) continue
      let afterId = resuming && opts.from!.type === type ? opts.from!.afterId : null
      for (;;) {
        if (opts.maxBatches !== undefined && batches >= opts.maxBatches) {
          return { organisations: ran, ...total, chunks, finished: false }
        }
        const done = await indexing((contracts) => deps.db.withOrg(
          orgId,
          async (tx) => {
            const ids = await nextIds(tx, type, projectId, afterId, batch)
            return { ids, write: await indexEach(ids, (id) => INDEX[type](tx, id, contracts)) }
          },
          { name: 'specs.search.reindex.batch' },
        ))
        if (done.ids.length === 0) break
        batches += 1
        afterId = done.ids[done.ids.length - 1]!
        for (const c of [counts, total]) {
          c[COUNTED[type]] += done.ids.length
          c.write = addWrites(c.write, done.write)
        }
        await opts.onBatch?.({ orgId, type, afterId }, total)
        if (done.ids.length < batch) break
      }
    }
    ran += 1
    const held = await chunkCount(deps.db, orgId, projectId)
    chunks += held
    await deps.auditSink?.record({
      action: 'specs.search.reindexed',
      orgId,
      actor: { type: 'system', id: null },
      target: { type: 'organization', id: orgId },
      outcome: 'success',
      details: {
        project_id: projectId,
        documents: counts.documents,
        threads: counts.threads,
        work_items: counts.workItems,
        test_cases: counts.testCases,
        open_points: counts.openPoints,
        feedback: counts.feedback,
        chunks: held,
        chunks_inserted: counts.write.inserted,
        chunks_updated: counts.write.updated,
        chunks_deleted: counts.write.deleted,
      },
    })
  }
  return { organisations: ran, ...total, chunks, finished: true }
}
