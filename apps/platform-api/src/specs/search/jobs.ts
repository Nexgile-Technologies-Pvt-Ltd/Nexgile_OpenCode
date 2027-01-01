/**
 * SPC-14's catch-up and gauge.
 *
 * - `specs.search.verify`, every 10 minutes: the documents, threads, work items and messages of Feedback changed in the last hour (and
 *   everything of a spec restored in that hour) are indexed again, organisation by organisation inside
 *   `Db.withOrg`. The indexer compares `text_hash` with the source and writes only what differs, so a chunk a failed
 *   handler or job left stale is fixed here and a current one costs a read. The organisations come from
 *   `db.system('specs.search.verify')` (ids only; apps/platform-api/src/SYSTEM_DB_USES.md). LNG-2: when one of them was
 *   the organisation's first in a language, they are gone through once more, since a short text whose own language is
 *   not certain is read in every language of the organisation.
 *   WLK-4: it looks back to the last time when it came through, up to a week. A change whose own job failed for good while indexing did not
 *   work for a day is in no other list. What cannot be indexed holds up nothing else; the job then fails, and looks at it again.
 *   So are the API contracts without a chunk, with the threads on them: those of before contracts were searched (a contract
 *   has one from the start, of its name).
 *   EAS-5: and the messages of Feedback without a chunk, at most `FEEDBACK_LEFT_OUT` of an organisation each time, the newest first: those of
 *   before their text was searched. The title of an alarm can change without a change of the message, so its `last_at` counts too.
 * - `specs_search_chunks`: the chunks of every organisation, counted at start and then hourly through
 *   `db.system('specs.search.count')` (one count, no label). A failed count keeps the last value.
 */
import { DbUnavailableError, type Db, type OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Lifecycle } from '../../lifecycle.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Gauge } from '../../observability/metrics.ts'
import { orgSearchConfigs } from '../../text-search/store.ts'
import { addWrites, indexDocument, indexFeedback, indexing, indexThread, indexWorkItem, NO_WRITE, wrote, type ContractsRead, type IndexWrite } from './indexer.ts'

export const SEARCH_VERIFY_JOB = 'specs.search.verify'
export const SEARCH_VERIFY_EVERY_SECONDS = 600
/** How far back the verify job looks at least. */
export const SEARCH_VERIFY_WINDOW_MS = 3_600_000
/** And at most, after it did not come through for long: as long as finished jobs are kept. */
export const SEARCH_VERIFY_MOST_MS = 7 * 86_400_000
/** A change is dated when it is written, and seen when its transaction ends. */
const LATE_COMMIT_MS = 600_000
export const SEARCH_CHUNKS_SAMPLE_MS = 3_600_000
/** Messages of Feedback of one organisation that one run of the job writes for the first time. */
export const FEEDBACK_LEFT_OUT = 2_000

export interface SearchVerified {
  organisations: number
  /** Objects read and compared. */
  objects: number
  /** Objects whose chunks differed from their source (now fixed). */
  fixed: number
  write: IndexWrite
}

/** Of `spec_documents d` with `specs s`: an API contract that is not in the index. */
const contractLeftOut = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`
  d.kind = 'contract' and d.deleted_at is null and s.deleted_at is null
  and not exists (select 1 from spec_search_chunks c where c.org_id = d.org_id and c.document_id = d.id and c.object_type = 'document')`

/** Of `feedback_items f`: a message that is not in the index. */
const feedbackLeftOut = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`
  not exists (select 1 from spec_search_chunks c where c.org_id = f.org_id and c.object_type = 'feedback' and c.object_id = f.id)`

type Verified = 'document' | 'thread' | 'work_item' | 'feedback'
const INDEX: Readonly<Record<Verified, (tx: OrgTx, id: string, contracts: ContractsRead) => Promise<IndexWrite>>> = { document: indexDocument, thread: indexThread, work_item: indexWorkItem, feedback: indexFeedback }

/** From when on the changes may not be in the index: since the last run that came through. */
export async function verifyFrom(db: Pick<Db, 'system'>, nowMs: number): Promise<number> {
  const [last] = await db.system(
    'specs.search.verify',
    (tx) => tx.named('specs.search.verify.last')<{ at: Date | null }>`select max(run_at) as at from jobs where kind = ${SEARCH_VERIFY_JOB} and org_id is null and status = 'done'`,
    { name: 'specs.search.verify.last' },
  )
  const at = last?.at ? last.at.getTime() - LATE_COMMIT_MS : 0
  return Math.max(Math.min(at, nowMs - SEARCH_VERIFY_WINDOW_MS), nowMs - SEARCH_VERIFY_MOST_MS)
}

