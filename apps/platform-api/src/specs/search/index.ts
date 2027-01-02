/**
 * SPC-14: keeping the search index current. `startSearchIndex` (main.ts, both roles) registers
 * - SPC-02's `onDocumentMaterialized('search.index')`: after each new revision commits, the document's chunks are
 *   rewritten (where the co-editing rooms run). A failure is logged (`specs.search.index_failed`) and the verify job
 *   (`jobs.ts`, every 10 minutes) catches up, since each run reads the whole document;
 * - SPC-01's `onSpecsActivity('search.index', SEARCH_ACTIVITY_VERBS)`: a PLT-02 job `specs.activity.search.index`
 *   per comment or work item change (and a new document or spec, a restored one, and the skills a new project starts
 *   with), retried with backoff until `dead`.
 * Deletions do not wait for either: the deleting transaction removes the chunks (migration 0075's triggers).
 *
 * Each write is logged as `specs.search.indexed` (object type and id, chunks written) and timed from the source
 * change to the write in `specs_search_index_lag_seconds`. Search words are never logged.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import type { Histogram } from '../../observability/metrics.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from '../collab/materialize.ts'
import { casesOfImport } from '../../testing/imports/store.ts'
import { addWrites, indexDocument, indexFeedback, indexing, indexOpenPoint, indexRestoredDocument, indexSpec, indexTestCase, indexThread, indexWorkItem, NO_WRITE, wrote, type IndexWrite } from './indexer.ts'

export const SEARCH_HANDLER = 'search.index'
/** Imported test cases that one transaction indexes. */
const IMPORT_BATCH = 200
/** Work items from the past that one transaction indexes. */
const PAST_ITEM_BATCH = 200
/** Skills of a new project that one transaction indexes: each is a whole document. */
const SKILL_BATCH = 20

/** Activity about one document, whose object it is: a new one that no spec brings with it, and a contract with another name. */
const DOCUMENT_VERBS = ['specs.project_document.created', 'specs.design_document.created', 'specs.contract.created', 'specs.contract.updated'] as const

/** A document of the project or a contract that somebody brought back (a spec has a verb of its own): found again at once, not when it is changed next. */
const RESTORED_DOCUMENT_VERBS = ['specs.project_document.restored', 'specs.design_document.restored', 'specs.contract.restored'] as const

/** Activity that gives a project skills nobody made one by one (SSK-3.1): they have no activity of their own. */
const PROJECT_SKILL_VERBS = ['specs.project.created', 'specs.project.copied', 'specs.project.writing_rules_added', 'specs.project.builtin_skills_updated'] as const

/** The activity that changes what search finds (full names: SPC-01 allows no wildcard). */
export const SEARCH_ACTIVITY_VERBS = [
  // SPC-05: comments and threads
  'specs.comment.thread_created',
  'specs.comment.replied',
  'specs.comment.edited',
  'specs.comment.deleted',
  'specs.comment.resolved',
  'specs.comment.reopened',
  'specs.comment.orphaned',
  // SPC-10: work items
  'specs.work_item.created',
  'specs.work_item.updated',
  'specs.work_item.canceled',
  'specs.work_item.restored',
  'specs.work_item.deleted',
  // PAS-2: the finished work of the past, many items at once without an entry of their own
  'specs.past_work.changed',
  // TST-1: test cases (by key and title)
  'specs.test_case.created',
  'specs.test_case.updated',
  'specs.test_case.deleted',
  // DBR-7: many at once, from a file
  'specs.test_cases.imported',
  // REG-1: open points (by key, title, note and decision)
  'specs.open_point.created',
  'specs.open_point.updated',
  'specs.open_point.decided',
  // EAS-5: messages of Feedback (by key, title and text)
  'specs.feedback.created',
  // SPC-01: a restored spec comes back without waiting for its next revision
  'specs.spec.restored',
  // DPH-7: the same, of a spec that was joined with its feature
  'specs.feature.join_taken_back',
  // a new document has its text from the start (a template's, a file's, the agent's): its first edit may never come
  'specs.spec.created',
  ...DOCUMENT_VERBS,
  ...RESTORED_DOCUMENT_VERBS,
  ...PROJECT_SKILL_VERBS,
] as const

/**
 * Comment, work item, test case and open point activity search ignores: it changes nothing a chunk holds (links to pull requests
 * and other items, comments on an item or a case; a bulk change also writes each case's own `updated`). A new verb of
 * SPC-05, SPC-10, TST-1 or REG-1 must be added to one of the two lists
 * (`search-verbs.test.ts`).
 */
