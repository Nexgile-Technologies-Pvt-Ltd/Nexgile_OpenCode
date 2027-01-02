/**
 * The files attached to a saved email (DRD-11), job `knowledge.attachments` `{ fileId, version }`: once the email is
 * `ready`, each attached file that Knowledge can read becomes a file beside it, `<email> - <attachment>`, with
 * `attached_to` naming the email. From there it is a file like any other: converted, checked and searched by its own.
 * Files can be attached to a PDF too (#2215), and all that is said of an email here holds for it.
 *
 * - It has the email's place, folder and uploader, and the email's way of asking about personal data.
 * - The job may run again (a retry, a new version of the email): bytes that are attached already are left alone, and
 *   other bytes under a name that is attached already become its next version.
 * - An email attached to an email is read in the same way, down to `KNOWLEDGE_ATTACHMENTS_DEPTH`.
 * - A file that does not fit (a limit of the project or the organisation, its storage, a type that is switched off), or that
 *   cannot be taken out of its PDF, stays out, and the email's reading report names it (`attachments_left_out`).
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_ATTACHMENTS_DEPTH, KNOWLEDGE_NAME_MAX_CHARS, KNOWLEDGE_READING_PLACES_MAX, type KnowledgeReadingNote } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import type { ServerUploadRef } from '../modules/storage/objects-service.ts'
import type { AttachedFile } from './attached-files.ts'
import { ExtractError } from './extractor.ts'
import { checkLimits, insertVersion, lockKnowledge, lockKnowledgeOf, nextVersion, recordAdded, usageOf, type KnowledgeContext, type SourceActor } from './files.ts'
import type { ConversionPlaces, IngestDeps } from './ingest.ts'
import { cutTo } from './limits.ts'
import { ownerRefOf } from './object-ref.ts'
import { ATTACHED, OriginalAway, readOriginal } from './originals.ts'
import { ATTACHMENTS_JOB, enqueueIngest, INGEST_MAX_ATTEMPTS } from './queue.ts'
import { parseReadingReport } from './reading-report.ts'
import { storeOriginal } from './source-files.ts'
import { freeName } from './sources.ts'

export interface AttachmentsDeps extends Pick<IngestDeps, 'objects' | 'originals' | 'extractor' | 'enabled'> {
  config: Pick<IngestDeps['config'], 'fileMaxBytes'> & KnowledgeContext['config']
  audit: KnowledgeContext['audit']
  onActivityJob?: KnowledgeContext['onActivityJob']
  onLimit?: KnowledgeContext['onLimit']
  /** Whether files of this type are refused for the organisation now (`olderFilesOff`). */
  refuses(orgId: string, contentType: string): Promise<boolean>
}

export interface AttachmentsRun {
  added: number
  /** New versions of files that were attached before. */
  changed: number
  /** Attached already with the same bytes. */
  same: number
  leftOut: number
}

interface Email {
  name: string
  version: number
  /** Null: its bytes are at its source (SRC-11). */
  objectId: string | null
  isAtSource: boolean
  contentType: string
  projectId: string | null
  folderId: string | null
  uploadedBy: string | null
  ask: boolean
  /** How many emails it is attached to, one inside the other. */
  depth: number
  report: KnowledgeReadingNote[]
}

/** The email as it is now, or null when this job is not about it any more. */
async function readyEmail(tx: OrgTx, fileId: string, version: number): Promise<Email | null> {
  const [row] = await tx.named('knowledge.attachments.email')<Omit<Email, 'report'> & { report: unknown }>`
    with recursive above as (
      select f.attached_to as id, 0 as depth from knowledge_files f where f.id = ${fileId} and f.org_id = ${tx.orgId}
      union all
      select f.attached_to, a.depth + 1 from above a join knowledge_files f on f.id = a.id and f.org_id = ${tx.orgId} where a.depth <= ${KNOWLEDGE_ATTACHMENTS_DEPTH}
    )
    select f.name, v.version, v.object_id as "objectId", v.original_ref is not null as "isAtSource", v.content_type as "contentType", f.project_id as "projectId", f.folder_id as "folderId",
      v.uploaded_by as "uploadedBy", v.personal_data_ask as ask, (select max(depth) from above) as depth, v.reading_report as report
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
    where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.status = 'ready' and v.version = ${version}`
  return row && (row.objectId || row.isAtSource) ? { ...row, report: parseReadingReport(row.report) } : null
}

