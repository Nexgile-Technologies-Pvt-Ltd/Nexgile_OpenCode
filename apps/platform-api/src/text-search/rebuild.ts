/**
 * LNG-2: the passages that were indexed before each one's language was told (`search_configs` null) are read again, by
 * the job `search.languages` on the worker, once a minute until none is left; after that a run is one look into two
 * empty indexes.
 *
 * A run takes the passages in batches, finds the file, document, thread, item or test case each belongs to, and reads
 * that one again in a transaction of its organisation: a knowledge file with `rereadFile`, an object of Specs with its
 * indexer, which writes only what differs. Until then a passage is searched as it always was, and a search never waits:
 * it reads the rows as they were before a transaction that is still writing. One that cannot be read is left as English
 * with a warning, so the run ends. The organisations come from `db.system('search.languages')` (ids only;
 * src/SYSTEM_DB_USES.md). While the kill switch `specs.search_languages` is off, nothing is read.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { rereadFile } from '../knowledge/languages.ts'
import { indexDocument, indexing, indexTestCase, indexThread, indexWorkItem, type ContractsRead } from '../specs/search/indexer.ts'

export const SEARCH_LANGUAGES_JOB = 'search.languages'
export const SEARCH_LANGUAGES_EVERY_SECONDS = 60
/** A run stops after this long; the next one goes on. */
export const SEARCH_LANGUAGES_RUN_MS = 45_000
/** Passages looked at to find the next files and objects. */
const BATCH = 500

type Kind = 'file' | 'document' | 'comment' | 'work_item' | 'test_case'

interface Unread {
  orgId: string
  kind: Kind
  /** The knowledge file, document, comment thread, work item or test case. */
  id: string
}

async function unread(db: Pick<Db, 'system'>): Promise<Unread[]> {
  return db.system(
    'search.languages',
    async (tx) => {
      const files = await tx.named('search.languages.unread_files')<Unread>`
        select distinct org_id as "orgId", 'file' as kind, file_id::text as id
        from (select org_id, file_id from knowledge_chunks where search_configs is null order by org_id, file_id limit ${BATCH}) c`
      const objects = await tx.named('search.languages.unread_objects')<Unread>`
        select distinct org_id as "orgId", object_type as kind, case object_type when 'comment' then anchor ->> 'threadId' else object_id::text end as id
        from (select org_id, object_type, object_id, anchor from spec_search_chunks where search_configs is null order by org_id, object_type, object_id limit ${BATCH}) c`
      return [...files, ...objects]
    },
    { name: 'search.languages.unread' },
  )
}

const READ: Readonly<Record<Kind, (tx: OrgTx, id: string, contracts: ContractsRead) => Promise<unknown>>> = {
  file: (tx, id) => rereadFile(tx, id),
  document: indexDocument,
  comment: indexThread,
  work_item: indexWorkItem,
  test_case: indexTestCase,
}

/** Leaves what could not be read as the English it was searched as, so it is not tried again. */
async function giveUp(tx: OrgTx, u: Unread): Promise<void> {
  if (u.kind === 'file') {
    await tx.named('search.languages.give_up_file')`update knowledge_chunks set search_configs = '{english}' where org_id = ${tx.orgId} and file_id = ${u.id}::uuid and search_configs is null`
  } else if (u.kind === 'comment') {
    await tx.named('search.languages.give_up_thread')`
      update spec_search_chunks set search_configs = '{english}'
      where org_id = ${tx.orgId} and object_type = 'comment' and anchor ->> 'threadId' is not distinct from ${u.id} and search_configs is null`
  } else {
    await tx.named('search.languages.give_up_object')`
      update spec_search_chunks set search_configs = '{english}'
      where org_id = ${tx.orgId} and object_type = ${u.kind} and object_id = ${u.id}::uuid and search_configs is null`
  }
}

export interface RebuildResult {
  /** Files, documents, threads, items and test cases read again. */
  objects: number
  failed: number
  /** False when the time or the signal stopped it first. */
  finished: boolean
}

export async function readUnread(db: Db, options: { runMs?: number; signal?: AbortSignal; log?: Pick<Logger, 'warn'> } = {}): Promise<RebuildResult> {
  const until = performance.now() + (options.runMs ?? SEARCH_LANGUAGES_RUN_MS)
  const out: RebuildResult = { objects: 0, failed: 0, finished: false }
  for (;;) {
    const batch = await unread(db)
    if (batch.length === 0) return { ...out, finished: true }
    for (const u of batch) {
      if (options.signal?.aborted || performance.now() >= until) return out
      try {
        await indexing((contracts) => db.withOrg(
          u.orgId,
          async (tx) => {
            await READ[u.kind](tx, u.id, contracts)
            // a passage the indexer did not touch (its file is being deleted) must not come back for ever
            await giveUp(tx, u)
          },
          { name: 'search.languages.read', files: 'platform' },
        ))
        out.objects += 1
      } catch (err) {
        out.failed += 1
        options.log?.warn('A passage could not be read in its language and stays searched as English', { event: 'search.languages_failed', org_id: u.orgId, kind: u.kind, object_id: u.id, err })
        await db.withOrg(u.orgId, (tx) => giveUp(tx, u), { name: 'search.languages.give_up', files: 'platform' })
      }
    }
  }
}

export function registerSearchLanguagesJob(registry: JobRegistry, deps: { enabled(): boolean }): void {
  if (registry.has(SEARCH_LANGUAGES_JOB)) return
  registry.register(SEARCH_LANGUAGES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SEARCH_LANGUAGES_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      if (!deps.enabled()) return
      const r = await readUnread(ctx.db, { signal: ctx.signal, log: ctx.log })
      if (r.objects + r.failed > 0) ctx.log.info('Passages read in their languages', { event: 'search.languages_read', objects: r.objects, failed: r.failed, finished: r.finished })
    },
  })
}
