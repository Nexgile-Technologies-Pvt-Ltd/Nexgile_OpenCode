/**
 * The two jobs of the personal data in knowledge files (DSI-6.2):
 *
 * - `knowledge.personal_data_sweep`, hourly: a version that waited KNOWLEDGE_HELD_DAYS for a decision is deleted, bytes
 *   and all; the version before it is the current one again, and a file without one goes (`specs.knowledge.personal_data_expired`).
 * - `knowledge.personal_data_review`, every 10 minutes: versions nobody looked at (stored before DSI-6, or while the kill
 *   switch `specs.personal_data` was off) are read once and marked `clear`, `listed` (found: people see a mark and decide,
 *   and meanwhile the file stays as it is) or `unread` (it cannot be read). One at a time, in the places uploads are
 *   converted in; a run starts no further file after REVIEW_RUN_MS and the next one goes on. Images are left out: they
 *   have no text. Once every version was looked at, a run is one query of a partial index.
 *
 * Both find their versions across organisations (`db.system('knowledge.personal_data')`: ids and content types only) and
 * change each in its organisation's transaction. Logs hold ids, kinds and counts, never a value or a file name.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { KNOWLEDGE_HELD_DAYS } from '@nexgile/platform-client'
import { findPersonalData, type PersonalDataFinding } from '@nexgile/shared/personal-data'
import type { AuditSink } from '../../audit/sink.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { noteMarkdown } from '../documents.ts'
import { ExtractError } from '../extractor.ts'
import { recognisedText } from '../file-pages.ts'
import { deleteFile, findFile, lockKnowledge } from '../files.ts'
import { LARGE_FILE_BYTES, withRecognised, type ConversionPlaces, type IngestDeps } from '../ingest.ts'
import { readAgain, storedLimit } from '../long-files.ts'
import { OriginalAway, readOriginal } from '../originals.ts'
import { pagesOf } from '../page-store.ts'
import { takeOut, waitingFile } from '../tree/deletions.ts'
import { lookedFor, personalDataOn, personalDataPolicy } from './policy.ts'
import { discardVersion, listFound, setPersonalData } from './store.ts'

export const PERSONAL_DATA_SWEEP_JOB = 'knowledge.personal_data_sweep'
export const PERSONAL_DATA_SWEEP_EVERY_SECONDS = 3600
export const PERSONAL_DATA_REVIEW_JOB = 'knowledge.personal_data_review'
export const PERSONAL_DATA_REVIEW_EVERY_SECONDS = 600
/** Versions one query of a run finds. */
export const REVIEW_BATCH = 50
/** A run starts no further file after this long; the next run goes on. */
export const REVIEW_RUN_MS = 4 * 60_000
/** Files in a row that could not be read for a reason of ours: the run stops there. */
const FAILED_IN_A_ROW = 3
/** A file whose reading crashed this often is `unread`. */
const CRASHES = 3
const DAY_MS = 86_400_000
const FIRST_ID = '00000000-0000-0000-0000-000000000000'

type JobCtx = Pick<JobContext, 'db' | 'log' | 'signal' | 'now'>

interface Found {
  orgId: string
  fileId: string
  version: number
}

export interface SweepDeps {
  objects: Pick<ObjectsService, 'delete' | 'purge'>
  auditSink?: AuditSink
}

/** KNW-2: also a file that somebody deleted and can still bring back. */
async function deleteForGood(tx: OrgTx, fileId: string): Promise<void> {
  await takeOut(tx, fileId)
  await deleteFile(tx, fileId)
}

