/**
 * The pictures, prototypes and videos of the documents that **Copy project** copies (#1287). A document's text names its
 * files by address, and a file belongs to one document: the copy of a document gets files of its own, so it needs nothing
 * of the old project and stays whole when that is deleted.
 *
 * The files are stored a second time before the transaction of their part (bytes are not moved while one is open), then the
 * part writes their rows with its documents. What was stored for a part that failed is deleted again. They count toward the
 * organisation's storage: `roomForFiles` refuses a copy that has no room for them (402 `quota_exceeded`) before anything is made.
 * A file of another project that a text names stays named as it is, and one still being checked, refused or deleted has no copy.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { ObjectsService } from '../modules/storage/objects-service.ts'

export interface CopyFilesEnv {
  db: Db
  objects: Pick<ObjectsService, 'read' | 'putFromServer' | 'delete' | 'assertRoom'>
}

interface SourceFile {
  id: string
  name: string
  contentType: string
  sizeBytes: number
  objectId: string
}

interface StoredFile {
  id: string
  sourceId: string
  objectId: string
}

/** The files stored for the copy of each document, by the old document's id. */
export type CopiedFiles = ReadonlyMap<string, readonly StoredFile[]>

interface TextOfDocument {
  id: string
  markdown: string
}

/** Files stored at the same time. */
const TOGETHER = 4

const addressesIn = (orgId: string) => new RegExp(`/api/v1/orgs/${orgId}/attachments/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})`, 'g')
const idsNamedIn = (orgId: string, markdown: string): string[] => [...new Set([...markdown.matchAll(addressesIn(orgId))].map((m) => m[1]!))]
const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** The files of the project that the texts name, by their id. */
async function filesOf(tx: OrgTx, projectId: string, texts: readonly TextOfDocument[]): Promise<Map<string, SourceFile>> {
  const ids = [...new Set(texts.flatMap((doc) => idsNamedIn(tx.orgId, doc.markdown)))]
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.project_copy.files')<SourceFile>`
    select id, name, content_type as "contentType", size_bytes::int as "sizeBytes", object_id as "objectId" from spec_attachments
    where org_id = ${tx.orgId} and project_id = ${projectId} and target_type = 'document' and status = 'ready' and deleted_at is null and id = any(${uuids(ids)}::uuid[])`
  return new Map(rows.map((file) => [file.id, file]))
}

/** Each document with each file it names: two documents that show one picture get one each. */
function* wanted(orgId: string, texts: readonly TextOfDocument[], files: ReadonlyMap<string, SourceFile>): Generator<{ documentId: string; file: SourceFile }> {
  for (const doc of texts) {
    for (const id of idsNamedIn(orgId, doc.markdown)) {
      const file = files.get(id)
      if (file) yield { documentId: doc.id, file }
    }
  }
}

/** 402 `quota_exceeded` when the organisation has no room for the files of these documents once more. */
export async function roomForFiles(tx: OrgTx, objects: Pick<ObjectsService, 'assertRoom'>, projectId: string, texts: readonly TextOfDocument[]): Promise<void> {
  let bytes = 0
  for (const { file } of wanted(tx.orgId, texts, await filesOf(tx, projectId, texts))) bytes += file.sizeBytes
  if (bytes > 0) await objects.assertRoom(tx, bytes)
}

/** Stores the files of these documents once more. Not in a transaction of the caller's: it opens its own. `onStored` after each of them. */
export async function storeFilesAgain(env: CopyFilesEnv, by: { orgId: string; userId: string }, projectId: string, texts: readonly TextOfDocument[], onStored?: () => Promise<void>): Promise<CopiedFiles> {
  const files = await env.db.withOrg(by.orgId, (tx) => filesOf(tx, projectId, texts), { userId: by.userId, name: 'specs.project_copy.files' })
  const waiting = [...wanted(by.orgId, texts, files)]
  const stored = new Map<string, StoredFile[]>()
  let failed: { error: unknown } | null = null
  const work = async () => {
    for (let next = waiting.shift(); next && !failed; next = waiting.shift()) {
      const { documentId, file } = next
      try {
        const id = Bun.randomUUIDv7()
        const object = await env.objects.putFromServer({ orgId: by.orgId, class: 'spec_attachment', fileName: file.name, contentType: file.contentType, body: await env.objects.read(by.orgId, file.objectId), createdBy: by.userId, ownerRef: `spec_attachment:${id}` })
        stored.set(documentId, [...(stored.get(documentId) ?? []), { id, sourceId: file.id, objectId: object.id }])
        await onStored?.()
      } catch (error) {
        failed ??= { error }
      }
    }
  }
  await Promise.all(Array.from({ length: TOGETHER }, work))
  if (failed) {
    await dropFiles(env, by, stored)
    throw (failed as { error: unknown }).error
  }
  return stored
}

/** Deletes what was stored for a part that is not there. What is left when this fails too is swept within a day, as any object without a row. */
export async function dropFiles(env: CopyFilesEnv, by: { orgId: string; userId: string }, files: CopiedFiles): Promise<void> {
  const ids = [...files.values()].flat().map((file) => file.objectId)
  if (ids.length === 0) return
  await env.db
    .withOrg(
      by.orgId,
      async (tx) => {
        for (const id of ids) await env.objects.delete(tx, by.orgId, id)
      },
      { userId: by.userId, name: 'specs.project_copy.files_drop' },
    )
    .catch(() => {})
}

/** The text of a copy, with the address of each file that was stored for it. Pure. */
export function filesInCopy(orgId: string, markdown: string, files: readonly StoredFile[] | undefined): string {
  if (!files) return markdown
  const next = new Map(files.map((file) => [file.sourceId, file.id]))
  return markdown.replace(addressesIn(orgId), (address, id: string) => (next.has(id) ? `${address.slice(0, -id.length)}${next.get(id)!}` : address))
}

/** The rows of a copied document's files, in the transaction that makes the document. A wireframe starts at version 1: the versions before the one shown stay behind, as a document's do. */
export async function addCopiedFiles(tx: OrgTx, copy: { projectId: string; documentId: string; userId: string | null; at: Date }, files: readonly StoredFile[] | undefined): Promise<void> {
  for (const file of files ?? []) {
    await tx.named('specs.project_copy.file_insert')`
      insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, object_id, status, width, height,
                                    wireframe_id, wireframe_version, created_by, created_at, ready_at)
      select ${file.id}, a.org_id, ${copy.projectId}, 'document', ${copy.documentId}, ${copy.documentId}, a.name, a.content_type, a.size_bytes, a.sha256, ${file.objectId}, 'ready', a.width, a.height,
             case when a.wireframe_id is null then null else ${file.id}::uuid end, case when a.wireframe_id is null then null else 1 end, ${copy.userId}, ${copy.at}, ${copy.at}
      from spec_attachments a where a.org_id = ${tx.orgId} and a.id = ${file.sourceId}`
  }
}