export const SEARCH_IGNORED_VERBS = [
  // RVW-1 and comments for members only: who may see a discussion is asked when somebody searches (a policy of the table), and its kind is no part of its text
  'specs.comment.audience_changed',
  'specs.comment.kind_changed',
  'specs.work_item.linked',
  'specs.work_item.unlinked',
  // WI-3: an item's Context links to other things; the item's own text does not change
  'specs.work_item.context_linked',
  'specs.work_item.context_unlinked',
  'specs.work_item.commented',
  // JSY-2: something about an item's ticket of Jira; what the item took from it is written as its own change
  'specs.work_item.ticket_changed',
  // TST-1: a comment on a test case, and a bulk change (each case's own row is indexed by its update)
  'specs.test_case.commented',
  'specs.test_cases.bulk_updated',
  // DBR-7: which rules a case checks; its own text does not change
  'specs.test_case.rule_linked',
  'specs.test_case.rule_unlinked',
  // REG-1: what is said about an open point, and what it concerns
  'specs.open_point.commented',
  'specs.open_point.linked',
  'specs.open_point.unlinked',
] as const

export interface SearchIndexEnv {
  db: Db
  logger: Logger
  /** `specs_search_index_lag_seconds`. */
  lag?: Pick<Histogram, 'observe'>
  now?: () => number
  /** Tests: called before each activity job's write; a throw fails the job (AC: a failing indexer). */
  beforeActivityWrite?: (entry: SpecsActivityEntry) => void
}

function report(env: SearchIndexEnv, objectType: string, objectId: string, write: IndexWrite, changedAt: Date | string | null): void {
  if (wrote(write) === 0) return
  const now = (env.now ?? Date.now)()
  const at = changedAt === null ? null : new Date(changedAt).getTime()
  if (at !== null && Number.isFinite(at)) env.lag?.observe({}, Math.max(0, (now - at) / 1000))
  env.logger.info('Search chunks written', { event: 'specs.search.indexed', object_type: objectType, object_id: objectId, chunks_inserted: write.inserted, chunks_updated: write.updated, chunks_deleted: write.deleted })
}

