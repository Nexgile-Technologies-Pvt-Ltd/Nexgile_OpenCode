/**
 * PLT-17's `code_import_upload` object class (DBR-1.2): the file a person uploads for a code import, on its way to the job
 * that reads it. It may hold values that are hidden later, so nobody can download it, and it is deleted as soon as it was
 * read, at the latest after a day.
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'
import { CODE_IMPORT_CONTENT_TYPES, CODE_IMPORT_LIMITS } from '@nexgile/platform-client'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'

export const CODE_IMPORT_UPLOAD_CLASS = 'code_import_upload'
export const READ_JOB = 'specs.code_imports.read'
/** A run that fails for another reason than the file is tried again. */
export const READ_ATTEMPTS = 3

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error(`${READ_JOB} is enqueued in the transaction of storage.verify only`)
    },
  }),
)

async function uploaded(tx: OrgTx | Tx, object: ObjectRow): Promise<void> {
  if (!object.orgId) return
  const rows = await tx.named('specs.code_imports.uploaded')<{ id: string }>`
    update code_import_versions set state = 'processing' where org_id = ${object.orgId} and object_id = ${object.id} and state = 'uploading' returning id`
  for (const { id } of rows)
    await IN_TX.enqueue({ kind: READ_JOB, orgId: object.orgId, payload: { orgId: object.orgId, versionId: id }, dedupeKey: `${READ_JOB}:${id}`, maxAttempts: READ_ATTEMPTS }, tx as Tx & { orgId?: string })
}

async function rejected(tx: OrgTx | Tx, object: ObjectRow): Promise<void> {
  if (!object.orgId) return
  await tx.named('specs.code_imports.upload_rejected')`
    update code_import_versions set state = 'failed', failure = 'upload_rejected', object_id = null where org_id = ${object.orgId} and object_id = ${object.id} and state = 'uploading'`
}

export const CODE_IMPORT_UPLOAD_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'DBR-1.2',
  maxBytes: CODE_IMPORT_LIMITS.fileBytes,
  contentTypes: CODE_IMPORT_CONTENT_TYPES,
  uploadedBy: 'browser',
  retentionDays: 1,
  countsTowardQuota: false,
  canRead: async () => false,
  onReady: uploaded,
  onRejected: rejected,
}
