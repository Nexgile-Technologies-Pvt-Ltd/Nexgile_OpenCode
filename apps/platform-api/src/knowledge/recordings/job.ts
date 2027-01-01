/**
 * The jobs that write recorded meetings down (DRD-14).
 *
 * - `knowledge.transcribe` `{ fileId, version }`, queued by the ingest job when it meets a recording. The speech models
 *   hear five minutes at a time; each stretch is stored as soon as it is written down, so that a run that stops loses one
 *   at most. A run takes no further stretch after TRANSCRIBE_RUN_MS and queues the next one, which goes on after the last
 *   stretch. At the end the transcript takes the recording's place: the version is Markdown from then on, and the ingest
 *   job reads it like any other text (secrets, personal data, search). The recording is deleted right after that, unless
 *   the organisation keeps recordings.
 * - `knowledge.transcribe_due`, every 10 minutes: queues the first job for recordings that wait and have none (the switch
 *   was off, or nobody could write them down), and deletes those that nobody wrote down within
 *   KNOWLEDGE_RECORDING_WAIT_DAYS days, failed ones too.
 *
 * One recording at a time for each instance, after all other work that is due. Logs hold ids, lengths and counts, never a
 * name or a word that is said.
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { isKnowledgeRecordingType, KNOWLEDGE_RECORDING_WAIT_DAYS } from '@nexgile/platform-client/schemas/knowledge-recordings'
import type { AuditSink } from '../../audit/sink.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import { transcriptMarkdown } from '@nexgile/file-readers/transcript-text'
import { ExtractUnavailable } from '../extractor.ts'
import { lockKnowledgeOf } from '../files.ts'
import { failVersion } from '../ingest.ts'
import { ownerRefOf } from '../object-ref.ts'
import type { VersionRef } from '../page-store.ts'
import { enqueueIngest, enqueueTranscribe, INGEST_MAX_ATTEMPTS, TRANSCRIBE_JOB } from '../queue.ts'
import { recordRecording } from './events.ts'
import type { RecordingFailure } from './protocol.ts'
import { deleteWaiting, finishRecording, forgetRecordingParts, keepsRecordings, partsOf, savePart } from './store.ts'
import { CannotWriteDown, type KnowledgeTranscriber } from './transcriber.ts'
import type { HeardLine, Speakers } from './write-down.ts'

/** A run starts no further stretch after this long; the next run goes on. */
export const TRANSCRIBE_RUN_MS = 10 * 60_000
export const TRANSCRIBE_DUE_JOB = 'knowledge.transcribe_due'
export const TRANSCRIBE_DUE_EVERY_SECONDS = 600
/** Recordings one query of `knowledge.transcribe_due` finds. */
const DUE_BATCH = 200
const DAY_MS = 86_400_000

export interface TranscribeDeps {
  objects: Pick<ObjectsService, 'read' | 'delete' | 'purge' | 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload'>
  transcriber: KnowledgeTranscriber
  /** The switches `specs.knowledge` and `specs.knowledge_recordings` for the organisation. */
  enabled(orgId: string): boolean
  auditSink?: AuditSink
  metrics?: {
    /** `knowledge_recordings_total{result}`. */
    recordings: Pick<Counter, 'inc'>
    /** `knowledge_recording_pace_seconds`: the time one minute of a recording takes. */
    pace: Pick<Histogram, 'observe'>
  }
}

/** `written`: the transcript took its place; `continues`: the next run goes on; `waiting`: for the switch or for somebody who can write it down. */
export type TranscribeOutcome = 'written' | 'continues' | 'waiting' | 'failed' | 'skipped'

interface Waiting {
  objectId: string
  contentType: string
  name: string
  uploadedBy: string | null
}