/** Indexes again what changed since `fromMs`; see the file comment. Throws at the end when something could not be indexed. */
export async function verifySearchIndex(db: Db, nowMs: number, fromMs: number = nowMs - SEARCH_VERIFY_WINDOW_MS): Promise<SearchVerified> {
  const since = new Date(fromMs)
  const orgs = await db.system(
    'specs.search.verify',
    (tx) => tx.named('specs.search.verify.orgs')<{ orgId: string }>`
      select org_id as "orgId" from spec_documents where updated_at >= ${since}
      union select org_id from spec_comment_threads where updated_at >= ${since}
      union select org_id from spec_comments where created_at >= ${since} or edited_at >= ${since} or deleted_at >= ${since}
      union select org_id from work_items where updated_at >= ${since}
      union select org_id from specs where updated_at >= ${since}
      union select d.org_id from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id where ${contractLeftOut(tx)}
      union select f.org_id from feedback_items f where f.created_at >= ${since} or f.last_at >= ${since} or ${feedbackLeftOut(tx)}
      order by 1`,
    { name: 'specs.search.verify.orgs' },
  )
  const out: SearchVerified = { organisations: orgs.length, objects: 0, fixed: 0, write: NO_WRITE }
  const failed = new Map<string, unknown>()
  for (const { orgId } of orgs) {
    const changed = await db.withOrg(
      orgId,
      (tx) => tx.named('specs.search.verify.changed')<{ type: Verified; id: string }>`
        select 'document' as type, d.id from spec_documents d
        left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = ${orgId} and (d.updated_at >= ${since} or s.updated_at >= ${since})
        union
        select 'thread', t.id from spec_comment_threads t
        join spec_documents d on d.org_id = t.org_id and d.id = t.document_id
        left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where t.org_id = ${orgId} and (t.updated_at >= ${since} or d.updated_at >= ${since} or s.updated_at >= ${since}
          or exists (select 1 from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id
                     and (c.created_at >= ${since} or c.edited_at >= ${since} or c.deleted_at >= ${since})))
        union
        select 'work_item', w.id from work_items w
        left join specs s on s.org_id = w.org_id and s.id = w.spec_id
        where w.org_id = ${orgId} and (w.updated_at >= ${since} or s.updated_at >= ${since})
        union
        select 'document', d.id from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = ${orgId} and ${contractLeftOut(tx)}
        union
        select 'thread', t.id from spec_comment_threads t
        join spec_documents d on d.org_id = t.org_id and d.id = t.document_id join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where t.org_id = ${orgId} and ${contractLeftOut(tx)}
        union
        select 'feedback', f.id from feedback_items f where f.org_id = ${orgId} and (f.created_at >= ${since} or f.last_at >= ${since})
        union
        select 'feedback', n.id from (select f.id from feedback_items f where f.org_id = ${orgId} and ${feedbackLeftOut(tx)} order by f.created_at desc, f.id limit ${FEEDBACK_LEFT_OUT}) n
        order by 1, 2`,
      { name: 'specs.search.verify.changed' },
    )
    const languages = () => db.withOrg(orgId, (tx) => orgSearchConfigs(tx), { name: 'specs.search.verify.languages' })
    const before = await languages()
    const fixed = new Set<string>()
    const pass = async () => {
      // one transaction per object keeps locks short; the indexer locks the object itself
      for (const object of changed) {
        const write = await indexing((contracts) => db.withOrg(
          orgId,
          (tx) => INDEX[object.type](tx, object.id, contracts),
          { name: 'specs.search.verify.index' },
        )).catch((err: unknown) => {
          // the database is away: the others cannot be indexed now either
          if (err instanceof DbUnavailableError) throw err
          failed.set(object.id, err)
          return NO_WRITE
        })
        if (wrote(write) > 0) fixed.add(object.id)
        out.write = addWrites(out.write, write)
      }
    }
    await pass()
    if (fixed.size > 0 && (await languages()).length > before.length) await pass()
    out.objects += changed.length
    out.fixed += fixed.size
  }
  if (failed.size > 0) throw new Error(`${failed.size} of ${out.objects} changed things could not be indexed; ${out.fixed} others were`, { cause: [...failed.values()][0] })
  return out
}

export function registerSearchJobs(registry: JobRegistry): void {
  if (registry.has(SEARCH_VERIFY_JOB)) return
  registry.register(SEARCH_VERIFY_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SEARCH_VERIFY_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const now = ctx.now().getTime()
      const v = await verifySearchIndex(ctx.db, now, await verifyFrom(ctx.db, now))
      const log = v.fixed > 0 ? ctx.log.warn.bind(ctx.log) : ctx.log.info.bind(ctx.log)
      log('Search index verified', { event: 'specs.search.verified', organisations: v.organisations, objects: v.objects, objects_fixed: v.fixed, chunks_inserted: v.write.inserted, chunks_updated: v.write.updated, chunks_deleted: v.write.deleted })
    },
  })
}

export async function countSearchChunks(db: Pick<Db, 'system'>): Promise<number> {
  const rows = await db.system('specs.search.count', (tx) => tx.named('specs.search.count')<{ n: number }>`select count(*)::float8 as n from spec_search_chunks`)
  return Number(rows[0]?.n ?? 0)
}

export function startSearchChunksGauge(input: { db: Pick<Db, 'system'>; gauge: Pick<Gauge, 'set'>; lifecycle: Pick<Lifecycle, 'onShutdown'>; logger: Pick<Logger, 'warn'>; intervalMs?: number }): { sample(): Promise<void>; stop(): void } {
  let running: Promise<void> | null = null
  const sample = (): Promise<void> =>
    (running ??= (async () => {
      try {
        input.gauge.set(await countSearchChunks(input.db))
      } catch (err) {
        input.logger.warn('Search chunks could not be counted', { event: 'specs.search.chunks_count_failed', err })
      } finally {
        running = null
      }
    })())
  const timer = setInterval(() => void sample(), input.intervalMs ?? SEARCH_CHUNKS_SAMPLE_MS)
  ;(timer as { unref?: () => void }).unref?.()
  void sample()
  const stop = () => clearInterval(timer)
  input.lifecycle.onShutdown('specs_search_chunks sampler', async () => stop())
  return { sample, stop }
}
