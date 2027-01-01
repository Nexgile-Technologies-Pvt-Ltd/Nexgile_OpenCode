/**
 * The `file_transfers` rows of WEB-14 (migration 0030): every query of the module, in the caller's transaction.
 * Each query runs under the organisation's row-level security (`Db.withOrg`), except the sweep's
 * (the `file_transfers.sweep` system task, SYSTEM_DB_USES.md).
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { FileTransferDirection, FileTransferState } from '@nexgile/platform-client'

export interface TransferRow {
  id: string
  orgId: string
  workspaceId: string
  direction: FileTransferDirection
  objectId: string | null
  requestedBy: string
  fileName: string
  sizeBytes: number
  /** Lower-case hex; declared by the browser for an upload, computed by the store for a download. */
  sha256: string | null
  state: FileTransferState
  workspacePath: string | null
  /** A download being sent in parts: the id its object will get, and the storage service's upload id. */
  uploadObjectId: string | null
  uploadId: string | null
  createdAt: Date
  finishedAt: Date | null
  expiresAt: Date
}

/** A transfer row is kept this long after it was created (its object is gone after a day). */
export const TRANSFER_ROW_RETENTION_MS = 30 * 86_400_000
/** A transfer (and its object) lasts a day. */
export const TRANSFER_LIFETIME_MS = 86_400_000
/** An upload counts as in flight until it is claimed or fails, for at most an hour (PLT-17's pending lifetime). */
export const IN_FLIGHT_WINDOW_MS = 3_600_000

const columns = (tx: Tx) => tx.fragment`id, org_id, workspace_id, direction, object_id, requested_by, file_name,
  size_bytes::text as size_bytes, encode(sha256, 'hex') as sha256, state, workspace_path, upload_object_id, upload_id, created_at,
  finished_at, expires_at`

type Raw = Record<string, unknown>
const date = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)))

export function transferFromRow(r: Raw): TransferRow {
  return {
    id: r.id as string,
    orgId: r.org_id as string,
    workspaceId: r.workspace_id as string,
    direction: r.direction as FileTransferDirection,
    objectId: (r.object_id as string | null) ?? null,
    requestedBy: r.requested_by as string,
    fileName: r.file_name as string,
    sizeBytes: Number(r.size_bytes),
    sha256: (r.sha256 as string | null) ?? null,
    state: r.state as FileTransferState,
    workspacePath: (r.workspace_path as string | null) ?? null,
    uploadObjectId: (r.upload_object_id as string | null) ?? null,
    uploadId: (r.upload_id as string | null) ?? null,
    createdAt: date(r.created_at) as Date,
    finishedAt: date(r.finished_at),
    expiresAt: date(r.expires_at) as Date,
  }
}

export interface NewTransfer {
  id: string
  workspaceId: string
  direction: FileTransferDirection
  objectId: string | null
  requestedBy: string
  fileName: string
  sizeBytes: number
  sha256: string | null
  /** A download: its multipart upload. */
  upload?: { objectId: string; uploadId: string }
  createdAt: Date
}

export async function insertTransfer(tx: OrgTx, t: NewTransfer): Promise<TransferRow> {
  const rows = await tx.named('file_transfers.insert')`
    insert into file_transfers (id, org_id, workspace_id, direction, object_id, requested_by, file_name, size_bytes, sha256,
      state, upload_object_id, upload_id, created_at, expires_at)
    values (${t.id}, ${tx.orgId}, ${t.workspaceId}, ${t.direction}, ${t.objectId}, ${t.requestedBy}, ${t.fileName}, ${t.sizeBytes},
      decode(${t.sha256}::text, 'hex'), 'awaiting_upload', ${t.upload?.objectId ?? null}, ${t.upload?.uploadId ?? null}, ${t.createdAt},
      ${new Date(t.createdAt.getTime() + TRANSFER_LIFETIME_MS)})
    returning ${columns(tx)}`
  return transferFromRow((rows as Raw[])[0]!)
}

