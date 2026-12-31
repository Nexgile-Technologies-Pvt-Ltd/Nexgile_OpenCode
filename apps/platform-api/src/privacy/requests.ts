/**
 * Deletion requests (OPS-07 step 3): one row of `deletion_requests` per request to delete an organisation, a workspace
 * or a person. A request is made in the transaction of the change that asks for it (the organisation's `deleted_at`,
 * the workspace's `desired_state = deleted`, the person's `deleted_at`), so the two commit together; the
 * `privacy.deletion` job (deletion-job.ts) carries it out after `hard_delete_after`. A subject has at most one open
 * request: asking again returns the open one.
 *
 * The row holds ids, times and counts only, never a name or an email, so it can stay as the tombstone once the
 * subject's data is gone. Its audit events (`privacy.deletion_requested`, `privacy.deletion_cancelled`) carry the
 * request id the same way.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { AuditActorType, AuditSink } from '../audit/sink.ts'

export type DeletionSubject = 'user' | 'org' | 'workspace'
export const DELETION_SUBJECTS: readonly DeletionSubject[] = ['user', 'org', 'workspace']

/** api: the person through the API; retention: the 90-day workspace rule; operator: `bun run admin delete`; account: with its person's account. */
export type DeletionSource = 'api' | 'retention' | 'operator' | 'account'
export const DELETION_SOURCES: readonly DeletionSource[] = ['api', 'retention', 'operator', 'account']

export type DeletionStatus = 'scheduled' | 'running' | 'done' | 'cancelled' | 'failed'
export const DELETION_STATUSES: readonly DeletionStatus[] = ['scheduled', 'running', 'done', 'cancelled', 'failed']

/** A deleted organisation or account can be restored for this many days (`hardDeleteAfter`, OPS-07 step 2). */
export const GRACE_DAYS = 7
export const DAY_MS = 86_400_000

/** One step's record in `steps`: done once, with its counts; or failed, with when it first failed. */
export interface StepRecord {
  status: 'running' | 'done' | 'failed'
  /** ISO time of the last change. */
  at: string
  attempts: number
  /** Counts (and short codes) the step returned; never a name, an email or a secret. */
  result?: Record<string, number | string | boolean>
  /** The last failure, redacted and cut to 500 characters. */
  error?: string
  /** When the step failed first in a row of failures (the 24-hour ticket counts from it). */
  failingSince?: string
}

/** What the request found when it was made: the volumes and snapshots outlive `workspaces.volume_ref`. */
export interface DeletionTargets {
  workspaces?: Array<{ orgId: string; workspaceId: string; volumeRef: string | null }>
}

export interface DeletionRequest {
  id: string
  subjectType: DeletionSubject
  subjectId: string
  subjectOrgId: string | null
  requestedBy: string | null
  source: DeletionSource
  requestedAt: Date
  hardDeleteAfter: Date
  status: DeletionStatus
  targets: DeletionTargets
  steps: Record<string, StepRecord>
  startedAt: Date | null
  leaseUntil: Date | null
  completedAt: Date | null
  cancelledAt: Date | null
  overdueAt: Date | null
}

export interface RawRequest {
  id: string
  subject_type: DeletionSubject
  subject_id: string
  subject_org_id: string | null
  requested_by: string | null
  source: DeletionSource
  requested_at: Date
  hard_delete_after: Date
  status: DeletionStatus
  targets: DeletionTargets | string
  steps: Record<string, StepRecord> | string
  started_at: Date | null
  lease_until: Date | null
  completed_at: Date | null
  cancelled_at: Date | null
  overdue_at: Date | null
}

const json = <T>(v: T | string): T => (typeof v === 'string' ? (JSON.parse(v) as T) : v)
const date = (v: Date | null): Date | null => (v ? new Date(v) : null)

export function requestOf(r: RawRequest): DeletionRequest {
  return {
    id: r.id,
    subjectType: r.subject_type,
    subjectId: r.subject_id,
    subjectOrgId: r.subject_org_id,
    requestedBy: r.requested_by,
    source: r.source,
    requestedAt: new Date(r.requested_at),
    hardDeleteAfter: new Date(r.hard_delete_after),
    status: r.status,
    targets: json(r.targets) ?? {},
    steps: json(r.steps) ?? {},
    startedAt: date(r.started_at),
    leaseUntil: date(r.lease_until),
    completedAt: date(r.completed_at),
    cancelledAt: date(r.cancelled_at),
    overdueAt: date(r.overdue_at),
  }
}

