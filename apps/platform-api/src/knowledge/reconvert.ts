/**
 * Reading files again after the converter improved (DRD-1 step 5). A file's text and reading report are from the
 * converter of the day it was uploaded; `knowledge_versions.converter_version` says which. When
 * `KNOWLEDGE_CONVERTER_VERSION` went up, an operator starts the job `knowledge.reconvert` for an organisation, or for
 * all (`bun run admin knowledge reconvert`, docs/runbooks/specs-knowledge.md).
 *
 * - **Which files**: the `ready` files whose current version an older converter read, or one from before the version was
 *   kept. Not notes written in the editor (their text is their document's). An image is not converted: since DRD-5 the
 *   text in it is read (`knowledge.recognise`), so one from before that gets its page and the job.
 * - **One run** takes up to `RECONVERT_BATCH` files in the order of their ids, stops after `RECONVERT_RUN_MS`, and
 *   queues the next run in the same organisation while files are left. A run waits for a conversion place like an
 *   upload does (`ingest.ts`), and one instance runs one at a time, so that uploads and other jobs go on.
 * - **One file**: the stored bytes are converted and checked for secrets; in one transaction its chunks and report are
 *   replaced. Until then search finds the old text, and the file is `ready` all the time. A file that changed meanwhile
 *   (a new version, a delete, a note opened in the editor, another run) is left as it is.
 * - **The labels that the bytes carry** (SRC-15) are stored before anything else. A file that one of them says not to copy is
 *   left to the job that takes its contents (labels/contents.ts).
 * - **A file that now fails, or is refused by the secret check**, keeps its text and gets the note `reconvert_failed`;
 *   it counts as read by this converter, so it is not tried again until the next one.
 * - **What says nothing about the file** (the extract service does not answer or is older than this API, the store does
 *   not answer) changes nothing: the file is left for a later run, and after `POSTPONED_IN_A_ROW` of them the run
 *   stops. The next one waits 10 minutes, then twice as long each time; after `RECONVERT_TRIES` such
 *   runs without a file converted in between, the job gives up (`knowledge.reconvert_gave_up`) and the operator starts it again.
 * - While the kill switch `specs.knowledge` is off the job waits, as an upload's does.
 * - **Files whose bytes stay at their source** (SRC-11) are not part of the operator's run. The end of a sync queues the job
 *   for them, once a day for a source (`source-files.ts`), with how many files it may read (`left`). One that changed there, or
 *   is gone, is left for the next sync; a source that asks for time is asked again then, and one that does not answer is
 *   left alone until the next day.
 *
 * Logs hold ids, counts and codes, never a file's name or text.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import type { KnowledgeReadingNote } from '@nexgile/platform-client'
import { orgIdForSlug } from '../beta/allowlist.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import type { Counter } from '../observability/metrics.ts'
import { hasAttached } from './attached-files.ts'
import { nameLeftOut } from './attachments.ts'
import { ExtractError, type ExtractResult } from './extractor.ts'
import { IMAGE_PAGE } from './file-pages.ts'
import { findingOf, hideInFile, recordHidden, refusesSecretFiles, SecretsRefused } from './hide-secrets.ts'
import { storeInsideLabels } from './labels/found.ts'
import { labelsInside } from './labels/inside.ts'
import { LARGE_FILE_BYTES, storeConversion, SWITCH_OFF_WAIT_MS, withPages, withRecognised, type ConversionPlaces, type IngestDeps } from './ingest.ts'
import { readAgain, storedLimit } from './long-files.ts'
import { isKnowledgeImageType } from './limits.ts'
import { OriginalAway, readOriginal, type Originals } from './originals.ts'
import { lookedFor, personalDataOn, personalDataPolicy } from './personal-data/policy.ts'
import { listFound } from './personal-data/store.ts'
import { enqueueAttachments, enqueueLabelContents, enqueueReconvert, INGEST_MAX_ATTEMPTS, RECONVERT_JOB } from './queue.ts'
import { KNOWLEDGE_CONVERTER_VERSION, parseReadingReport } from './reading-report.ts'
import { storeReadingReport } from './report-store.ts'
import { filesOfSource } from './source-files.ts'

/** Files of one run. */
export const RECONVERT_BATCH = 50
/** A run starts no further file after this long; the next run goes on. */
export const RECONVERT_RUN_MS = 4 * 60_000
/** Files in a row that could not be read for a reason of ours: the run stops there. */
export const POSTPONED_IN_A_ROW = 3
/** Such runs in a row, before the job gives up. */
export const RECONVERT_TRIES = 6
/** Another run of this instance is busy: this one looks again after this long. */
export const RECONVERT_BUSY_WAIT_MS = 2 * 60_000
/** `--all`: an organisation's first run starts after this long for each file of the organisations before it. */
export const RECONVERT_FILE_MS = 1000

