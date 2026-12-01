/**
 * Data export requests (OPS-07 step 5): one row of `data_exports` (migration 0038) per export, an organisation's
 * (`kind 'org'`, in its `withOrg`) or a person's own (`kind 'personal'`, in their `withUser`, no organisation). A
 * request is made with its `privacy.export` job in one transaction, so both exist or neither does; the job
 * (export-job.ts) builds the archive and marks the row `ready` (or `failed`). The retention job marks a `ready` row
 * `expired` once its archive's 7 days are over and deletes the row 30 days after it was made.
 *
 * The rows hold ids, times, counts and a short reason, never a name or an email; the audit rows of an export
 * (`privacy.export_requested`, `privacy.export_downloaded`) carry its id the same way.
 */
import type { JobQueue, OrgTx, Tx } from '@nexgile/db'
import type { DataExport } from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import type { RequestedBy } from './requests.ts'

export const EXPORT_JOB = 'privacy.export'
/** Attempts of one export's job before it is `failed` (the job also retries a runner that did not answer). */
export const EXPORT_JOB_ATTEMPTS = 3
/** Rows the list routes return (the newest). */
export const EXPORT_LIST_LIMIT = 50
/** A row is deleted this many days after it was made (its archive went after 7). */
export const EXPORT_ROW_RETENTION_DAYS = 30

export type ExportKind = 'org' | 'personal'
export type ExportStatus = 'queued' | 'running' | 'ready' | 'failed' | 'expired'

export interface ExportRow {
  id: string
  kind: ExportKind
  orgId: string | null
  ownerUserId: string | null
  requestedBy: string | null
  status: ExportStatus
  objectId: string | null
  fileName: string | null
  sizeBytes: number | null
  counts: Record<string, number>
  error: string | null
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
  expiresAt: Date | null
}

interface RawExport {
  id: string
  kind: ExportKind
  org_id: string | null
  owner_user_id: string | null
  requested_by: string | null
  status: ExportStatus
  object_id: string | null
  file_name: string | null
  size_bytes: string | number | null
  counts: Record<string, number> | string
  error: string | null
  created_at: Date
  started_at: Date | null
  finished_at: Date | null
  expires_at: Date | null
}

const date = (v: Date | null): Date | null => (v ? new Date(v) : null)

export function exportOf(r: RawExport): ExportRow {
  return {
    id: r.id,
    kind: r.kind,
    orgId: r.org_id,
    ownerUserId: r.owner_user_id,
    requestedBy: r.requested_by,
    status: r.status,
    objectId: r.object_id,
    fileName: r.file_name,
    sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
    counts: (typeof r.counts === 'string' ? JSON.parse(r.counts) : r.counts) ?? {},
    error: r.error,
    createdAt: new Date(r.created_at),
    startedAt: date(r.started_at),
    finishedAt: date(r.finished_at),
    expiresAt: date(r.expires_at),
  }
}

/** The answer of the routes, without the download link (the `GET` of one export adds it for the person who asked). */
export function exportView(row: ExportRow, callerUserId: string, now: Date): DataExport {
  // A `ready` row whose archive's time is over is shown as expired before the retention job gets to it.
  const status: ExportStatus = row.status === 'ready' && row.expiresAt && row.expiresAt.getTime() <= now.getTime() ? 'expired' : row.status
  return {
    exportId: row.id,
    kind: row.kind,
    status,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    requestedByMe: row.requestedBy !== null && row.requestedBy === callerUserId,
    ...(status === 'ready' && row.objectId && row.requestedBy === callerUserId ? { objectId: row.objectId } : {}),
    ...(status === 'ready' && row.fileName ? { fileName: row.fileName } : {}),
    ...(row.expiresAt && (status === 'ready' || status === 'expired') ? { expiresAt: row.expiresAt.toISOString() } : {}),
    ...(status === 'ready' && row.sizeBytes !== null ? { sizeBytes: row.sizeBytes } : {}),
    ...(status === 'ready' ? { counts: row.counts } : {}),
    ...(status === 'failed' && row.error ? { error: row.error } : {}),
  }
}

async function auditRequested(audit: AuditSink, tx: Tx, row: ExportRow, who: RequestedBy): Promise<void> {
  await audit.record(
    {
      action: 'privacy.export_requested',
      orgId: row.orgId,
      actor: who.actor,
      target: row.kind === 'org' ? { type: 'organization', id: row.orgId! } : { type: 'user', id: row.ownerUserId! },
      outcome: 'success',
      details: { export_id: row.id, kind: row.kind },
      requestId: who.requestId ?? null,
      ip: who.ip ?? null,
      userAgent: who.userAgent ?? null,
    },
    tx,
  )
}

export interface NewExport {
  requestedBy: string
  at: Date
  audit: AuditSink
  who: RequestedBy
  queue: JobQueue
}