/** The open (scheduled or running) request about a subject, in a transaction that can see it. */
export async function openRequest(tx: Tx, subjectType: DeletionSubject, subjectId: string): Promise<DeletionRequest | null> {
  const rows = await tx.named('privacy.request_open')<RawRequest>`
    select * from deletion_requests where subject_type = ${subjectType} and subject_id = ${subjectId} and status in ('scheduled', 'running')`
  return rows[0] ? requestOf(rows[0]) : null
}

/** A request by id, in a transaction that can see it. */
export async function requestById(tx: Tx, id: string): Promise<DeletionRequest | null> {
  const rows = await tx.named('privacy.request_get')<RawRequest>`select * from deletion_requests where id = ${id}`
  return rows[0] ? requestOf(rows[0]) : null
}

interface NewRequest {
  subjectType: DeletionSubject
  subjectId: string
  subjectOrgId: string | null
  requestedBy: string | null
  source: DeletionSource
  at: Date
  hardDeleteAfter: Date
  targets: DeletionTargets
}

/** Inserts a request, or returns the subject's open one (`created: false`). */
async function insertRequest(tx: Tx, input: NewRequest): Promise<{ request: DeletionRequest; created: boolean }> {
  const rows = await tx.named('privacy.request_insert')<RawRequest>`
    insert into deletion_requests (id, subject_type, subject_id, subject_org_id, requested_by, source, requested_at, hard_delete_after, targets)
    values (${Bun.randomUUIDv7()}, ${input.subjectType}, ${input.subjectId}, ${input.subjectOrgId}, ${input.requestedBy}, ${input.source},
      ${input.at}, ${input.hardDeleteAfter}, ${input.targets as unknown as Record<string, unknown>}::jsonb)
    on conflict (subject_type, subject_id) where status in ('scheduled', 'running') do nothing
    returning *`
  if (rows[0]) return { request: requestOf(rows[0]), created: true }
  const open = await openRequest(tx, input.subjectType, input.subjectId)
  if (!open) throw new Error(`deletion request for ${input.subjectType} ${input.subjectId}: neither inserted nor open`)
  return { request: open, created: false }
}

/** The workspaces of the transaction's organisation (one with the machines of its threads, or all) with their volumes, for `targets`. */
export async function workspaceTargets(tx: OrgTx, workspaceId?: string): Promise<DeletionTargets> {
  const rows = await tx.named('privacy.workspace_targets')<{ id: string; volume_ref: string | null }>`
    select id, volume_ref from workspaces where org_id = ${tx.orgId} and (${workspaceId ?? null}::uuid is null or ${workspaceId ?? null}::uuid in (id, thread_of)) order by id`
  return { workspaces: rows.map((r) => ({ orgId: tx.orgId, workspaceId: r.id, volumeRef: r.volume_ref })) }
}

/** Who asked, for the audit row: a person (with their request), an operator, or the platform. */
export interface RequestedBy {
  actor: { type: AuditActorType; id: string | null }
  requestId?: string | null
  ip?: string | null
  userAgent?: string | null
  /** An operator's support ticket (`bun run admin delete --reason`), at most 200 characters in the audit row. */
  reason?: string
}

async function auditRequested(audit: AuditSink, tx: Tx, request: DeletionRequest, who: RequestedBy): Promise<void> {
  await audit.record(
    {
      action: 'privacy.deletion_requested',
      orgId: request.subjectOrgId,
      actor: who.actor,
      target: { type: request.subjectType === 'org' ? 'organization' : request.subjectType, id: request.subjectId },
      outcome: 'success',
      details: {
        request_id: request.id,
        subject_type: request.subjectType,
        source: request.source,
        hard_delete_after: request.hardDeleteAfter.toISOString(),
        ...(who.reason ? { reason: who.reason.slice(0, 200) } : {}),
      },
      requestId: who.requestId ?? null,
      ip: who.ip ?? null,
      userAgent: who.userAgent ?? null,
    },
    tx,
  )
}