/** The transfer of this workspace (null for another workspace's, or none); `forUpdate` locks it. */
export async function findTransfer(tx: OrgTx, id: string, workspaceId: string, opts: { forUpdate?: boolean } = {}): Promise<TransferRow | null> {
  const rows = opts.forUpdate
    ? await tx.named('file_transfers.find_locked')`select ${columns(tx)} from file_transfers where id = ${id} and workspace_id = ${workspaceId} for update`
    : await tx.named('file_transfers.find')`select ${columns(tx)} from file_transfers where id = ${id} and workspace_id = ${workspaceId}`
  const r = (rows as Raw[])[0]
  return r ? transferFromRow(r) : null
}

/**
 * The `onReady` of `workspace_upload` (storage.verify's transaction): the upload of this object turns `stored`.
 * A transfer already past `awaiting_upload` (or none) is left as it is.
 */
export async function markUploadStored(tx: Tx, objectId: string): Promise<void> {
  await tx.named('file_transfers.stored')`
    update file_transfers set state = 'stored' where object_id = ${objectId} and direction = 'upload' and state = 'awaiting_upload'`
}

/** The `onRejected` of `workspace_upload` (storage.verify's transaction): the upload of this object turns `failed`. */
export async function markUploadRejected(tx: Tx, objectId: string): Promise<void> {
  await tx.named('file_transfers.rejected')`
    update file_transfers set state = 'failed', finished_at = now()
    where object_id = ${objectId} and direction = 'upload' and state = 'awaiting_upload'`
}

/**
 * The person cancels an upload (`fileTransfers.cancel`): `awaiting_upload` or `stored` turns `failed`; null when it
 * is already past both. The caller holds the row (`findTransfer` with `forUpdate`), so a claim waits for it.
 */
export async function markUploadCancelled(tx: OrgTx, id: string, at: Date): Promise<TransferRow | null> {
  const rows = await tx.named('file_transfers.cancelled')`
    update file_transfers set state = 'failed', finished_at = ${at}
    where id = ${id} and direction = 'upload' and state in ('awaiting_upload', 'stored') returning ${columns(tx)}`
  const r = (rows as Raw[])[0]
  return r ? transferFromRow(r) : null
}

/** A transfer that cannot finish (an upload's object rejected, a download whose parts did not make the file) turns `failed`. */
export async function markFailed(tx: OrgTx, id: string, at: Date): Promise<TransferRow | null> {
  const rows = await tx.named('file_transfers.failed')`
    update file_transfers set state = 'failed', finished_at = ${at}, upload_id = null
    where id = ${id} and state = 'awaiting_upload' returning ${columns(tx)}`
  const r = (rows as Raw[])[0]
  return r ? transferFromRow(r) : null
}

export async function markClaimed(tx: OrgTx, id: string, workspacePath: string, at: Date): Promise<TransferRow> {
  const rows = await tx.named('file_transfers.claimed')`
    update file_transfers set state = 'claimed', workspace_path = ${workspacePath}, finished_at = ${at}
    where id = ${id} and state = 'stored' returning ${columns(tx)}`
  return transferFromRow((rows as Raw[])[0]!)
}

/**
 * Takes a download's multipart upload for `complete` (its `upload_id` is cleared), so a second `complete` at the same
 * time finds none; false when another took it, or the transfer is past `awaiting_upload`.
 */
export async function takeUpload(tx: OrgTx, id: string, uploadId: string): Promise<boolean> {
  const rows = await tx.named('file_transfers.take_upload')`
    update file_transfers set upload_id = null where id = ${id} and direction = 'download' and state = 'awaiting_upload' and upload_id = ${uploadId}
    returning id`
  return rows.length > 0
}

/** Gives the upload back after a `complete` that found a part missing, so the part can still come. */
export async function returnUpload(tx: OrgTx, id: string, uploadId: string): Promise<void> {
  await tx.named('file_transfers.return_upload')`
    update file_transfers set upload_id = ${uploadId} where id = ${id} and state = 'awaiting_upload' and upload_id is null`
}