/** Deletes the versions that waited too long; answers how many. */
export async function sweepHeld(deps: SweepDeps, ctx: JobCtx): Promise<number> {
  const cutoff = new Date(ctx.now().getTime() - KNOWLEDGE_HELD_DAYS * DAY_MS)
  const due = await ctx.db.system(
    'knowledge.personal_data',
    (tx) => tx.named('knowledge.personal_data.due')<Found>`
      select org_id as "orgId", file_id as "fileId", version from knowledge_versions
      where personal_data = 'held' and personal_data_at < ${cutoff} order by personal_data_at limit 500`,
    { name: 'knowledge.personal_data.due' },
  )
  let deleted = 0
  for (const v of due) {
    ctx.signal.throwIfAborted()
    const purge = await ctx.db.withOrg(
      v.orgId,
      async (tx) => {
        await lockKnowledge(tx)
        const file = (await findFile(tx, v.fileId, { lock: true })) ?? (await waitingFile(tx, v.fileId))
        const [still] = await tx.named('knowledge.personal_data.still_due')`
          select 1 from knowledge_versions where file_id = ${v.fileId} and version = ${v.version} and org_id = ${v.orgId} and personal_data = 'held' and personal_data_at < ${cutoff}`
        if (!file || !still) return null
        await deps.auditSink?.record(
          { action: 'specs.knowledge.personal_data_expired', orgId: v.orgId, actor: { type: 'system', id: PERSONAL_DATA_SWEEP_JOB }, target: { type: 'knowledge_file', id: v.fileId }, outcome: 'success', details: { version: v.version, days: KNOWLEDGE_HELD_DAYS } },
          tx,
        )
        return (await discardVersion(tx, { objects: deps.objects, deleteFile: deleteForGood }, file, v.version, ctx.now().getTime())).purge
      },
      { name: 'knowledge.personal_data.expire', files: 'platform' },
    )
    if (!purge) continue
    for (const id of purge) await deps.objects.purge(v.orgId, id)
    deleted++
    ctx.log.info('A knowledge file nobody decided about was deleted', { event: 'knowledge.personal_data_expired', org_id: v.orgId, file_id: v.fileId, version: v.version })
  }
  return deleted
}

interface Unchecked extends Found {
  objectId: string | null
  isAtSource: boolean
  contentType: string
  sizeBytes: number
  /** The text of a note written in the editor (its current version). */
  isNote: boolean
}

export interface ReviewDeps extends Pick<IngestDeps, 'extractor' | 'enabled' | 'auditSink' | 'long' | 'originals'> {
  objects: Pick<IngestDeps['objects'], 'read'>
  config: Pick<IngestDeps['config'], 'fileMaxBytes'>
}

export type ReviewCounts = Record<'clear' | 'listed' | 'unread' | 'skipped' | 'postponed', number>