/** The version while it is a recording that waits; null once the file is gone, has a newer version, or is something else. */
async function waitingNow(tx: OrgTx, at: VersionRef, opts: { lock: boolean }): Promise<Waiting | null> {
  if (opts.lock) await tx.named('knowledge.transcribe.lock')`select 1 from knowledge_files where id = ${at.fileId} and org_id = ${tx.orgId} for no key update`
  const [row] = await tx.named('knowledge.transcribe.load')<Omit<Waiting, 'objectId'> & { objectId: string | null }>`
    select v.object_id as "objectId", v.content_type as "contentType", f.name, v.uploaded_by as "uploadedBy"
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
    where f.id = ${at.fileId} and f.org_id = ${tx.orgId} and f.current_version = ${at.version} and f.status = 'processing'`
  return row?.objectId && isKnowledgeRecordingType(row.contentType) ? { ...row, objectId: row.objectId } : null
}

function parsePayload(payload: Record<string, unknown>): VersionRef {
  const { fileId, version } = payload
  if (typeof fileId !== 'string' || typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new TypeError(`${TRANSCRIBE_JOB}: payload needs fileId and version`)
  return { fileId, version }
}

/** `Meeting.mp4` is `Meeting.md` once it is a transcript; only the name a download gets, the file keeps its own. */
const transcriptName = (name: string) => `${name.replace(/\.[a-z0-9]{2,4}$/i, '')}.md`

/** The recording changed or went while its transcript was stored. */
class RecordingChanged extends Error {}

type TranscribeContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'attempt' | 'maxAttempts'>

export function createTranscribeHandler(deps: TranscribeDeps, options: { runMs?: number } = {}) {
  const runMs = options.runMs ?? TRANSCRIBE_RUN_MS

  return async function transcribe(payload: Record<string, unknown>, ctx: TranscribeContext): Promise<TranscribeOutcome> {
    if (!ctx.orgId) throw new TypeError(`${TRANSCRIBE_JOB}: the job has no organisation`)
    const orgId = ctx.orgId
    const at = parsePayload(payload)
    const fields = { file_id: at.fileId, version: at.version }
    if (!deps.enabled(orgId)) return 'waiting'
    const start = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const file = await waitingNow(tx, at, { lock: false })
        return file && { file, parts: await partsOf(tx, at) }
      },
      { name: 'knowledge.transcribe.load', files: 'platform' },
    )
    if (!start) {
      ctx.log.debug('Writing a recording down was skipped', { event: 'knowledge.transcribe_skipped', ...fields })
      return 'skipped'
    }
    if (!(await deps.transcriber.isReady())) return 'waiting'

    const { file } = start
    const lines: HeardLine[] = start.parts.flatMap((part) => part.lines)
    const from = start.parts.at(-1)?.toSeconds ?? 0
    const started = performance.now()
    let doneSeconds = from
    let outcome: TranscribeOutcome
    try {
      outcome = await hear()
    } catch (err) {
      ctx.signal.throwIfAborted()
      const isLast = ctx.attempt >= Math.min(ctx.maxAttempts, INGEST_MAX_ATTEMPTS)
      if (err instanceof CannotWriteDown) outcome = await fail(err.reason)
      else if (!isLast) throw err
      // nobody could try: the job that looks for waiting recordings queues it again
      else if (err instanceof ExtractUnavailable) outcome = 'waiting'
      else outcome = await fail('convert_error')
      if (outcome === 'waiting') ctx.log.warn('Writing a recording down gave up for now', { event: 'knowledge.transcribe_gave_up', ...fields, error: err instanceof Error ? err.name : 'error' })
    }
    deps.metrics?.recordings.inc({ result: outcome })
    ctx.log.info('A run over a recorded meeting ended', { event: 'knowledge.transcribed', ...fields, status: outcome, from_seconds: Math.round(from), done_seconds: Math.round(doneSeconds), duration_ms: Math.round(performance.now() - started) })
    return outcome

    /** Hears the recording from where the last run ended, until its end or until the time is over. */
    async function hear(): Promise<TranscribeOutcome> {
      const recording = await deps.objects.read(orgId, file.objectId)
      const heard = deps.transcriber.writeDown(recording, { from, earlier: lines.map(({ start: a, end, voice }) => ({ start: a, end, voice })) }, { signal: ctx.signal })
      let before = performance.now()
      try {
        for (;;) {
          const next = await heard.next()
          if (next.done) return await finish(next.value)
          const stretch = next.value
          const isOver = performance.now() - started >= runMs && stretch.to < stretch.seconds
          const isHere = await ctx.db.withOrg(
            orgId,
            async (tx) => {
              if (!(await waitingNow(tx, at, { lock: true })) || !(await savePart(tx, at, stretch))) return false
              if (isOver) await enqueueTranscribe(tx, at)
              return true
            },
            { name: 'knowledge.transcribe.part', files: 'platform' },
          )
          if (!isHere) return 'skipped'
          lines.push(...stretch.lines)
          doneSeconds = stretch.to
          deps.metrics?.pace.observe({}, (performance.now() - before) / 1000 / ((stretch.to - stretch.from) / 60))
          before = performance.now()
          if (isOver) return 'continues'
        }
      } finally {
        // stops the work when it is left before its end
        await heard.return({}).catch(() => undefined)
      }
    }

    /** The transcript takes the recording's place, in one transaction; the recording's bytes are deleted right after it. */
    async function finish(speakers: Speakers): Promise<TranscribeOutcome> {
      const markdown = transcriptMarkdown(lines.map((line) => ({ ...line, speaker: speakers[line.voice] ?? null })))
      if (!markdown) return await fail('no_speech')
      const bytes = new TextEncoder().encode(markdown)
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const ref = await deps.objects.beginServerUpload({ orgId, class: 'knowledge', contentType: 'text/markdown' })
      let gone: string | null = null
      try {
        await deps.objects.putServerPart(ref, 1, bytes, bytes.byteLength)
        await deps.objects.finishServerUpload(
          { ...ref, partCount: 1, sizeBytes: bytes.byteLength, sha256, fileName: transcriptName(file.name), contentType: 'text/markdown', createdBy: file.uploadedBy, ownerRef: ownerRefOf(at.fileId), files: 'platform', lock: lockKnowledgeOf(at.fileId) },
          async (tx, object) => {
            const now = await waitingNow(tx, at, { lock: true })
            if (now?.objectId !== file.objectId) throw new RecordingChanged()
            const isKept = await keepsRecordings(tx)
            await tx.named('knowledge.transcribe.store')`
              update knowledge_versions set object_id = ${object.id}, content_type = 'text/markdown', size_bytes = ${bytes.byteLength}, sha256 = ${sha256}, sent_sha256 = coalesce(sent_sha256, sha256)
              where file_id = ${at.fileId} and version = ${at.version} and org_id = ${orgId}`
            await finishRecording(tx, at, isKept ? file.objectId : null)
            if (!isKept) {
              await deps.objects.delete(tx, orgId, file.objectId)
              gone = file.objectId
            }
            await enqueueIngest(tx, { orgId, fileId: at.fileId, version: at.version, suffix: object.id })
            await recordRecording(tx, deps.auditSink, 'specs.knowledge.recording_transcribed', TRANSCRIBE_JOB, at.fileId, { version: at.version, seconds: Math.round(doneSeconds), speakers: new Set(Object.values(speakers)).size, kept: isKept })
          },
        )
      } catch (err) {
        await deps.objects.abortServerUpload(ref).catch(() => undefined)
        if (err instanceof RecordingChanged) return 'skipped'
        throw err
      }
      if (gone) await deps.objects.purge(orgId, gone)
      return 'written'
    }

    async function fail(reason: RecordingFailure): Promise<TranscribeOutcome> {
      const isFailed = await ctx.db.withOrg(
        orgId,
        async (tx) => {
          if (!(await waitingNow(tx, at, { lock: true }))) return false
          await forgetRecordingParts(tx, at)
          await failVersion(tx, deps.auditSink, at, reason, TRANSCRIBE_JOB)
          return true
        },
        { name: 'knowledge.transcribe.fail', files: 'platform' },
      )
      return isFailed ? 'failed' : 'skipped'
    }
  }
}