/** A download whose parts were joined: its object, the runner's SHA-256 of the whole file, `stored`. */
export async function markDownloadStored(tx: OrgTx, id: string, objectId: string, sha256: string, at: Date): Promise<TransferRow | null> {
  const rows = await tx.named('file_transfers.download_stored')`
    update file_transfers set state = 'stored', object_id = ${objectId}, sha256 = decode(${sha256}, 'hex'), finished_at = ${at},
      upload_object_id = null, upload_id = null
    where id = ${id} and direction = 'download' and state = 'awaiting_upload' returning ${columns(tx)}`
  const r = (rows as Raw[])[0]
  return r ? transferFromRow(r) : null
}

/**
 * Takes the person's lock for the in-flight count (released when the transaction ends), so two creates at once
 * cannot both see room for one more.
 */
export async function lockRequester(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('file_transfers.lock_requester')`select pg_advisory_xact_lock(hashtextextended(${`file_transfers:${userId}`}, 0))`
}

/** Uploads of the person started within the window and not yet claimed, failed or expired. */
export async function uploadsInFlight(tx: OrgTx, userId: string, now: Date): Promise<number> {
  const since = new Date(now.getTime() - IN_FLIGHT_WINDOW_MS)
  const rows = await tx.named('file_transfers.in_flight')<{ n: number }>`
    select count(*)::int as n from file_transfers
    where org_id = ${tx.orgId} and requested_by = ${userId} and direction = 'upload' and created_at > ${since}
      and state in ('awaiting_upload', 'stored')`
  return rows[0]?.n ?? 0
}

/** The oldest in-flight upload's start, for `retryAfterSeconds` when the person is at the limit. */
export async function oldestInFlight(tx: OrgTx, userId: string, now: Date): Promise<Date | null> {
  const since = new Date(now.getTime() - IN_FLIGHT_WINDOW_MS)
  const rows = await tx.named('file_transfers.oldest_in_flight')<{ at: Date | null }>`
    select min(created_at) as at from file_transfers
    where org_id = ${tx.orgId} and requested_by = ${userId} and direction = 'upload' and created_at > ${since}
      and state in ('awaiting_upload', 'stored')`
  return date(rows[0]?.at)
}

// ---- the sweep (the file_transfers.sweep system task, called from jobs.ts) ----

export interface SweepCounts {
  /** Transfers past `expires_at` that had not finished: now `expired`. */
  expired: number
  /** Rows older than 30 days, or of a deleted workspace: removed. */
  deleted: number
  /** Multipart uploads of the downloads that expired, for the job to drop. */
  abandoned: Array<{ orgId: string; objectId: string; uploadId: string }>
}

/** One pass of `file_transfers.sweep` over every organisation, in batches of `batch` rows. */
export async function sweepTransfers(tx: Tx, now: Date, batch = 1000): Promise<SweepCounts> {
  // `old` is the row before the update (a self-join in the update keeps the upload id the update clears).
  const expired = (await tx.named('file_transfers.sweep_expire')`
    with old as materialized (
          select id, upload_object_id, upload_id from file_transfers
          where expires_at <= ${now} and state in ('awaiting_upload', 'stored') limit ${batch} for update)
    update file_transfers t set state = 'expired', finished_at = ${now}, upload_id = null from old
    where t.id = old.id
    returning t.id, t.org_id, old.upload_object_id, old.upload_id`) as Raw[]
  const cutoff = new Date(now.getTime() - TRANSFER_ROW_RETENTION_MS)
  const old = await tx.named('file_transfers.sweep_delete')`
    delete from file_transfers where id in (select id from file_transfers where created_at < ${cutoff} limit ${batch}) returning id`
  const gone = await tx.named('file_transfers.sweep_deleted_workspaces')`
    delete from file_transfers where id in (
      select t.id from file_transfers t join workspaces w on w.id = t.workspace_id
      where w.state = 'deleted' and t.state not in ('awaiting_upload', 'stored') limit ${batch})
    returning id`
  const abandoned = expired
    .filter((r) => r.upload_object_id && r.upload_id)
    .map((r) => ({ orgId: r.org_id as string, objectId: r.upload_object_id as string, uploadId: r.upload_id as string }))
  return { expired: expired.length, deleted: old.length + gone.length, abandoned }
}