const FIRST_ID = '00000000-0000-0000-0000-000000000000'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ReconvertDeps extends Pick<IngestDeps, 'extractor' | 'enabled' | 'scans' | 'auditSink' | 'long'> {
  objects: Pick<IngestDeps['objects'], 'read'>
  originals?: Originals
  config: Pick<IngestDeps['config'], 'fileMaxBytes'>
  metrics?: {
    /** `knowledge_reconvert_total{result}`. */
    files: Pick<Counter, 'inc'>
    notes: Pick<Counter, 'inc'>
  }
}

/** What one file came to: read again, kept as it was with the note, changed by someone else meanwhile, or left for later. */
export type ReconvertResult = 'converted' | 'kept' | 'skipped' | 'postponed'
export type ReconvertCounts = Record<ReconvertResult, number>
export interface ReconvertRun extends ReconvertCounts {
  status: 'finished' | 'continues' | 'waiting' | 'gave_up'
}

interface Candidate {
  fileId: string
  version: number
  /** Null: its bytes are at its source (SRC-11). */
  objectId: string | null
  contentType: string
  sizeBytes: number
}

/** The files the job takes, for a query with `knowledge_files f` and its current `knowledge_versions v`. */
const toReadAgain = (tx: Pick<Tx, 'fragment'>) => tx.fragment`
  f.status = 'ready' and f.document_id is null and coalesce(v.converter_version, 0) < ${KNOWLEDGE_CONVERTER_VERSION}`

/** The next of them after `after`, in the order of their ids: of one source that keeps the text only, or all that are stored. */
async function candidates(tx: OrgTx, after: string, limit: number, sourceId: string | undefined): Promise<Candidate[]> {
  if (sourceId !== undefined) {
    return tx.named('knowledge.reconvert.next_at_source')<Candidate>`
      with recursive ${filesOfSource(tx, sourceId)}
      select f.id as "fileId", v.version, v.object_id as "objectId", v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes"
      from mine join knowledge_files f on f.id = mine.id and f.org_id = ${tx.orgId}
        join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      where f.id > ${after}::uuid and ${toReadAgain(tx)} and v.original_ref is not null
      order by f.id limit ${limit}`
  }
  return tx.named('knowledge.reconvert.next')<Candidate>`
    select f.id as "fileId", v.version, v.object_id as "objectId", v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes"
    from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.id > ${after}::uuid and ${toReadAgain(tx)} and v.original_ref is null
    order by f.id limit ${limit}`
}

/**
 * Locks the file and answers where it is, or null when this conversion is no longer its text: deleted, a newer version,
 * a note opened in the editor, or read by this converter already.
 */
async function lockUnchanged(tx: OrgTx, file: Candidate): Promise<{ projectId: string | null; report: unknown; personalData: string | null } | null> {
  const [row] = await tx.named('knowledge.reconvert.lock')<{ status: string; currentVersion: number; documentId: string | null; projectId: string | null }>`
    select status, current_version as "currentVersion", document_id as "documentId", project_id as "projectId"
    from knowledge_files where id = ${file.fileId} and org_id = ${tx.orgId} for no key update`
  if (!row || row.status !== 'ready' || row.currentVersion !== file.version || row.documentId !== null) return null
  const [version] = await tx.named('knowledge.reconvert.version')<{ converterVersion: number | null; report: unknown; personalData: string | null }>`
    select converter_version as "converterVersion", reading_report as report, personal_data as "personalData"
    from knowledge_versions where file_id = ${file.fileId} and org_id = ${tx.orgId} and version = ${file.version}`
  if (!version || (version.converterVersion ?? 0) >= KNOWLEDGE_CONVERTER_VERSION) return null
  return { projectId: row.projectId, report: version.report, personalData: version.personalData }
}