/**
 * The request to delete the transaction's organisation, made with its `deleted_at` (PLT-04's `DELETE`): due
 * `GRACE_DAYS` later, until when an owner can restore it. Its workspaces and volumes are recorded in `targets`.
 */
export async function createOrgDeletionRequest(
  tx: OrgTx,
  input: { requestedBy: string | null; source: DeletionSource; at: Date; audit: AuditSink; who: RequestedBy },
): Promise<{ request: DeletionRequest; created: boolean }> {
  const made = await insertRequest(tx, {
    subjectType: 'org',
    subjectId: tx.orgId,
    subjectOrgId: tx.orgId,
    requestedBy: input.requestedBy,
    source: input.source,
    at: input.at,
    hardDeleteAfter: new Date(input.at.getTime() + GRACE_DAYS * DAY_MS),
    targets: await workspaceTargets(tx),
  })
  if (made.created) await auditRequested(input.audit, tx, made.request, input.who)
  return made
}

/**
 * The request to delete a workspace's data (its volume, snapshots, objects, secrets and rows), made when it is deleted
 * (PLT-07's `DELETE`, the 90-day rule, or its owner's account): due at `hardDeleteAfter`, PLT-07's volume retention.
 */
export async function createWorkspaceDeletionRequest(
  tx: OrgTx,
  workspaceId: string,
  input: { requestedBy: string | null; source: DeletionSource; at: Date; hardDeleteAfter: Date; audit: AuditSink; who: RequestedBy },
): Promise<{ request: DeletionRequest; created: boolean }> {
  const made = await insertRequest(tx, {
    subjectType: 'workspace',
    subjectId: workspaceId,
    subjectOrgId: tx.orgId,
    requestedBy: input.requestedBy,
    source: input.source,
    at: input.at,
    hardDeleteAfter: input.hardDeleteAfter,
    targets: await workspaceTargets(tx, workspaceId),
  })
  if (made.created) await auditRequested(input.audit, tx, made.request, input.who)
  return made
}

/** The request to delete a person (`DELETE /api/v1/me`, or an operator), in `withUser(userId)` or a system transaction. */
export async function createUserDeletionRequest(
  tx: Tx,
  userId: string,
  input: { requestedBy: string | null; source: DeletionSource; at: Date; audit: AuditSink; who: RequestedBy },
): Promise<{ request: DeletionRequest; created: boolean }> {
  const made = await insertRequest(tx, {
    subjectType: 'user',
    subjectId: userId,
    subjectOrgId: null,
    requestedBy: input.requestedBy,
    source: input.source,
    at: input.at,
    hardDeleteAfter: new Date(input.at.getTime() + GRACE_DAYS * DAY_MS),
    targets: {},
  })
  if (made.created) await auditRequested(input.audit, tx, made.request, input.who)
  return made
}

/**
 * Cancels the open request about a subject (a restore), with its `privacy.deletion_cancelled` row. Null when there is
 * none. A request that is running is cancelled too: the job checks the status before each step and stops.
 */
export async function cancelRequest(
  tx: Tx,
  subjectType: DeletionSubject,
  subjectId: string,
  input: { at: Date; audit: AuditSink; who: RequestedBy },
): Promise<DeletionRequest | null> {
  const rows = await tx.named('privacy.request_cancel')<RawRequest>`
    update deletion_requests set status = 'cancelled', cancelled_at = ${input.at}, lease_until = null
    where subject_type = ${subjectType} and subject_id = ${subjectId} and status in ('scheduled', 'running')
    returning *`
  const request = rows[0] ? requestOf(rows[0]) : null
  if (!request) return null
  await input.audit.record(
    {
      action: 'privacy.deletion_cancelled',
      orgId: request.subjectOrgId,
      actor: input.who.actor,
      target: { type: request.subjectType === 'org' ? 'organization' : request.subjectType, id: request.subjectId },
      outcome: 'success',
      details: { request_id: request.id, subject_type: request.subjectType, ...(input.who.reason ? { reason: input.who.reason.slice(0, 200) } : {}) },
      requestId: input.who.requestId ?? null,
      ip: input.who.ip ?? null,
      userAgent: input.who.userAgent ?? null,
    },
    tx,
  )
  return request
}
