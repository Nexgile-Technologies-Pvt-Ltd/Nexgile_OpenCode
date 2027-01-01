/**
 * PLT-17's `knowledge` object class (SAG-02 step 1): the bytes of each version of a knowledge file, in the `objects`
 * bucket under the organisation's `knowledge/` prefix, kept until deleted and counted toward the storage quota. Each
 * object's `owner_ref` is `knowledge_file:<fileId>`.
 *
 * - `canRead`: `knowledge.read` on the file (its project's or the organisation's rule, src/knowledge/authz.ts), on
 *   the route's own transaction; anyone else gets PLT-17's 404. DSI-6: nobody reads a version that waits for a
 *   decision about its personal data, or one that nobody looked at yet.
 * - `onReady` (in `storage.verify`'s transaction that makes the object `ready`): when the object is the file's
 *   current version and the file is `uploading`, the file becomes `processing` and `knowledge.ingest` is enqueued.
 *   An older version that becomes ready late changes nothing (it stays downloadable).
 * - `onRejected`: the current version's upload was refused (size, type or checksum): the file is `failed` with
 *   `upload_rejected`.
 * The class's size limit is KNOWLEDGE_FILE_MAX_BYTES, and KNOWLEDGE_LARGE_FILE_MAX_BYTES for a PDF or a Word file (`withKnowledgeLimits`, used where the service builds its
 * objects service), so a larger upload is PLT-17's 413 `payload_too_large`. DRD-11: old Office files and saved emails are
 * refused (415) while nobody can read them (`olderFilesOff`), as knowledge and as files of a chat.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { RequestContext } from '../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../modules/storage/classes.ts'
import { KNOWLEDGE_FILE_RESOURCE, knowledgeResolvers } from './authz.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from './config.ts'
import { isMessageType, isOldOfficeType } from '@nexgile/file-readers/file-types'
import type { KnowledgeExtractor } from './extractor.ts'
import { KNOWLEDGE_CONTENT_TYPES } from './limits.ts'
import { fileIdOfOwnerRef } from './object-ref.ts'
import { versionIsOpen } from './personal-data/store.ts'
import { enqueueIngest } from './queue.ts'

export { fileIdOfOwnerRef, ownerRefOf } from './object-ref.ts'

const FILE_RESOLVER = knowledgeResolvers().find((r) => r.type === KNOWLEDGE_FILE_RESOURCE)!

/** The file of an object, when the caller of the route has `knowledge.read` on it (API token scopes narrow it). */
export async function mayReadFileOf(ctx: Pick<RequestContext, 'principal' | 'org'>, object: ObjectRow): Promise<{ tx: OrgTx; fileId: string } | null> {
  const fileId = fileIdOfOwnerRef(object.ownerRef)
  const tx = ctx.org?.tx
  if (!fileId || !tx || !object.orgId || object.orgId !== tx.orgId) return null
  const actions = await FILE_RESOLVER.resolve(tx, ctx.principal, { type: KNOWLEDGE_FILE_RESOURCE, id: fileId, orgId: tx.orgId })
  return actions?.has('knowledge.read') ? { tx, fileId } : null
}

/** The class's read rule: `knowledge.read` on the file, and a version that may be read. */
export async function canReadKnowledgeObject(ctx: Pick<RequestContext, 'principal' | 'org'>, object: ObjectRow): Promise<boolean> {
  const tx = (await mayReadFileOf(ctx, object))?.tx
  if (!tx) return false
  const [v] = await tx.named('knowledge.object_open')<{ state: string | null; version: number; currentVersion: number; fileStatus: string; contentType: string }>`
    select v.personal_data as state, v.version, v.content_type as "contentType", f.current_version as "currentVersion", f.status as "fileStatus"
    from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.org_id = v.org_id
    where v.object_id = ${object.id} and v.org_id = ${tx.orgId}`
  return v !== undefined && versionIsOpen(tx.orgId, v)
}

interface VersionState {
  version: number
  status: string
  currentVersion: number
}

async function versionOf(tx: OrgTx | Tx, object: ObjectRow): Promise<(VersionState & { fileId: string }) | null> {
  const fileId = fileIdOfOwnerRef(object.ownerRef)
  if (!fileId || !object.orgId) return null
  const rows = await tx.named('knowledge.object_version')<VersionState>`
    select v.version, f.status, f.current_version as "currentVersion"
    from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.org_id = v.org_id
    where v.object_id = ${object.id} and v.file_id = ${fileId} and v.org_id = ${object.orgId}
    for no key update of f`
  return rows[0] ? { ...rows[0], fileId } : null
}

