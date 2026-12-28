/**
 * The rows of `feedback_attachments` (migrations 0067, 0068, 0350 and 0436) and their JSON (SAG-05 M2). The routes, the inspection
 * and the sweep are in attachments.ts; an item's answer lists its files through `attachmentsOfItem`.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { feedbackAttachmentUrl, type AttachmentRefusal, type FeedbackFromApplication, type AttachmentStatus, type FeedbackAttachment } from '@nexgile/platform-client'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export interface FeedbackAttachmentRow {
  id: string
  orgId: string
  itemId: string
  projectId: string
  name: string
  contentType: string
  sizeBytes: number
  /** Null for a file of an application's message until its bytes are here (BTN-1). */
  sha256: string | null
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

// ---- BTN-1: the files an application's message announced ----
//
// Their rows have `upload_until`: `uploading` until the bytes come through the one-time address, whose token's digest is
// `upload_token_hash` while it is good. They stay with the item, also when no file ever comes: the item then says so.

export async function announceFile(
  tx: OrgTx,
  f: { itemId: string; name: string; contentType: string; sizeBytes: number; tokenHash: string | null; until: Date; now: Date },
): Promise<void> {
  await tx.named('feedback.application_files.announce')`
    insert into feedback_attachments (id, org_id, item_id, name, content_type, size_bytes, status, upload_token_hash, upload_until, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${f.itemId}, ${f.name}, ${f.contentType}, ${f.sizeBytes}, 'uploading', ${f.tokenHash}, ${f.until}, ${f.now})`
}

/** The announced files of an item that did not come: their addresses end, the message was sent again and announces them anew. */
export async function forgetAnnounced(tx: OrgTx, itemId: string): Promise<void> {
  await tx.named('feedback.application_files.forget')`
    delete from feedback_attachments where org_id = ${tx.orgId} and item_id = ${itemId} and upload_until is not null and status = 'uploading'`
}

export interface SentFileRow {
  id: string
  itemId: string
  projectId: string
  name: string
  contentType: string
  sizeBytes: number
  status: AttachmentStatus
  refuseReason: AttachmentRefusal | null
}

const SENT_COLUMNS = (tx: OrgTx) => tx.fragment`
  a.id, a.item_id as "itemId", i.project_id as "projectId", a.name, a.content_type as "contentType", a.size_bytes::int as "sizeBytes", a.status, a.refuse_reason as "refuseReason"`

export async function sentFilesOfItem(tx: OrgTx, itemId: string): Promise<SentFileRow[]> {
  return await tx.named('feedback.application_files.of_item')<SentFileRow>`
    select ${SENT_COLUMNS(tx)} from feedback_attachments a join feedback_items i on i.org_id = a.org_id and i.id = a.item_id
    where a.org_id = ${tx.orgId} and a.item_id = ${itemId} and a.upload_until is not null order by a.created_at, a.id`
}

/** The file an address is for, while it is good and only for the sender whose message announced it. */
export async function sentFileOf(tx: OrgTx, by: { tokenHash: string; senderId: string; now: Date }): Promise<SentFileRow | null> {
  const rows = await tx.named('feedback.application_files.by_token')<SentFileRow>`
    select ${SENT_COLUMNS(tx)} from feedback_attachments a join feedback_items i on i.org_id = a.org_id and i.id = a.item_id
    where a.org_id = ${tx.orgId} and a.upload_token_hash = ${by.tokenHash} and a.status = 'uploading' and a.upload_until > ${by.now} and i.sender_id = ${by.senderId}`
  return rows[0] ?? null
}

/** What the files of a sender's messages since `since` add up to, those still on their way included. */
export async function sentBytesSince(tx: OrgTx, senderId: string, since: Date): Promise<number> {
  const rows = await tx.named('feedback.application_files.day')<{ n: number }>`
    select coalesce(sum(a.size_bytes), 0)::float8 as n from feedback_items i join feedback_attachments a on a.org_id = i.org_id and a.item_id = i.id
    where i.org_id = ${tx.orgId} and i.sender_id = ${senderId} and i.created_at >= ${since} and a.upload_until is not null and a.status <> 'refused'
      and (a.status = 'ready' or a.upload_token_hash is not null)`
  return rows[0]?.n ?? 0
}

/** The files that were announced and are not here, with why. */
export async function missingFilesOfItem(tx: OrgTx, itemId: string): Promise<FeedbackFromApplication['missingFiles']> {
  return (await sentFilesOfItem(tx, itemId))
    .filter((f) => f.status !== 'ready')
    .slice(0, ITEM_ATTACHMENTS_LISTED)
    .map((f) => ({ name: f.name, contentType: f.contentType, reason: f.refuseReason ?? 'not_arrived' }))
}
