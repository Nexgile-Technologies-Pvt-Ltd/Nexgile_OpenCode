/**
 * Files that people add from the browser, or a script without a source (SAG-02 step 3, EAS-4): a file row, or the next version of
 * one, and a PLT-17 upload for each, in the route's transaction.
 *
 * - Without a `folderPath` a name that is here already gets a new version, wherever the file is.
 * - EAS-4: a file of a chosen folder has a `folderPath`: its folders are made below `folderId`, and it is the next version of the
 *   file that was added from the same folder under the same name, and of no other. Names stay unique in the place, so a second
 *   `Notes.md` from another folder is kept as `Notes (2).md`, and `added_as` remembers what it was called.
 * - EAS-4: with `onlyChanged` nothing is sent twice. A file that holds these bytes stays as it is (`unchanged`), and an upload that
 *   never arrived gets a new address instead of another version, so a line that broke may ask again at any time.
 * - `checkFiles` tells before anything is sent which files are here already with the same content, which get a new version, and how
 *   many there is room for. It tells of files that the person may read only.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_DESCRIPTION_MAX_CHARS, KNOWLEDGE_FOLDER_MAX_DEPTH, type KnowledgeCheckBody, type KnowledgeCheckResult, type KnowledgeUploadBody, type KnowledgeUploadedFile } from '@nexgile/platform-client'
import { isKnowledgeRecordingType, type KnowledgeRecordingContentType } from '@nexgile/platform-client/schemas/knowledge-recordings'
import type { KnowledgeFileContentType } from '@nexgile/platform-client/schemas/specs-knowledge'
import { ApiError } from '../http/errors.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import {
  checkLimits,
  checkUploadFile,
  fileHasSource,
  fileJson,
  insertVersion,
  liveByName,
  nameNotFree,
  nextVersion,
  placeIs,
  recordAdded,
  requireFile,
  requirePlaceFolder,
  sharedName,
  usageOf,
  type KnowledgeActor,
  type KnowledgeContext,
  type UploadResult,
} from './files.ts'
import { folderPaths } from './folders.ts'
import { limitBreach } from './limits.ts'
import { lockKnowledge } from './lock.ts'
import { ownerRefOf } from './object-ref.ts'
import { enforceText } from './personal-data/texts.ts'
import { recordRecording } from './recordings/events.ts'
import { insertRecording } from './recordings/store.ts'
import { checkRecordings, checkWaiting, mediaTypeOf } from './recordings/uploads.ts'
import { ensureFolderPath, foldersOfPath, freeName } from './sources.ts'

type UploadFile = KnowledgeUploadBody['files'][number]

/** Which file of a request a refusal is about (`details.file`, its position), so that whoever uploads can leave that one out and send the others. */
function aboutFile(err: unknown, file: number): unknown {
  const details = err instanceof ApiError ? (err.details as { reason?: unknown } | undefined) : undefined
  const taken = err instanceof ApiError && (err.code === 'name_taken' || (err.code === 'conflict' && details?.reason === 'file_has_source'))
  if (!(err instanceof ApiError) || (err.code !== 'payload_too_large' && err.code !== 'unsupported_media_type' && !taken)) return err
  return new ApiError(err.code, err.message, { details: { ...(err.details as Record<string, unknown> | undefined), file } })
}

/** What a file of the place holds now. */
interface Held {
  id: string
  name: string
  kind: 'file' | 'note'
  currentVersion: number
  sha256: string | null
  contentType: string | null
  objectId: string | null
  objectState: string | null
  uploadedBy: string | null
}

/** The bytes that people see and those that were sent: with values hidden in them they differ. */
const isSame = (held: Pick<Held, 'sha256' | 'contentType'>, file: UploadFile): boolean => held.sha256 === file.sha256 && held.contentType === file.contentType.trim().toLowerCase()

const heldColumns = (tx: OrgTx) => tx.fragment`f.id, f.name, f.kind, f.current_version as "currentVersion", coalesce(v.sent_sha256, v.sha256) as sha256, v.content_type as "contentType",
  v.object_id as "objectId", o.state as "objectState", v.uploaded_by as "uploadedBy"`
const heldTables = (tx: OrgTx) => tx.fragment`knowledge_files f
  left join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
  left join objects o on o.id = v.object_id and o.org_id = v.org_id`