/** SRC-6: the storage service tells of an object whoever may read its file; a system transaction sees every file anyway. */
const onAnyFile = (work: (tx: OrgTx | Tx, object: ObjectRow) => Promise<void>) => (tx: OrgTx | Tx, object: ObjectRow): Promise<void> =>
  'readFilesAs' in tx ? tx.openPrivateAreas(() => tx.readFilesAs('platform', () => work(tx, object))) : work(tx, object)

/** `onReady`: the current version of an uploading file goes to the ingest job. */
export const knowledgeObjectReady = onAnyFile(async (tx, object) => {
  const v = await versionOf(tx, object)
  if (!v || v.status !== 'uploading' || v.currentVersion !== v.version) return
  await tx.named('knowledge.processing')`
    update knowledge_files set status = 'processing', failed_reason = null, refused_reason = null, updated_at = now()
    where id = ${v.fileId} and org_id = ${object.orgId} and status = 'uploading' and current_version = ${v.version}`
  // the object's id: a version that was not stored after all (DSI-6) gives its number to the next upload
  await enqueueIngest(tx, { orgId: object.orgId!, fileId: v.fileId, version: v.version, suffix: object.id })
})

/** `onRejected`: the current version's upload was refused by PLT-17's checks. */
export const knowledgeObjectRejected = onAnyFile(async (tx, object) => {
  const v = await versionOf(tx, object)
  if (!v || v.status !== 'uploading' || v.currentVersion !== v.version) return
  await tx.named('knowledge.upload_rejected')`
    update knowledge_files set status = 'failed', failed_reason = 'upload_rejected', updated_at = now()
    where id = ${v.fileId} and org_id = ${object.orgId} and status = 'uploading' and current_version = ${v.version}`
  // The object's FK cascades on deletion. Keep the failed version visible for retry
  // after storage.sweep removes the rejected object.
  await tx.named('knowledge.detach_rejected_upload')`
    update knowledge_versions set object_id = null
    where org_id = ${object.orgId} and file_id = ${v.fileId} and version = ${v.version} and object_id = ${object.id}`
})

/** The class as PLT-17's registry holds it (classes.ts), with the default size limit. */
export const KNOWLEDGE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'SAG-02',
  maxBytes: DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes,
  contentTypes: KNOWLEDGE_CONTENT_TYPES,
  // Files from the browser (createUpload); notes written in the web app from the server (putFromServer).
  uploadedBy: 'both',
  retentionDays: null,
  countsTowardQuota: true,
  canRead: canReadKnowledgeObject,
  onReady: knowledgeObjectReady,
  onRejected: knowledgeObjectRejected,
}

/**
 * DRD-11: whether a file of this type cannot be taken now: an old Office file or a saved email while the kill switch
 * `specs.knowledge_old_files` is off for the organisation, and an old Office file where LibreOffice is missing.
 */
export function olderFilesOff(deps: { enabled(orgId: string): boolean; extractor(): Pick<KnowledgeExtractor, 'reads'> }): (orgId: string, contentType: string) => Promise<boolean> {
  return async (orgId, contentType) => {
    if (!isOldOfficeType(contentType) && !isMessageType(contentType)) return false
    return !deps.enabled(orgId) || !(await deps.extractor().reads(contentType))
  }
}

/** `classes` with the size limits of knowledge files (`limitOf`: those of some types) and recordings, and the types refused that nobody can read now, there and for a chat's files. */
export function withKnowledgeLimits<T extends Readonly<Record<string, ObjectClassSpec>>>(
  classes: T,
  limits: { fileMaxBytes: number; recordingMaxBytes: number },
  refuses?: ObjectClassSpec['refuses'],
  limitOf?: ObjectClassSpec['limitOf'],
): T {
  const { knowledge, knowledge_recording: recording, agent_chat_attachment: chat } = classes
  return {
    ...classes,
    ...(knowledge ? { knowledge: { ...knowledge, maxBytes: limits.fileMaxBytes, ...(refuses ? { refuses } : {}), ...(limitOf ? { limitOf } : {}) } } : {}),
    ...(recording ? { knowledge_recording: { ...recording, maxBytes: limits.recordingMaxBytes } } : {}),
    ...(chat && refuses ? { agent_chat_attachment: { ...chat, refuses } } : {}),
  }
}
