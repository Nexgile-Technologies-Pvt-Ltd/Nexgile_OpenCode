/**
 * The rows of `feedback_attachments` (migrations 0067, 0068 and 0350) and their JSON (SAG-05 M2). The routes, the inspection
 * and the sweep are in attachments.ts; an item's answer lists its files through `attachmentsOfItem`.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { feedbackAttachmentUrl, type AttachmentRefusal, type AttachmentStatus, type FeedbackAttachment } from '@nexgile/platform-client'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export interface FeedbackAttachmentRow {
  id: string
  orgId: string
  itemId: string
  projectId: string
  name: string
  contentType: string
  sizeBytes: number
  sha256: string
  /** Null once the object is gone: a refused file's row stays a day longer, with its reason. */
  objectId: string | null
  status: AttachmentStatus
  refuseReason: AttachmentRefusal | null
  refuseRule: string | null
  width: number | null
  height: number | null
  createdBy: string | null
  tokenId: string | null
  createdAt: Date
  readyAt: Date | null
}

const COLUMNS = (tx: OrgTx | Tx) => tx.fragment`
  a.id, a.org_id as "orgId", a.item_id as "itemId", i.project_id as "projectId", a.name, a.content_type as "contentType",
  a.size_bytes::int as "sizeBytes", a.sha256, a.object_id as "objectId", a.status, a.refuse_reason as "refuseReason",
  a.refuse_rule as "refuseRule", a.width, a.height, a.created_by as "createdBy", a.token_id as "tokenId",
  a.created_at as "createdAt", a.ready_at as "readyAt"`

/** One attachment of the transaction's organisation (with its item's project), or null. */
export async function readFeedbackAttachment(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<FeedbackAttachmentRow | null> {
  if (!UUID.test(id)) return null
  const rows = opts.forUpdate
    ? await tx.named('feedback.attachments.lock')<FeedbackAttachmentRow>`
        select ${COLUMNS(tx)} from feedback_attachments a join feedback_items i on i.id = a.item_id and i.org_id = a.org_id
        where a.id = ${id} and a.org_id = ${tx.orgId} for update of a`
    : await tx.named('feedback.attachments.read')<FeedbackAttachmentRow>`
        select ${COLUMNS(tx)} from feedback_attachments a join feedback_items i on i.id = a.item_id and i.org_id = a.org_id
        where a.id = ${id} and a.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

export function feedbackAttachmentJson(a: FeedbackAttachmentRow): FeedbackAttachment {
  return {
    id: a.id,
    itemId: a.itemId,
    name: a.name,
    contentType: a.contentType,
    sizeBytes: a.sizeBytes,
    status: a.status,
    refuseReason: a.refuseReason,
    width: a.width,
    height: a.height,
    url: feedbackAttachmentUrl(a.orgId, a.itemId, a.id),
    createdBy: a.createdBy,
    createdAt: new Date(a.createdAt).toISOString(),
  }
}

/** The most an item's answer lists: its ready files (at most 5) and the viewer's own that are not ready. */
export const ITEM_ATTACHMENTS_LISTED = 20

/**
 * An item's files as `viewerUserId` sees them, oldest first: the ready ones, and the viewer's own uploads that are
 * still being checked or were refused (so the uploader learns why). Nobody else sees a file before it passed. An upload
 * that never came, whose object the storage sweep removed, is no file of the item: its row waits for the daily sweep.
 */
export async function attachmentsOfItem(tx: OrgTx, itemId: string, viewerUserId: string | null): Promise<FeedbackAttachment[]> {
  const rows = await tx.named('feedback.attachments.of_item')<FeedbackAttachmentRow>`
    select ${COLUMNS(tx)} from feedback_attachments a join feedback_items i on i.id = a.item_id and i.org_id = a.org_id
    where a.org_id = ${tx.orgId} and a.item_id = ${itemId}
      and (a.status = 'ready' or (${viewerUserId}::uuid is not null and a.created_by = ${viewerUserId}::uuid))
      and (a.status <> 'uploading' or a.object_id is not null)
    order by a.created_at, a.id
    limit ${ITEM_ATTACHMENTS_LISTED}`
  return rows.map(feedbackAttachmentJson)
}

/** Attachments of the item that count toward its limit (every one not refused, and no upload that never came). */
export async function countItemAttachments(tx: OrgTx, itemId: string): Promise<number> {
  const rows = await tx.named('feedback.attachments.count')<{ n: number }>`
    select count(*)::int as n from feedback_attachments where org_id = ${tx.orgId} and item_id = ${itemId}
      and status <> 'refused' and (status <> 'uploading' or object_id is not null)`
  return rows[0]?.n ?? 0
}