interface Payload {
  /** The run goes on after this file. */
  after: string
  /** Runs before this one, in a row, that converted nothing. */
  tries: number
  /** SRC-11: only files of this source, whose bytes are there, and at most `left` of them. */
  sourceId?: string
  left?: number
}

function parsePayload(payload: Record<string, unknown>): Payload {
  const after = payload.after ?? FIRST_ID
  const tries = payload.tries ?? 0
  const { sourceId, left } = payload
  if (sourceId !== undefined && (typeof sourceId !== 'string' || !UUID.test(sourceId) || typeof left !== 'number' || !Number.isInteger(left))) throw new TypeError(`${RECONVERT_JOB}: payload needs sourceId and left`)
  if (typeof after !== 'string' || !UUID.test(after) || typeof tries !== 'number' || !Number.isInteger(tries) || tries < 0) throw new TypeError(`${RECONVERT_JOB}: payload needs after and tries`)
  return { after, tries, ...(sourceId === undefined ? {} : { sourceId: sourceId as string, left: left as number }) }
}

type ReconvertContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now'>

export function createReconvertHandler(deps: ReconvertDeps | (() => ReconvertDeps), places: ConversionPlaces, options: { batch?: number; runMs?: number } = {}) {
  const get = typeof deps === 'function' ? deps : () => deps
  const batch = options.batch ?? RECONVERT_BATCH
  const runMs = options.runMs ?? RECONVERT_RUN_MS
  let running = false

  return async function reconvert(payload: Record<string, unknown>, ctx: ReconvertContext): Promise<ReconvertRun> {
    const d = get()
    if (!ctx.orgId) throw new TypeError(`${RECONVERT_JOB}: the job has no organisation`)
    const orgId = ctx.orgId
    const { after, tries, sourceId, left = Number.POSITIVE_INFINITY } = parsePayload(payload)
    const ofSource = (used: number) => (sourceId === undefined ? {} : { sourceId, left: left - used })
    const counts: ReconvertCounts = { converted: 0, kept: 0, skipped: 0, postponed: 0 }

    const again = async (next: Payload, waitMs: number): Promise<void> => {
      await ctx.db.withOrg(orgId, (tx) => enqueueReconvert(tx, { orgId, ...next, ...(waitMs > 0 ? { runAt: new Date(ctx.now().getTime() + waitMs) } : {}) }), { name: 'knowledge.reconvert.again', files: 'platform' })
    }
    const wait = async (reason: 'switch_off' | 'busy', waitMs: number): Promise<ReconvertRun> => {
      await again({ after, tries, ...ofSource(0) }, waitMs)
      ctx.log.info('Reading knowledge files again waits', { event: 'knowledge.reconvert_waiting', reason })
      return { status: 'waiting', ...counts }
    }
    if (!d.enabled(orgId)) return wait('switch_off', SWITCH_OFF_WAIT_MS)
    if (running) return wait('busy', RECONVERT_BUSY_WAIT_MS)

    running = true
    const started = performance.now()
    try {
      const files = await ctx.db.withOrg(orgId, (tx) => candidates(tx, after, Math.min(batch, left), sourceId), { name: 'knowledge.reconvert.next', files: 'platform' })
      let reached = after
      /** The last file before the ones in a row that could not be read. */
      let resumeAt = after
      let inARow = 0
      let read = 0
      /** SRC-11: until when the source wants no further request. */
      let until: Date | null = null
      let out = files.length < batch
      for (const file of files) {
        ctx.signal.throwIfAborted()
        // each run reads one file at least: one that only looked for files on a busy database would start itself again for ever
        if ((read > 0 && performance.now() - started > runMs) || !d.enabled(orgId)) {
          out = false
          break
        }
        const result = await one(d, ctx, orgId, file)
        if (result instanceof Date) {
          until = result
          break
        }
        read += 1
        counts[result] += 1
        d.metrics?.files.inc({ result })
        reached = file.fileId
        if (result === 'postponed') {
          inARow += 1
          if (inARow >= POSTPONED_IN_A_ROW) break
        } else {
          inARow = 0
          resumeAt = reached
        }
      }

      const stopped = inARow >= POSTPONED_IN_A_ROW
      const progress = counts.converted + counts.kept > 0
      const finish = (status: ReconvertRun['status']): ReconvertRun => {
        ctx.log.info('Knowledge files read again', { event: 'knowledge.reconvert_finished', status, ...counts, duration_ms: Math.round(performance.now() - started) })
        return { status, ...counts }
      }
      if (sourceId !== undefined) {
        // what is left after this, or after a source that did not answer, comes on another day
        if (stopped || (out && !until) || read >= left) return finish(stopped ? 'gave_up' : 'finished')
        await again({ after: reached, tries: 0, ...ofSource(read) }, until ? Math.max(0, until.getTime() - ctx.now().getTime()) : 0)
        return finish(until ? 'waiting' : 'continues')
      }
      if (!stopped && !out) {
        // more after the last file: at once, with the postponed ones left for a later pass
        await again({ after: reached, tries: progress ? 0 : tries }, 0)
        return finish('continues')
      }
      // Stopped, or at the end of the list: are any left that could not be read?
      const isLeft = stopped || (await ctx.db.withOrg(orgId, (tx) => candidates(tx, FIRST_ID, 1, undefined), { name: 'knowledge.reconvert.next', files: 'platform' })).length > 0
      if (!isLeft) return finish('finished')
      const failed = progress ? 1 : tries + 1
      if (failed >= RECONVERT_TRIES) {
        ctx.log.warn('Knowledge files could not be read again; start the command again once the converter answers', { event: 'knowledge.reconvert_gave_up', tries })
        return finish('gave_up')
      }
      await again({ after: stopped ? resumeAt : FIRST_ID, tries: failed }, SWITCH_OFF_WAIT_MS * 2 ** (failed - 1))
      return finish('waiting')
    } finally {
      running = false
    }
  }

  /** SRC-15: stores the labels that the bytes carry; whether one of them says that the file is not kept here. */
  function mustGo(ctx: ReconvertContext, orgId: string, file: Candidate, bytes: Uint8Array): Promise<boolean> {
    const inside = labelsInside(bytes, file.contentType)
    return ctx.db.withOrg(
      orgId,
      async (tx) => {
        if (!(await lockUnchanged(tx, file)) || !(await storeInsideLabels(tx, file.fileId, inside)).noCopy) return false
        await enqueueLabelContents(tx)
        return true
      },
      { name: 'knowledge.reconvert.labels', files: 'platform' },
    )
  }

  /** A date: the source of the file wants no request before then (SRC-11). */
  async function one(d: ReconvertDeps, ctx: ReconvertContext, orgId: string, file: Candidate): Promise<ReconvertResult | Date> {
    const fields = { file_id: file.fileId, version: file.version }
    if (isKnowledgeImageType(file.contentType)) return image(d, ctx, orgId, file)
    let read: ExtractResult
    const release = await places.take({ large: file.sizeBytes > LARGE_FILE_BYTES })
    try {
      const bytes = await readOriginal(d, ctx.db, { orgId, ...file }, { maxBytes: storedLimit(d), size: file.sizeBytes, signal: ctx.signal })
      if (await mustGo(ctx, orgId, file, bytes)) return 'skipped'
      read = await readAgain(d, orgId, bytes, file.contentType, ctx.signal)
    } catch (err) {
      if (err instanceof ExtractError) return keep(ctx, orgId, file, { reason: err.reason })
      if (err instanceof OriginalAway && err.until) return err.until
      if (err instanceof OriginalAway && err.problem !== 'unavailable') return 'skipped'
      ctx.signal.throwIfAborted()
      ctx.log.warn('A knowledge file could not be read again for now', { event: 'knowledge.reconvert_postponed', ...fields, error: err instanceof Error ? err.name : 'error' })
      return 'postponed'
    } finally {
      release()
    }
    if ((read.converterVersion ?? 0) < KNOWLEDGE_CONVERTER_VERSION) {
      ctx.log.warn('The extract service is older than this API: deploy it first', { event: 'knowledge.reconvert_postponed', ...fields, error: 'older_converter' })
      return 'postponed'
    }
    // DRD-9: a line that only the improved converter reads can look like a secret
    const own = hideInFile(read)
    if (own.refuse) return keep(ctx, orgId, file, { reason: 'refused', ...own.refuse })

    const stored = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const now = await lockUnchanged(tx, file)
        if (!now) return null
        const before = parseReadingReport(now.report)
        const hiddenBefore = before.find((note) => note.code === 'hidden_lines')
        // a file that was read before the organisation asked for that keeps being read
        if (own.hidden[0] && !hiddenBefore && (await refusesSecretFiles(tx))) throw new SecretsRefused(findingOf(own.hidden[0]))
        const done = await storeConversion(tx, { fileId: file.fileId, version: file.version, projectId: now.projectId, contentType: file.contentType }, { ...own.read, hidden: own.hidden }, d.scans)
        // DSI-6: what only the improved converter reads (a table, a text box) can hold personal data nobody knew of
        const found = withRecognised(read.personalData, done.recognised)
        if (found && personalDataOn(orgId) && (now.personalData === null || now.personalData === 'clear' || now.personalData === 'unread')) {
          await listFound(tx, d.auditSink, { fileId: file.fileId, version: file.version }, lookedFor(await personalDataPolicy(tx), found), RECONVERT_JOB)
        }
        const hiddenNow = done.report.find((note) => note.code === 'hidden_lines')
        if (hiddenNow && hiddenNow.places.join() !== hiddenBefore?.places.join()) await recordHidden(tx, d.auditSink, { fileId: file.fileId, version: file.version }, own.hidden, RECONVERT_JOB)
        // DRD-11: the attached files that did not fit are not read again, so their note stays (one a person deleted would come back)
        const leftOut = before.find((note) => note.code === 'attachments_left_out')
        if (leftOut) await nameLeftOut(tx, file.fileId, file.version, leftOut.places)
        // those of a PDF that nobody had seen before become files now
        if (hasAttached(file.contentType, done.report) && !hasAttached(file.contentType, before)) await enqueueAttachments(tx, { fileId: file.fileId, version: file.version })
        return { ...done, before }
      },
      { name: 'knowledge.reconvert.store', files: 'platform' },
    ).catch((err: unknown) => {
      if (err instanceof SecretsRefused) return err.finding
      throw err
    })
    if (!stored) return 'skipped'
    if ('rule' in stored) return keep(ctx, orgId, file, { reason: 'refused', ...stored })
    // each code once a file: the ones its first reading did not count
    for (const note of stored.report) if (!stored.before.some((n) => n.code === note.code)) get().metrics?.notes.inc({ code: note.code })
    ctx.log.debug('Knowledge file read again', { event: 'knowledge.reconverted', ...fields, chars: stored.chars, chunks: stored.chunks, reading_notes: stored.report.map((n) => n.code) })
    return 'converted'
  }

  /** Its text is its name and description; the text in it is for `knowledge.recognise` to read, once. */
  async function image(d: ReconvertDeps, ctx: ReconvertContext, orgId: string, file: Candidate): Promise<ReconvertResult> {
    const stored = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const now = await lockUnchanged(tx, file)
        if (!now) return false
        const { report } = await withPages(tx, d.scans, file, { own: '', report: [], pages: IMAGE_PAGE })
        await storeReadingReport(tx, { fileId: file.fileId, version: file.version, report, converterVersion: KNOWLEDGE_CONVERTER_VERSION })
        return true
      },
      { name: 'knowledge.reconvert.image', files: 'platform' },
    )
    return stored ? 'converted' : 'skipped'
  }

  /** The file keeps its text; its report says that it could not be read again. */
  async function keep(ctx: ReconvertContext, orgId: string, file: Candidate, why: { reason: string; rule?: string; line?: number; page?: number }): Promise<ReconvertResult> {
    const note: KnowledgeReadingNote = { code: 'reconvert_failed', count: 1, places: [] }
    const kept = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const now = await lockUnchanged(tx, file)
        if (!now) return false
        const report = [...parseReadingReport(now.report).filter((n) => n.code !== note.code), note]
        await storeReadingReport(tx, { fileId: file.fileId, version: file.version, report, converterVersion: KNOWLEDGE_CONVERTER_VERSION })
        return true
      },
      { name: 'knowledge.reconvert.keep', files: 'platform' },
    )
    if (!kept) return 'skipped'
    get().metrics?.notes.inc({ code: note.code })
    ctx.log.warn('A knowledge file could not be read again and keeps its text', { event: 'knowledge.reconvert_kept', file_id: file.fileId, version: file.version, ...why })
    return 'kept'
  }
}