interface Due extends VersionRef {
  orgId: string
  /** Whether it waited KNOWLEDGE_RECORDING_WAIT_DAYS days. */
  isOld: boolean
  /** Whether it is the current version of a file that is processed, and no job is queued for it. */
  isIdle: boolean
}

const dueRecordings = (db: Db, after: string, limit: number, old: Date): Promise<Due[]> =>
  db.system(
    'knowledge.transcribe_due',
    (tx) => tx.named('knowledge.transcribe.due')<Due>`
      select r.org_id as "orgId", r.file_id as "fileId", r.version, r.created_at < ${old} as "isOld",
        f.status = 'processing' and f.current_version = r.version and not exists (
          select 1 from jobs j where j.org_id = r.org_id and j.kind = ${TRANSCRIBE_JOB} and j.status in ('queued', 'running', 'failed') and j.payload ->> 'fileId' = r.file_id::text) as "isIdle"
      from knowledge_recordings r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id and f.status <> 'deleted'
      where r.finished_at is null and r.deleted_at is null and r.file_id > ${after}::uuid
      order by r.file_id, r.version limit ${limit}`,
    { name: 'knowledge.transcribe.due' },
  )

/** Queues recordings that wait without a job, and deletes those that waited too long. */
export async function lookAfterWaiting(deps: Pick<TranscribeDeps, 'objects' | 'enabled' | 'transcriber' | 'auditSink'>, ctx: Pick<JobContext, 'db' | 'log' | 'signal' | 'now'>, batch = DUE_BATCH): Promise<{ queued: number; deleted: number }> {
  const old = new Date(ctx.now().getTime() - KNOWLEDGE_RECORDING_WAIT_DAYS * DAY_MS)
  const isReady = await deps.transcriber.isReady()
  let [queued, deleted] = [0, 0]
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    ctx.signal.throwIfAborted()
    const due = await dueRecordings(ctx.db, after, batch, old)
    for (const { orgId, isOld, isIdle, ...at } of due) {
      after = at.fileId
      if (isOld) {
        if (await deleteOld(orgId, at)) deleted++
      } else if (isIdle && isReady && deps.enabled(orgId)) {
        await ctx.db.withOrg(orgId, (tx) => enqueueTranscribe(tx, at), { name: 'knowledge.transcribe.due', files: 'platform' })
        queued++
      }
    }
    if (due.length < batch) break
  }
  if (queued > 0 || deleted > 0) ctx.log.info('Recordings that waited were looked after', { event: 'knowledge.transcribe_due', queued, deleted })
  return { queued, deleted }

  async function deleteOld(orgId: string, at: VersionRef): Promise<boolean> {
    const objectId = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const isWaiting = (await waitingNow(tx, at, { lock: true })) !== null
        const object = await deleteWaiting(tx, deps.objects, at)
        if (!object) return null
        // one that failed keeps its reason
        if (isWaiting) await failVersion(tx, deps.auditSink, at, 'recording_deleted', TRANSCRIBE_DUE_JOB)
        await recordRecording(tx, deps.auditSink, 'specs.knowledge.recording_deleted', TRANSCRIBE_DUE_JOB, at.fileId, { version: at.version, waited: true })
        return object
      },
      { name: 'knowledge.transcribe.delete', files: 'platform' },
    )
    if (!objectId) return false
    await deps.objects.purge(orgId, objectId)
    return true
  }
}

/** Registers both jobs with the worker, which writes one recording down at a time, after everything else that is due. */
export function registerTranscribeJobs(registry: JobRegistry, deps: TranscribeDeps): void {
  const transcribe = createTranscribeHandler(deps)
  registry.register(TRANSCRIBE_JOB, {
    samplePayload: { fileId: '0195d8a4-6c1e-7a00-8000-000000000001', version: 1 },
    maxAttempts: INGEST_MAX_ATTEMPTS,
    places: { most: () => 1 },
    async handler(payload, ctx) {
      await transcribe(payload, ctx)
    },
  })
  registry.register(TRANSCRIBE_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: TRANSCRIBE_DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await lookAfterWaiting(deps, ctx)
    },
  })
}