const EXTENSION = /\.[^.\s]{1,10}$/

/** `Offer from Acme - prices.xlsx` for `prices.xlsx` attached to `Offer from Acme.msg`: at most 255 characters, the end of the name whole. */
export function attachedName(email: string, attachment: string): string {
  const from = email.replace(EXTENSION, '')
  const extension = EXTENSION.exec(attachment)?.[0] ?? ''
  // half of the characters for each, unless the other leaves some
  const own = attachment.slice(0, attachment.length - extension.length)
  const room = KNOWLEDGE_NAME_MAX_CHARS - 3 - extension.length
  const first = cutTo(from, Math.max(Math.floor(room / 2), room - own.length))
  return `${first} - ${cutTo(own, room - first.length)}${extension}`
}

interface AttachedRow {
  id: string
  kind: 'file' | 'note'
  name: string
  currentVersion: number
}

/** The live file of the email that has these bytes in one of its versions, as they were sent or as they are stored. */
async function sameBytes(tx: OrgTx, emailId: string, sha256: string): Promise<{ fileId: string; version: number; isAtSource: boolean } | null> {
  const [row] = await tx.named('knowledge.attachments.same')<{ fileId: string; version: number; isAtSource: boolean }>`
    select f.id as "fileId", v.version, v.original_ref is not null as "isAtSource" from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id
    where f.org_id = ${tx.orgId} and f.attached_to = ${emailId} and f.status <> 'deleted' and (v.sha256 = ${sha256} or v.sent_sha256 = ${sha256}) order by v.version = f.current_version desc limit 1`
  return row ?? null
}

/** The email was deleted, moved to another version or is converted again: this job is not about it any more. */
class EmailChanged extends Error {}