/** Registers `knowledge.reconvert` with the worker; `places` are the ones uploads are converted in. */
export function registerReconvertJob(registry: JobRegistry, deps: ReconvertDeps | (() => ReconvertDeps), places: ConversionPlaces): void {
  const reconvert = createReconvertHandler(deps, places)
  registry.register(RECONVERT_JOB, {
    samplePayload: { after: '0195d8a4-6c1e-7a00-8000-000000000001', tries: 0 },
    maxAttempts: INGEST_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      await reconvert(payload, ctx)
    },
  })
}

// ---- The operator's command (`bun run admin knowledge reconvert`) ----------------------------------------------------

/** No organisation has the slug. */
export class ReconvertOrgNotFound extends Error {
  override readonly name = 'ReconvertOrgNotFound'
}

export interface ReconvertPlan {
  /** Organisations with files to read again, in the order of their ids, and how many each has. */
  orgs: Array<{ orgId: string; files: number }>
  files: number
}

/** The files the job would take, counted for one organisation or for all (ids and counts only). */
export async function planReconvert(db: Db, slug: string | null): Promise<ReconvertPlan> {
  const orgs = await db.system(
    'knowledge.reconvert',
    async (tx) => {
      const only = slug === null ? null : await orgIdForSlug(tx, slug)
      if (slug !== null && !only) throw new ReconvertOrgNotFound(`no organisation has the slug "${slug.slice(0, 40)}"`)
      return tx.named('knowledge.reconvert.count')<{ orgId: string; files: number }>`
        select f.org_id as "orgId", count(*)::int as files
        from knowledge_files f
        join organizations o on o.id = f.org_id and o.deleted_at is null
        join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
        where (${only}::uuid is null or f.org_id = ${only}::uuid) and ${toReadAgain(tx)} and v.original_ref is null
        group by f.org_id order by f.org_id`
    },
    { name: 'knowledge.reconvert.count' },
  )
  return { orgs: orgs.map((o) => ({ orgId: o.orgId, files: o.files })), files: orgs.reduce((n, o) => n + o.files, 0) }
}