/** The file that was added from this folder under this name, if the person may read it and people upload it. */
async function heldInFolder(tx: OrgTx, projectId: string | null, folderId: string | null, name: string, opts: { lock: boolean }): Promise<Held | null> {
  const [row] = await tx.named('knowledge.uploads.of_folder')<Held>`
    select ${heldColumns(tx)} from ${heldTables(tx)}
    where f.org_id = ${tx.orgId} and f.${placeIs(tx, projectId)} and f.folder_id is not distinct from ${folderId}::uuid and f.status <> 'deleted'
      and f.kind = 'file' and f.source_id is null and f.attached_to is null and coalesce(f.added_as, f.name) in (${name.normalize('NFC')}, ${name.normalize('NFD')})
    order by f.id limit 1 ${opts.lock ? tx.fragment`for no key update of f` : tx.fragment``}`
  return row ?? null
}

async function heldById(tx: OrgTx, fileId: string): Promise<Held> {
  const [row] = await tx.named('knowledge.uploads.held')<Held>`select ${heldColumns(tx)} from ${heldTables(tx)} where f.org_id = ${tx.orgId} and f.id = ${fileId}`
  if (!row) throw new ApiError('not_found')
  return row
}

/** What is done with one file of a request: nothing (its bytes are here), its waiting upload again, or a new version. */
type Plan = { file: UploadFile; row: Held | null; folderId: string | null; send: 'nothing' | 'again' | 'bytes' }

function sendOf(row: Held | null, file: UploadFile, actor: KnowledgeActor, onlyChanged: boolean): Plan['send'] {
  if (!onlyChanged || !row || !isSame(row, file)) return 'bytes'
  if (row.objectState === 'ready' || row.objectState === 'verifying') return 'nothing'
  // only who asked for an upload can finish it
  return row.objectState === 'pending' && row.uploadedBy === actor.userId ? 'again' : 'bytes'
}

const isInOne = (file: UploadFile): boolean => file.folderPath === undefined

