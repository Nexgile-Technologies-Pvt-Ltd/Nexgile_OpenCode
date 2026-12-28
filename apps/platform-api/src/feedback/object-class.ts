/**
 * PLT-17's `feedback_attachment` object class (SAG-05 M2): the files of feedback items, in the `objects` bucket, kept
 * as long as their item, counted toward the storage quota. Each object's `owner_ref` is `feedback_item:<itemId>`, and
 * one `feedback_attachments` row (attachments.ts) says what the file is and whether it passed its checks.
 *
 * A class of its own rather than SPC-17's `spec_attachment` (as the issue first said): SPC-17's sweep deletes every
 * `spec_attachment` object without a `spec_attachments` row, which would take every feedback file with it.
 *
 * - `canRead` (PLT-17's `objects.get` and `objects.downloadUrl`): `feedback.read` on the item's project, through the
 *   `feedback_item` resolver (authz.ts) on the route's own transaction, and only once the file is `ready` (before
 *   that, its uploader only). Anyone else gets PLT-17's 404.
 * - `onReady` (in `storage.verify`'s transaction that makes the object `ready`): the attachment, still `uploading`,
 *   gets `feedback.attachments.inspect` queued, which looks at the bytes before anyone sees them.
 * - `onRejected`: PLT-17's own check refused the upload (size, type or SHA-256): the attachment is `refused` with
 *   `upload_rejected`.
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'
import { FEEDBACK_ATTACHMENT_LIMITS, FEEDBACK_ATTACHMENT_TYPES } from '@nexgile/platform-client'
import type { RequestContext } from '../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../modules/storage/classes.ts'
import { FEEDBACK_ITEM_RESOURCE, feedbackResolvers } from './authz.ts'

export const FEEDBACK_ATTACHMENT_CLASS = 'feedback_attachment'
export const FEEDBACK_INSPECT_JOB = 'feedback.attachments.inspect'

const OWNER_REF = /^feedback_item:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export const feedbackOwnerRef = (itemId: string): string => `feedback_item:${itemId}`

/** The item id of a `feedback_item:<id>` owner reference, or null. */
export function itemIdOfOwnerRef(ownerRef: string | null | undefined): string | null {
  return OWNER_REF.exec(ownerRef ?? '')?.[1] ?? null
}

const ITEM_RESOLVER = feedbackResolvers().find((r) => r.type === FEEDBACK_ITEM_RESOURCE)!

interface ObjectAttachment {
  id: string
  itemId: string
  status: string
  createdBy: string | null
}

async function attachmentOfObject(tx: OrgTx | Tx, orgId: string, objectId: string): Promise<ObjectAttachment | null> {
  const rows = await tx.named('feedback.attachments.of_object')<ObjectAttachment>`
    select id, item_id as "itemId", status, created_by as "createdBy" from feedback_attachments
    where object_id = ${objectId} and org_id = ${orgId}`
  return rows[0] ?? null
}

/** The class's read rule: `feedback.read` on the item, and a ready file (or the uploader's own). */
export async function canReadFeedbackObject(ctx: Pick<RequestContext, 'principal' | 'org'>, object: ObjectRow): Promise<boolean> {
  const itemId = itemIdOfOwnerRef(object.ownerRef)
  const tx = ctx.org?.tx
  if (!itemId || !tx || !object.orgId || object.orgId !== tx.orgId) return false
  const a = await attachmentOfObject(tx, object.orgId, object.id)
  if (!a || a.itemId !== itemId) return false
  const me = ctx.principal.kind === 'user' ? ctx.principal.userId : null
  if (a.status !== 'ready' && (me === null || a.createdBy !== me)) return false
  const actions = await ITEM_RESOLVER.resolve(tx, ctx.principal, { type: FEEDBACK_ITEM_RESOURCE, id: itemId, orgId: tx.orgId })
  return actions?.has('feedback.read') ?? false
}

/** Enqueues only inside the transaction that made the object ready, so it never opens a connection of its own. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('feedback.attachments.inspect is enqueued in the transaction of storage.verify only')
    },
  }),
)

/** `onReady`: an attachment still `uploading` goes to the inspection. */
export async function feedbackObjectReady(tx: OrgTx | Tx, object: ObjectRow): Promise<void> {
  if (!object.orgId) return
  const a = await attachmentOfObject(tx, object.orgId, object.id)
  if (!a || a.status !== 'uploading') return
  await IN_TX.enqueue(
    { kind: FEEDBACK_INSPECT_JOB, orgId: object.orgId, payload: { orgId: object.orgId, attachmentId: a.id }, dedupeKey: `feedback-attachment-inspect:${a.id}` },
    tx as Tx & { orgId?: string },
  )
}

/** `onRejected`: PLT-17 refused the upload, so the attachment is refused (its object is PLT-17's to delete). */
export async function feedbackObjectRejected(tx: OrgTx | Tx, object: ObjectRow): Promise<void> {
  if (!object.orgId) return
  await tx.named('feedback.attachments.upload_rejected')`
    update feedback_attachments set status = 'refused', refuse_reason = 'upload_rejected'
    where object_id = ${object.id} and org_id = ${object.orgId} and status = 'uploading'`
}

/** The class as PLT-17's registry holds it (modules/storage/classes.ts). */
export const FEEDBACK_ATTACHMENT_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'SAG-05',
  maxBytes: FEEDBACK_ATTACHMENT_LIMITS.maxBytes,
  contentTypes: FEEDBACK_ATTACHMENT_TYPES,
  // browsers and API clients through the signed PUT; the files of an application's message come through this service (BTN-1)
  uploadedBy: 'both',
  retentionDays: null,
  countsTowardQuota: true,
  canRead: canReadFeedbackObject,
  onReady: feedbackObjectReady,
  onRejected: feedbackObjectRejected,
}