/**
 * Queues the job in each organisation of the plan, except where one is queued or running already. The first runs are
 * spread by the number of files before them, so that they do not all wait for the same places.
 */
export async function startReconvert(db: Db, plan: ReconvertPlan, now: Date): Promise<{ started: number; already: number }> {
  let started = 0
  let before = 0
  for (const { orgId, files } of plan.orgs) {
    const runAt = new Date(now.getTime() + before * RECONVERT_FILE_MS)
    const queued = await db.withOrg(
      orgId,
      async (tx) => {
        // one start at a time in an organisation, so that two commands do not both see no job
        await tx.named('knowledge.reconvert.start_lock')`select pg_advisory_xact_lock(hashtextextended(${`knowledge.reconvert:${orgId}`}, 0))`
        // one that reads the files of a single source after its sync leaves out the others
        const [live] = await tx.named('knowledge.reconvert.live')<{ id: string }>`
          select id from jobs where org_id = ${orgId} and kind = ${RECONVERT_JOB} and status in ('queued', 'running', 'failed') and payload ->> 'sourceId' is null limit 1`
        if (live) return false
        await enqueueReconvert(tx, { orgId, after: FIRST_ID, tries: 0, runAt })
        return true
      },
      { name: 'knowledge.reconvert.start', files: 'platform' },
    )
    if (queued) started += 1
    before += files
  }
  return { started, already: plan.orgs.length - started }
}