async function insertExport(tx: Tx, kind: ExportKind, orgId: string | null, ownerUserId: string | null, input: NewExport): Promise<ExportRow> {
  const rows = await tx.named('privacy.export_insert')<RawExport>`
    insert into data_exports (id, kind, org_id, owner_user_id, requested_by, created_at)
    values (${Bun.randomUUIDv7()}, ${kind}, ${orgId}, ${ownerUserId}, ${input.requestedBy}, ${input.at})
    returning *`
  const row = exportOf(rows[0]!)
  // One job per export: the dedupe key is the export's id. A personal export's job has no organisation and names the
  // person, whose transaction sees the row; migration 0038's `user_own_export_job` lets that transaction see the job.
  const payload = kind === 'personal' ? { export_id: row.id, user_id: ownerUserId } : { export_id: row.id }
  await input.queue.enqueue({ kind: EXPORT_JOB, payload, dedupeKey: `${EXPORT_JOB}:${row.id}`, maxAttempts: EXPORT_JOB_ATTEMPTS }, tx as Tx & { orgId?: string })
  await auditRequested(input.audit, tx, row, input.who)
  return row
}

/** An export of the transaction's organisation, with its job and its audit row. */
export function createOrgExport(tx: OrgTx, input: NewExport): Promise<ExportRow> {
  return insertExport(tx, 'org', tx.orgId, null, input)
}

/** An export of a person's own data, in their `withUser` (no organisation), with its job and its audit row. */
export function createPersonalExport(tx: Tx, userId: string, input: NewExport): Promise<ExportRow> {
  return insertExport(tx, 'personal', null, userId, input)
}

/** One export the transaction can see (its organisation's, or the person's own outside any organisation). */
export async function exportById(tx: Tx, id: string): Promise<ExportRow | null> {
  const rows = await tx.named('privacy.export_get')<RawExport>`select * from data_exports where id = ${id}`
  return rows[0] ? exportOf(rows[0]) : null
}

/** The newest exports of an organisation (in its `withOrg`) or of a person (in their `withUser`). */
export async function listExports(tx: Tx, of: { orgId: string } | { ownerUserId: string }): Promise<ExportRow[]> {
  const rows =
    'orgId' in of
      ? await tx.named('privacy.export_list_org')<RawExport>`
          select * from data_exports where org_id = ${of.orgId} order by created_at desc, id desc limit ${EXPORT_LIST_LIMIT}`
      : await tx.named('privacy.export_list_personal')<RawExport>`
          select * from data_exports where org_id is null and owner_user_id = ${of.ownerUserId} order by created_at desc, id desc limit ${EXPORT_LIST_LIMIT}`
  return rows.map(exportOf)
}

/**
 * Marks an export `running` (again, after a crash). Null when it is already finished (`ready`, `failed`, `expired`):
 * a job delivered twice does nothing the second time.
 */
export async function markRunning(tx: Tx, id: string, at: Date): Promise<ExportRow | null> {
  const rows = await tx.named('privacy.export_running')<RawExport>`
    update data_exports set status = 'running', started_at = coalesce(started_at, ${at})
    where id = ${id} and status in ('queued', 'running')
    returning *`
  return rows[0] ? exportOf(rows[0]) : null
}

export async function markReady(
  tx: Tx,
  id: string,
  done: { objectId: string; fileName: string; sizeBytes: number; counts: Record<string, number>; at: Date; expiresAt: Date },
): Promise<boolean> {
  const rows = await tx.named('privacy.export_ready')`
    update data_exports set status = 'ready', object_id = ${done.objectId}, file_name = ${done.fileName}, size_bytes = ${done.sizeBytes},
      counts = ${done.counts as unknown as Record<string, unknown>}::jsonb, error = null, finished_at = ${done.at}, expires_at = ${done.expiresAt}
    where id = ${id} and status = 'running'
    returning id`
  return rows.length === 1
}

export async function markFailed(tx: Tx, id: string, error: string, at: Date): Promise<boolean> {
  const rows = await tx.named('privacy.export_failed')`
    update data_exports set status = 'failed', error = ${error.slice(0, 500)}, finished_at = ${at}
    where id = ${id} and status in ('queued', 'running')
    returning id`
  return rows.length === 1
}

/** `privacy.export_downloaded`, when a download link is issued to the person who asked. */
export async function auditDownloaded(audit: AuditSink, tx: Tx, row: ExportRow, objectId: string, who: RequestedBy): Promise<void> {
  await audit.record(
    {
      action: 'privacy.export_downloaded',
      orgId: row.orgId,
      actor: who.actor,
      target: row.kind === 'org' ? { type: 'organization', id: row.orgId! } : { type: 'user', id: row.ownerUserId! },
      outcome: 'success',
      details: { export_id: row.id, kind: row.kind, object_id: objectId },
      requestId: who.requestId ?? null,
      ip: who.ip ?? null,
      userAgent: who.userAgent ?? null,
    },
    tx,
  )
}