async function documentChangedAt(tx: OrgTx, documentId: string): Promise<Date | null> {
  const [row] = await tx.named('specs.search.document_changed_at')<{ updatedAt: Date }>`select updated_at as "updatedAt" from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  return row?.updatedAt ?? null
}

/** Many objects of one activity row, a portion in each transaction: `next` gives the ids after one, `index` writes the chunks of one. */
async function indexMany(
  env: SearchIndexEnv,
  entry: SpecsActivityEntry,
  many: { objectType: string; objectId: string; batch: number; name: string; next(tx: OrgTx, after: string | null): Promise<string[]>; index(tx: OrgTx, id: string): Promise<IndexWrite> },
): Promise<IndexWrite> {
  let write = NO_WRITE
  for (let after: string | null = null; ; ) {
    const done: { last: string | null; write: IndexWrite } = await env.db.withOrg(
      entry.orgId,
      async (tx) => {
        const ids = await many.next(tx, after)
        let written = NO_WRITE
        for (const id of ids) written = addWrites(written, await many.index(tx, id))
        return { last: ids.length === many.batch ? ids.at(-1)! : null, write: written }
      },
      { name: many.name },
    )
    write = addWrites(write, done.write)
    if (done.last === null) break
    after = done.last
  }
  report(env, many.objectType, many.objectId, write, entry.at)
  return write
}

/** The cases an import wrote: it can write as many as a project holds. */
const indexImport = (env: SearchIndexEnv, entry: SpecsActivityEntry, importId: string): Promise<IndexWrite> =>
  indexMany(env, entry, {
    objectType: 'test_case_import',
    objectId: importId,
    batch: IMPORT_BATCH,
    name: 'specs.search.index_import',
    next: (tx, after) => casesOfImport(tx, entry.projectId, importId, after, IMPORT_BATCH),
    index: indexTestCase,
  })

/** The work items that were taken over from the past of the code and that search does not know yet. Those that are taken back leave it with their rows. */
const indexPastWork = (env: SearchIndexEnv, entry: SpecsActivityEntry): Promise<IndexWrite> =>
  indexMany(env, entry, {
    objectType: 'past_work',
    objectId: entry.objectId,
    batch: PAST_ITEM_BATCH,
    name: 'specs.search.index_past_work',
    next: async (tx, after) =>
      (
        await tx.named('specs.search.past_items')<{ id: string }>`
          select w.id from work_items w
          where w.org_id = ${tx.orgId} and w.project_id = ${entry.projectId} and w.from_past and (${after}::uuid is null or w.id > ${after}::uuid)
            and not exists (select 1 from spec_search_chunks c where c.org_id = w.org_id and c.object_type = 'work_item' and c.object_id = w.id)
          order by w.id limit ${PAST_ITEM_BATCH}`
      ).map((row) => row.id),
    index: indexWorkItem,
  })

/** The skills of a project that search does not know yet. */
const indexProjectSkills = (env: SearchIndexEnv, entry: SpecsActivityEntry): Promise<IndexWrite> =>
  indexMany(env, entry, {
    objectType: 'project_skills',
    objectId: entry.projectId,
    batch: SKILL_BATCH,
    name: 'specs.search.index_project_skills',
    next: async (tx, after) =>
      (
        await tx.named('specs.search.new_skills')<{ id: string }>`
          select d.id from spec_documents d
          where d.org_id = ${tx.orgId} and d.project_id = ${entry.projectId} and d.kind = 'skill' and d.deleted_at is null and (${after}::uuid is null or d.id > ${after}::uuid)
            and not exists (select 1 from spec_search_chunks c where c.org_id = d.org_id and c.document_id = d.id)
          order by d.id limit ${SKILL_BATCH}`
      ).map((row) => row.id),
    index: (tx, id) => indexDocument(tx, id),
  })

/** The chunks one activity row changes (exported for tests). */
export async function indexForActivity(env: SearchIndexEnv, entry: SpecsActivityEntry): Promise<IndexWrite> {
  env.beforeActivityWrite?.(entry)
  const data = (entry.data ?? {}) as Record<string, unknown>
  if (entry.verb === 'specs.test_cases.imported') return indexImport(env, entry, String(data.importId))
  if (entry.verb === 'specs.past_work.changed') return data.change === 'taken_over' ? indexPastWork(env, entry) : NO_WRITE
  if ((PROJECT_SKILL_VERBS as readonly string[]).includes(entry.verb)) return indexProjectSkills(env, entry)
  return indexing((contracts) => env.db.withOrg(
    entry.orgId,
    async (tx) => {
      let write: IndexWrite
      let objectType: string
      let objectId: string
      if (entry.verb.startsWith('specs.comment.')) {
        objectType = 'comment'
        objectId = typeof data.thread_id === 'string' ? data.thread_id : entry.objectId
        write = await indexThread(tx, objectId)
      } else if (entry.verb.startsWith('specs.work_item.')) {
        objectType = 'work_item'
        objectId = entry.objectId
        write = await indexWorkItem(tx, objectId)
      } else if (entry.verb.startsWith('specs.test_case.')) {
        objectType = 'test_case'
        objectId = entry.objectId
        write = await indexTestCase(tx, objectId)
      } else if (entry.verb.startsWith('specs.open_point.')) {
        objectType = 'open_point'
        objectId = entry.objectId
        write = await indexOpenPoint(tx, objectId)
      } else if (entry.verb === 'specs.feedback.created') {
        objectType = 'feedback'
        objectId = entry.objectId
        write = await indexFeedback(tx, objectId)
      } else if ((DOCUMENT_VERBS as readonly string[]).includes(entry.verb)) {
        objectType = 'document'
        objectId = entry.objectId
        write = await indexDocument(tx, objectId, contracts)
      } else if ((RESTORED_DOCUMENT_VERBS as readonly string[]).includes(entry.verb)) {
        objectType = 'document'
        objectId = entry.objectId
        write = await indexRestoredDocument(tx, objectId, contracts)
      } else {
        objectType = 'spec'
        objectId = entry.verb === 'specs.feature.join_taken_back' ? String(data.spec_id) : entry.objectId
        write = await indexSpec(tx, objectId, contracts)
      }
      report(env, objectType, objectId, write, entry.at)
      return write
    },
    { name: 'specs.search.index_activity' },
  ))
}

/** Registers both hooks. Returns a function that removes them. */
export function startSearchIndex(env: SearchIndexEnv): () => void {
  onDocumentMaterialized(SEARCH_HANDLER, async (e) => {
    try {
      await indexing((contracts) => env.db.withOrg(
        e.orgId,
        async (tx) => {
          const write = await indexDocument(tx, e.documentId, contracts)
          report(env, 'document', e.documentId, write, await documentChangedAt(tx, e.documentId))
        },
        { name: 'specs.search.index_document' },
      ))
    } catch (err) {
      env.logger.warn('A document could not be indexed for search', { event: 'specs.search.index_failed', document_id: e.documentId, revision: e.revision, error_name: err instanceof Error ? err.name : typeof err })
    }
  })
  const stopActivity = onSpecsActivity(SEARCH_HANDLER, SEARCH_ACTIVITY_VERBS, (entry) => indexForActivity(env, entry).then(() => undefined))
  return () => {
    offDocumentMaterialized(SEARCH_HANDLER)
    stopActivity()
  }
}