export function createReviewHandler(deps: ReviewDeps | (() => ReviewDeps), places: ConversionPlaces, options: { batch?: number; runMs?: number } = {}) {
  const get = typeof deps === 'function' ? deps : () => deps
  const batch = options.batch ?? REVIEW_BATCH
  const crashes = new Map<string, number>()

  return async function review(ctx: JobCtx): Promise<ReviewCounts> {
    const d = get()
    const counts: ReviewCounts = { clear: 0, listed: 0, unread: 0, skipped: 0, postponed: 0 }
    const end = performance.now() + (options.runMs ?? REVIEW_RUN_MS)
    let after = { fileId: FIRST_ID, version: 0 }
    let failed = 0
    for (;;) {
      const next = await unchecked(ctx.db, after, batch)
      for (const v of next) {
        after = { fileId: v.fileId, version: v.version }
        if (!personalDataOn(v.orgId) || !d.enabled(v.orgId)) continue
        ctx.signal.throwIfAborted()
        if (performance.now() > end || failed >= FAILED_IN_A_ROW) return done(counts, 'continues')
        const result = await one(d, ctx, v)
        counts[result]++
        failed = result === 'postponed' ? failed + 1 : 0
      }
      if (next.length < batch) return done(counts, 'finished')
    }

    function done(result: ReviewCounts, status: 'finished' | 'continues'): ReviewCounts {
      if (Object.values(result).some((n) => n > 0)) ctx.log.info('Stored knowledge files checked for personal data', { event: 'knowledge.personal_data_reviewed', status, ...result })
      return result
    }
  }

  async function one(d: ReviewDeps, ctx: JobCtx, v: Unchecked): Promise<keyof ReviewCounts> {
    const found = v.isNote ? await noteFindings(ctx.db, v) : await fileFindings(d, ctx, v)
    if (found === 'postponed') return found
    return ctx.db.withOrg(
      v.orgId,
      async (tx) => {
        const file = await findFile(tx, v.fileId, { lock: true })
        const [same] = await tx.named('knowledge.personal_data.still_unchecked')`
          select 1 from knowledge_versions where file_id = ${v.fileId} and version = ${v.version} and org_id = ${v.orgId} and personal_data is null and object_id is not distinct from ${v.objectId}::uuid`
        // deleted, or an upload that is read right now
        if (!file || !same || (v.version === file.currentVersion && (file.status === 'uploading' || file.status === 'processing'))) return 'skipped'
        const at = { fileId: v.fileId, version: v.version }
        if (found === null) {
          await setPersonalData(tx, at, { state: 'unread', found: [] })
          return 'unread'
        }
        return listFound(tx, d.auditSink, at, lookedFor(await personalDataPolicy(tx), found), PERSONAL_DATA_REVIEW_JOB)
      },
      { name: 'knowledge.personal_data.reviewed', files: 'platform' },
    )
  }

  /** What is in a stored file; null when it cannot be read. */
  async function fileFindings(d: ReviewDeps, ctx: JobCtx, v: Unchecked): Promise<PersonalDataFinding[] | null | 'postponed'> {
    if (!v.objectId && !v.isAtSource) return null
    const key = `${v.fileId}:${v.version}`
    const release = await places.take({ large: v.sizeBytes > LARGE_FILE_BYTES })
    try {
      const bytes = await readOriginal(d, ctx.db, v, { maxBytes: storedLimit(d), size: v.sizeBytes, signal: ctx.signal })
      const { personalData } = await readAgain(d, v.orgId, bytes, v.contentType, ctx.signal)
      crashes.delete(key)
      const found = withRecognised(personalData, await recognisedOf(ctx.db, v))
      if (found) return found
      ctx.log.warn('The extract service is older than this API: deploy it first', { event: 'knowledge.personal_data_postponed', org_id: v.orgId, file_id: v.fileId, version: v.version, error: 'older_converter' })
      return 'postponed'
    } catch (err) {
      if (err instanceof ExtractError) return err.personalData
      if (err instanceof OriginalAway && (err.problem === 'changed' || err.problem === 'gone')) return null
      ctx.signal.throwIfAborted()
      const times = (crashes.get(key) ?? 0) + 1
      ctx.log.warn('A knowledge file could not be checked for personal data', { event: 'knowledge.personal_data_postponed', org_id: v.orgId, file_id: v.fileId, version: v.version, times, error: err instanceof Error ? err.name : 'error' })
      if (times < CRASHES) {
        crashes.set(key, times)
        return 'postponed'
      }
      crashes.delete(key)
      return null
    } finally {
      release()
    }
  }

  /** DRD-5: what was read of its scanned pages. */
  function recognisedOf(db: Db, v: Unchecked): Promise<string> {
    return db.withOrg(v.orgId, async (tx) => recognisedText(await pagesOf(tx, v)), { name: 'knowledge.personal_data.pages', files: 'platform' })
  }

  async function noteFindings(db: Db, v: Unchecked): Promise<PersonalDataFinding[]> {
    const markdown = await db.withOrg(
      v.orgId,
      async (tx) => {
        const file = await findFile(tx, v.fileId)
        return file?.documentId ? await noteMarkdown(tx, file.documentId) : ''
      },
      { name: 'knowledge.personal_data.note', files: 'platform' },
    )
    return findPersonalData(markdown)
  }
}

async function unchecked(db: Db, after: { fileId: string; version: number }, limit: number): Promise<Unchecked[]> {
  return db.system(
    'knowledge.personal_data',
    (tx) => tx.named('knowledge.personal_data.unchecked')<Unchecked>`
      select v.org_id as "orgId", v.file_id as "fileId", v.version, v.object_id as "objectId", v.original_ref is not null as "isAtSource", v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes",
        f.document_id is not null and v.version = f.current_version as "isNote"
      from knowledge_versions v
      join knowledge_files f on f.org_id = v.org_id and f.id = v.file_id
      left join objects o on o.org_id = v.org_id and o.id = v.object_id
      where v.personal_data is null and v.content_type not like 'image/%' and (v.file_id, v.version) > (${after.fileId}::uuid, ${after.version}::int)
        and (o.state = 'ready' or f.document_id is not null)
        and f.status <> 'deleted' and not (v.version = f.current_version and f.status in ('uploading', 'processing'))
      order by v.file_id, v.version limit ${limit}`,
    { name: 'knowledge.personal_data.unchecked' },
  )
}

/** Registers both jobs with the worker; `places` are the ones uploads are converted in. */
export function registerPersonalDataJobs(registry: JobRegistry, deps: ReviewDeps & SweepDeps, places: ConversionPlaces): void {
  registry.register(PERSONAL_DATA_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: PERSONAL_DATA_SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      await sweepHeld(deps, ctx)
    },
  })
  const review = createReviewHandler(deps, places)
  registry.register(PERSONAL_DATA_REVIEW_JOB, {
    samplePayload: {},
    schedule: { everySeconds: PERSONAL_DATA_REVIEW_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await review(ctx)
    },
  })
}