export function createAttachmentsHandler(deps: AttachmentsDeps | (() => AttachmentsDeps), places: ConversionPlaces) {
  const get = typeof deps === 'function' ? deps : () => deps

  return async function attach(payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal'>): Promise<AttachmentsRun | 'skipped'> {
    const d = get()
    const { orgId } = ctx
    const { fileId, version } = payload
    if (!orgId || typeof fileId !== 'string' || typeof version !== 'number') throw new TypeError(`${ATTACHMENTS_JOB}: payload needs fileId and version`)
    const email = await ctx.db.withOrg(orgId, (tx) => readyEmail(tx, fileId, version), { name: 'knowledge.attachments.load', files: 'platform' })
    if (!email || !d.enabled(orgId) || (await d.refuses(orgId, email.contentType))) return 'skipped'
    const release = await places.take()
    let files: AttachedFile[]
    try {
      const bytes = await readOriginal(d, ctx.db, { orgId, fileId, version, objectId: email.objectId }, { maxBytes: d.config.fileMaxBytes, signal: ctx.signal })
      files = await d.extractor.attachments(bytes, email.contentType, { signal: ctx.signal })
    } catch (err) {
      // its text could be read, so the next try may do; a file that never gives them back has none for us
      if (err instanceof ExtractError) {
        const names = email.report.find((note) => note.code === 'files_attached')?.places ?? []
        await ctx.db.withOrg(orgId, (tx) => nameLeftOut(tx, fileId, email.version, names), { name: 'knowledge.attachments.left_out', files: 'platform' })
        return 'skipped'
      }
      if (err instanceof OriginalAway && (err.problem === 'changed' || err.problem === 'gone')) return 'skipped'
      throw err
    } finally {
      release()
    }
    const run: AttachmentsRun = { added: 0, changed: 0, same: 0, leftOut: 0 }
    const leftOut: string[] = []
    try {
      for (const file of files) {
        const result = file.bytes.byteLength === 0 || email.depth >= KNOWLEDGE_ATTACHMENTS_DEPTH || (await d.refuses(orgId, file.contentType)) ? 'leftOut' : await store(email, file)
        run[result] += 1
        if (result === 'leftOut') leftOut.push(file.name)
      }
      if (leftOut.length > 0) await ctx.db.withOrg(orgId, (tx) => nameLeftOut(tx, fileId, email.version, leftOut), { name: 'knowledge.attachments.left_out', files: 'platform' })
    } catch (err) {
      if (err instanceof EmailChanged) return 'skipped'
      throw err
    }
    ctx.log.info('Files attached to a message were added to knowledge', { event: 'knowledge.attachments_stored', file_id: fileId, version, added: run.added, changed: run.changed, same: run.same, left_out: run.leftOut })
    return run

    async function store(from: Email, file: AttachedFile): Promise<keyof AttachmentsRun> {
      const sha256 = createHash('sha256').update(file.bytes).digest('hex')
      const sizeBytes = file.bytes.byteLength
      const same = await ctx.db.withOrg(orgId!, (tx) => sameBytes(tx, fileId as string, sha256), { name: 'knowledge.attachments.same', files: 'platform' })
      if (same && (from.isAtSource || !same.isAtSource)) return 'same'
      if (sizeBytes > d.config.fileMaxBytes) return 'leftOut'
      const wanted = attachedName(from.name, file.name)
      /** Its file, in the caller's transaction. `object`: its stored bytes; null: they stay in the email at its source (SRC-11). */
      const add = async (tx: OrgTx, object: { id: string } | null): Promise<keyof AttachmentsRun> => {
        await lockKnowledge(tx)
        const now = await readyEmail(tx, fileId as string, version as number)
        // copied, or not any more, since these bytes were read
        if (!now || now.isAtSource !== (object === null)) throw new EmailChanged()
        const had = object && (await sameBytes(tx, fileId as string, sha256))
        if (had?.isAtSource) {
          await storeOriginal(tx, had, { objectId: object!.id, sizeBytes, sha256 })
          return 'same'
        }
        const [existing = null] = await tx.named('knowledge.attachments.named')<AttachedRow>`
          select id, kind, name, current_version as "currentVersion" from knowledge_files
          where org_id = ${tx.orgId} and attached_to = ${fileId as string} and name = ${wanted} and status <> 'deleted' for no key update`
        const kctx: KnowledgeContext = { audit: d.audit, config: d.config, ...(d.onActivityJob ? { onActivityJob: d.onActivityJob } : {}), ...(d.onLimit ? { onLimit: d.onLimit } : {}) }
        checkLimits(kctx, await usageOf(tx, now.projectId), { newFiles: existing ? 0 : 1, addBytes: object ? sizeBytes : 0 })
        const actor: SourceActor = { userId: now.uploadedBy }
        const name = existing ? existing.name : await freeName(tx, now.projectId, wanted, null)
        const next = await nextVersion(tx, actor, now.projectId, name, 'file', existing, null, now.folderId, { attachedTo: fileId as string })
        if (object) await tx.named('knowledge.attachments.owner')`update objects set owner_ref = ${ownerRefOf(next.fileId)} where id = ${object.id} and org_id = ${tx.orgId}`
        const bytes = object ? { objectId: object.id } : { objectId: null, originalRef: ATTACHED }
        await insertVersion(tx, actor, { fileId: next.fileId, version: next.version, ...bytes, contentType: file.contentType, sizeBytes, sha256, uploadedBy: now.uploadedBy, ask: now.ask })
        // the server has the bytes, so the file goes straight to the ingest job
        await tx.named('knowledge.attachments.attached')`
          update knowledge_files set attached_to = ${fileId as string}, status = 'processing', updated_at = now() where id = ${next.fileId} and org_id = ${tx.orgId}`
        if (!object) d.originals?.keep({ fileId: next.fileId, version: next.version, sha256 }, file.bytes)
        await enqueueIngest(tx, { orgId: tx.orgId, fileId: next.fileId, version: next.version })
        await recordAdded(tx, kctx, actor, { fileId: next.fileId, projectId: now.projectId, version: next.version, kind: 'file', sizeBytes, contentType: file.contentType, attachedTo: fileId as string })
        return next.created ? 'added' : 'changed'
      }
      let ref: ServerUploadRef | null = null
      try {
        if (from.isAtSource) return await ctx.db.withOrg(orgId!, (tx) => add(tx, null), { name: 'knowledge.attachments.at_source', files: 'platform' })
        ref = await d.objects.beginServerUpload({ orgId: orgId!, class: 'knowledge', contentType: file.contentType })
        let result: keyof AttachmentsRun = 'added'
        await d.objects.putServerPart(ref, 1, file.bytes, sizeBytes)
        await d.objects.finishServerUpload(
          { ...ref, partCount: 1, sizeBytes, sha256, fileName: wanted, contentType: file.contentType, createdBy: from.uploadedBy, ownerRef: ownerRefOf(ref.objectId), files: 'platform', lock: lockKnowledgeOf(fileId as string) },
          async (tx, object) => {
            result = await add(tx, object)
          },
        )
        return result
      } catch (err) {
        if (ref) await d.objects.abortServerUpload(ref).catch(() => undefined)
        // full: the project, the organisation's knowledge or its storage
        if (err instanceof ApiError && (err.code === 'limit_reached' || err.code === 'quota_exceeded')) return 'leftOut'
        throw err
      }
    }
  }
}