function checkNames(files: readonly UploadFile[]): void {
  const seen = new Set<string>()
  files.forEach((f, i) => {
    const key = JSON.stringify([f.folderPath ?? null, f.name])
    if (seen.has(key)) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.files.${i}.name`, message: isInOne(f) ? 'names must differ within one request' : 'names must differ within one folder of a request' }] })
    seen.add(key)
  })
}

export type UploadedFiles = Omit<UploadResult, 'files'> & { files: KnowledgeUploadedFile[] }

export interface UploadInto {
  /** KB-2: the folder that new files go in, and that a `folderPath` begins in; null: the top. */
  folderId?: string | null
  onlyChanged?: boolean
}

/**
 * Step 3's upload. The browser sends the bytes to each signed URL and completes the object; PLT-17's `storage.verify`
 * then moves the file to `processing` (the class's `onReady`).
 */
export async function createUploads(tx: OrgTx, ctx: KnowledgeContext, objects: Pick<ObjectsService, 'createUpload'> & Partial<Pick<ObjectsService, 'renewUpload'>>, actor: KnowledgeActor, projectId: string | null, files: KnowledgeUploadBody['files'], { folderId = null, onlyChanged = false }: UploadInto = {}): Promise<UploadedFiles> {
  checkNames(files)
  files.forEach((f, i) => {
    try {
      checkUploadFile(f, i)
    } catch (err) {
      throw aboutFile(err, i)
    }
  })
  // DSI-6: a description is a text a person typed, checked as a comment is
  files = await Promise.all(files.map(async (f) => (f.description === undefined ? f : { ...f, description: await enforceText(tx, f.description, KNOWLEDGE_DESCRIPTION_MAX_CHARS) })))
  // DRD-14: a recorded meeting is only taken where it can be written down, and with everybody's agreement
  await checkRecordings(ctx.recordings, tx.orgId, files)
  await lockKnowledge(tx)
  // KB-2: new files go in the folder (of this place); a new version keeps its file's
  if (folderId !== null) await requirePlaceFolder(tx, projectId, folderId)
  const plans: Plan[] = []
  const taken = new Set<string>()
  for (const [i, file] of files.entries()) {
    const into = isInOne(file) ? folderId : await ensureFolderPath(tx, ctx, actor, projectId, file.folderPath!, { below: folderId })
    let row = isInOne(file) ? await sameName(tx, projectId, file.name, i) : await heldInFolder(tx, projectId, into, file.name, { lock: true })
    // two folders whose names differ in capitals only are one here: the second file is one of its own
    if (row && taken.has(row.id)) row = null
    if (row) taken.add(row.id)
    plans.push({ file, row, folderId: into, send: sendOf(row, file, actor, onlyChanged) })
  }
  const added = plans.filter((p) => p.send === 'bytes')
  await checkWaiting(tx, added.filter((p) => isKnowledgeRecordingType(mediaTypeOf(p.file))).length, ctx.onLimit)
  // asking again for what is here already passes in a full project too
  if (added.length > 0) checkLimits(ctx, await usageOf(tx, projectId), { newFiles: added.filter((p) => !p.row).length, addBytes: added.reduce((n, p) => n + p.file.sizeBytes, 0) })
  const out: UploadedFiles = { files: [], uploads: [] }
  for (const [i, { file: f, row, folderId: into, send }] of plans.entries()) {
    if (send !== 'bytes') {
      const signed = send === 'again' ? await objects.renewUpload?.(tx, row!.objectId!) : null
      out.files.push({ ...fileJson(await requireFile(tx, row!.id)), unchanged: send === 'nothing' })
      if (signed) out.uploads.push({ fileId: row!.id, objectId: row!.objectId!, version: row!.currentVersion, ...signed })
      continue
    }
    const name = row?.name ?? (isInOne(f) ? f.name : await freeName(tx, projectId, f.name, null))
    const { fileId, version } = await nextVersion(tx, actor, projectId, name, 'file', row, f.description ?? null, into)
    if (name !== f.name && !row) await tx.named('knowledge.uploads.added_as')`update knowledge_files set added_as = ${f.name} where id = ${fileId} and org_id = ${tx.orgId}`
    // PLT-17 refuses another type (415), a size above KNOWLEDGE_FILE_MAX_BYTES (413) or past the quota (402).
    const isRecording = isKnowledgeRecordingType(mediaTypeOf(f))
    const { object, upload } = await objects
      .createUpload(tx, {
        orgId: tx.orgId,
        class: isRecording ? 'knowledge_recording' : 'knowledge',
        fileName: name,
        contentType: f.contentType,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        createdBy: actor.userId,
        ownerRef: ownerRefOf(fileId),
      })
      .catch((err: unknown) => {
        throw aboutFile(err, i)
      })
    const contentType = object.contentType as KnowledgeFileContentType
    await insertVersion(tx, actor, { fileId, version, objectId: object.id, contentType, sizeBytes: f.sizeBytes, sha256: f.sha256, uploadedBy: actor.userId })
    if (isRecording) {
      await insertRecording(tx, { fileId, version }, { contentType, sizeBytes: f.sizeBytes, agreedBy: actor.userId })
      await recordRecording(tx, ctx.audit, 'specs.knowledge.recording_agreed', actor, fileId, { version, content_type: contentType as KnowledgeRecordingContentType, size_bytes: f.sizeBytes })
    }
    await recordAdded(tx, ctx, actor, { fileId, projectId, version, kind: 'file', sizeBytes: f.sizeBytes, contentType })
    out.files.push({ ...fileJson(await requireFile(tx, fileId)), unchanged: false })
    out.uploads.push({ fileId, objectId: object.id, version, url: upload.url, method: upload.method, headers: upload.headers, expiresAt: upload.expiresAt })
  }
  return out
}

/** The file whose next version one without a `folderPath` is; a refusal where its name is not free. */
async function sameName(tx: OrgTx, projectId: string | null, name: string, i: number): Promise<Held | null> {
  const found = await liveByName(tx, projectId, name)
  if (!found) return null
  if (found.hidden) throw aboutFile(nameNotFree(), i)
  // SRC-1: the source's next push would replace what a person uploads here
  if (found.sourceId) throw aboutFile(fileHasSource('A file of this name comes from a source, which replaces it. Upload under another name.'), i)
  if (found.kind !== 'file') throw aboutFile(sharedName(), i)
  return heldById(tx, found.id)
}

/** The folder of a path as it is now, without making one: `undefined` when it is not there yet. */
async function folderThere(tx: OrgTx, projectId: string | null, below: string | null, levels: number, path: readonly string[]): Promise<string | null | undefined> {
  let at = below
  for (const name of foldersOfPath(path, levels)) {
    const [found]: Array<{ id: string }> = await tx.named('knowledge.uploads.folder')<{ id: string }>`
      select id from knowledge_folders where org_id = ${tx.orgId} and ${placeIs(tx, projectId)} and parent_id is not distinct from ${at}::uuid and lower(name) = lower(${name})`
    if (!found) return undefined
    at = found.id
  }
  return at
}

/**
 * EAS-4: what would become of these files, before anything of them is sent. `same`: a file of the place that holds the same content
 * (the one that it would replace first, then the oldest); `replaces`: the file whose next version it would be; `maxBytes`: it is
 * larger than this, the most that a file of its type may have; `fits`: how many of those that are not here yet and not too large have
 * room, in their order. It changes nothing, and makes no folder.
 */
export async function checkFiles(tx: OrgTx, ctx: Pick<KnowledgeContext, 'config'>, limitOf: (contentType: string) => number, projectId: string | null, body: KnowledgeCheckBody): Promise<KnowledgeCheckResult> {
  const below = body.folderId ?? null
  if (below !== null) await requirePlaceFolder(tx, projectId, below)
  const levels = KNOWLEDGE_FOLDER_MAX_DEPTH - (below === null ? 0 : ((await folderPaths(tx, [below])).get(below)?.length ?? 0))
  const hashes = [...new Set(body.files.flatMap((f) => f.sha256 ?? []))]
  const holding = await tx.named('knowledge.uploads.same')<{ id: string; name: string; folderId: string | null; sha256: string }>`
    select distinct on (sha256) f.id, f.name, f.folder_id as "folderId", coalesce(v.sent_sha256, v.sha256) as sha256
    from knowledge_files f
      join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
      left join objects o on o.id = v.object_id and o.org_id = v.org_id
    where f.org_id = ${tx.orgId} and f.${placeIs(tx, projectId)} and f.kind = 'file' and f.status not in ('deleted', 'failed') and f.attached_to is null
      and coalesce(v.sent_sha256, v.sha256) = any(${`{${hashes.join(',')}}`}::text[]) and o.state in ('verifying', 'ready')
    order by sha256, f.id`
  const bySha = new Map(holding.map((h) => [h.sha256, h]))
  const there = new Map<string, string | null | undefined>()
  const files: KnowledgeCheckResult['files'] = []
  for (const f of body.files) {
    let row: Pick<Held, 'id' | 'name' | 'sha256'> | null = null
    if (f.folderPath === undefined) {
      const found = await liveByName(tx, projectId, f.name, { lock: false })
      if (found && !found.hidden && !found.sourceId && found.kind === 'file') row = await heldById(tx, found.id)
    } else {
      const key = JSON.stringify(f.folderPath)
      if (!there.has(key)) there.set(key, await folderThere(tx, projectId, below, levels, f.folderPath))
      const folder = there.get(key)
      if (folder !== undefined) row = await heldInFolder(tx, projectId, folder, f.name, { lock: false })
    }
    const same = f.sha256 === undefined ? undefined : bySha.get(f.sha256)
    const most = limitOf(mediaTypeOf(f))
    files.push({ same: same ? { fileId: same.id, name: same.name, folderId: same.folderId } : null, replaces: row && row.sha256 !== f.sha256 ? { fileId: row.id, name: row.name } : null, maxBytes: f.sizeBytes > most ? most : null })
  }
  const usage = await usageOf(tx, projectId)
  const add = { newFiles: 0, addBytes: 0 }
  let fits = 0
  for (const [i, f] of body.files.entries()) {
    if (files[i]!.same || files[i]!.maxBytes !== null) continue
    add.newFiles += files[i]!.replaces ? 0 : 1
    add.addBytes += f.sizeBytes
    if (limitBreach(usage, add, ctx.config)) break
    fits++
  }
  return { files, fits, maxFiles: ctx.config.projectMaxFiles }
}