/** What its reading has found in this version. */
export async function reportOf(tx: OrgTx, { fileId, version }: { fileId: string; version: number }): Promise<KnowledgeReadingNote[]> {
  const [row] = await tx.named('knowledge.attachments.report_now')<{ report: unknown }>`
    select reading_report as report from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId} and version = ${version}`
  return parseReadingReport(row?.report)
}

/** The email's report also names what did not become a file, beside what the converter left out already. */
export async function nameLeftOut(tx: OrgTx, fileId: string, version: number, names: readonly string[]): Promise<void> {
  const [row] = await tx.named('knowledge.attachments.report')<{ report: unknown }>`
    select reading_report as report from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId} and version = ${version} for no key update`
  if (!row) return
  const report = parseReadingReport(row.report)
  const before = report.find((note) => note.code === 'attachments_left_out')
  const added = names.filter((name) => !before?.places.includes(name))
  if (added.length === 0) return
  const note: KnowledgeReadingNote = { code: 'attachments_left_out', count: (before?.count ?? 0) + added.length, places: [...(before?.places ?? []), ...added].slice(0, KNOWLEDGE_READING_PLACES_MAX) }
  await tx.named('knowledge.attachments.left_out')`
    update knowledge_versions set reading_report = (${{ notes: [...report.filter((n) => n !== before), note] }}::jsonb) -> 'notes' where file_id = ${fileId} and org_id = ${tx.orgId} and version = ${version}`
}

/** Registers `knowledge.attachments`; `places` are the ones uploads are converted in. */
export function registerAttachmentsJob(registry: JobRegistry, deps: AttachmentsDeps | (() => AttachmentsDeps), places: ConversionPlaces): void {
  const attach = createAttachmentsHandler(deps, places)
  registry.register(ATTACHMENTS_JOB, {
    samplePayload: { fileId: '0195d8a4-6c1e-7a00-8000-000000000001', version: 1 },
    maxAttempts: INGEST_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      await attach(payload, ctx)
    },
  })
}
