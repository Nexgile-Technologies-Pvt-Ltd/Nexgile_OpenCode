/**
 * Images and files attached to spec documents, comments, work items (SPC-17), test cases (TST-1), the executions of
 * test runs (evidence, TST-3.2) and the proofs of a regulation's controls (SCP-7). The bytes are PLT-17 objects of the
 * class `spec_attachment` (modules/storage/classes.ts); `spec_attachments` (migration 0066) says what each one belongs
 * to, its state and who added it.
 *
 * Routes (`@nexgile/platform-client` schemas/specs-attachments.ts):
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/attachments   specs.attachments.create
 * GET    /api/v1/orgs/:orgId/attachments/:attachmentId              specs.attachments.read
 * GET    /api/v1/orgs/:orgId/attachments/:attachmentId/info         specs.attachments.info
 * GET    /api/v1/orgs/:orgId/attachments/:attachmentId/html         specs.attachments.html (EDT-3)
 * DELETE /api/v1/orgs/:orgId/attachments/:attachmentId              specs.attachments.delete
 * GET    /api/v1/orgs/:orgId/work-items/:key/attachments            specs.attachments.listForItem
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/attachments         specs.testCases.attachments (testing/routes.ts)
 * GET    /api/v1/orgs/:orgId/test-executions/:id/attachments        specs.testExecutions.attachments (testing/routes.ts)
 * and each comment of SPC-05's thread payload lists its ready attachments (`attachmentsOfComments`).
 *
 * Rights. `authorize()` first resolves the project (the `spec_attachment` resolver: an attachment of a deleted document
 * or spec is gone) with `specs.project.view`, so anyone without a role on it gets 404; the read, info and html routes
 * take `specs.document.read` instead, which a share of the attachment's document also gives (EDT-7). Then, by target:
 * - upload: a document needs `specs.document.suggest` (every role that may edit may suggest, and a suggestion may add an
 *   image to an approved document), and takes images, HTML prototypes and videos (EDT-3); a prototype or a video needs
 *   `specs.document.edit` too (it is added in Editing only, so not by a Commenter, nor to an approved document); a
 *   comment needs `specs.document.comment` on its document and must be the caller's own, not deleted; a work item needs
 *   `specs.workItem.write`; a live test case needs `tests.write` (testing/authz.ts), and answers 403 `feature_disabled`
 *   while the organisation's `specs.tests` is off; an execution of a live run (TST-3.2) needs what recording a result on
 *   it needs (`tests.write`, and its tester, nobody's, or the run's owner or `tests.manage`: testing/runs.ts), takes
 *   a work item's types and MP4 or WebM videos (never a prototype), 409 `run_completed` once its run is Completed, and
 *   the same `feature_disabled`; a proof whose kind is a file needs `specs.document.edit` in its project, takes a work
 *   item's types, and answers 403 `feature_disabled` while the organisation's `specs.controls` is off;
 * - read: `specs.document.read` on the document (document and comment targets) or on the project (a proof),
 *   `specs.project.view` (work items) or `tests.read` (test cases and executions); an attachment that is not `ready` is seen by its uploader only (404 for
 *   anyone else);
 * - delete: the uploader within 24 hours, or, after that, `specs.comment.moderate` (a comment's),
 *   `specs.workItem.write` (a work item's), `specs.document.edit` (a proof's), `tests.write` (a test case's) and the right to record on it (an
 *   execution's); 403 otherwise. An execution's evidence is locked with its Completed run (409 `run_completed`).
 *
 * Upload. The type's own size limit first (`attachmentMaxBytes`: 10 MB, 5 MB for a prototype, 100 MB for a video; 413
 * `payload_too_large` with `details.maxBytes`). In one transaction: the target's row is locked (`for no key
 * update`: a comment's file also names the page, and has to get through while a picture of the page waits for its room), the
 * per-target count is taken (20 per work item, 20 per test case, 10 per execution, 5 per comment, 1 per proof, 200 images, prototypes
 * and videos per document, not counting deleted or refused ones: 422 `limit_reached`), PLT-17's
 * `createUpload` signs the PUT (its 413, 415 and 402 pass through; OPS-16's `cloud.uploads` gates this route), and the
 * row is written `uploading`. 60 uploads per person an hour (the route's rate limit, 429). After the browser's PUT and
 * `objects.complete`, storage.verify makes the object `ready` and the class's `onReady` enqueues
 * `specs.attachments.inspect` in the same transaction; a rejected object turns the attachment `refused`
 * (`upload_rejected`).
 *
 * Inspection (`specs.attachments.inspect`, attachment-inspect.ts): reads the bytes outside any transaction, then in one
 * transaction makes the attachment `ready` (with an image's width and height, and the `specs.attachment.added`
 * activity and audit row; an execution's history gets its new count of evidence) or `refused`, and deletes a refused
 * file. Safe to run twice; an attachment deleted meanwhile
 * has its file deleted.
 *
 * Prototype (EDT-3). `…/html` answers a ready HTML attachment's text as JSON (`{ id, html, reaches }`, never as a page
 * of the app's origin), read with the same rule as the file itself; any other type is 415 `unsupported_media_type`. The
 * web app hands the text to an isolated frame on the frames origin.
 *
 * Read. 302 to PLT-17's signed URL (5 minutes) with `Cache-Control: private, no-store`; 409 `object_not_ready` while
 * uploading; 404 once refused, or once deleted (a comment's or a work item's); 410 `gone` when the file is missing. A
 * document image stays readable after it was deleted, while its file is there: the sweep keeps the file as long as a
 * version of the document or its current text uses the image's URL (restoring an old version shows it again).
 *
 * Retention (`specs.attachments.sweep`, daily, batches of 500, resumable): deleted more than 30 days ago and unused (a
 * document image: no version and not the current text) → file and row deleted; `uploading` older than 24 hours and
 * `refused` older than a day → deleted; a comment or a test case that was deleted, a work item that is gone, or an
 * execution whose run was deleted, takes its attachments with it (a reset to Untested deletes an execution's evidence
 * at once: testing/runs.ts); `spec_attachment` objects whose row is gone (a hard-deleted project's cascade) are deleted.
 *
 * Observability: `specs_attachments_uploaded_total{type}`, `specs_attachments_refused_total{reason}`,
 * `specs_attachments_inspect_duration_seconds`; logs `specs.attachment.refused` (ids, reason, type, size) and
 * `specs.attachments.swept` (counts). Logs, metrics and audit rows carry ids, type and size: never a file name or bytes.
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'
import {
  ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_EMBED_TYPES,
  ATTACHMENT_EVIDENCE_TYPES,
  ATTACHMENT_HTML_TYPE,
  ATTACHMENT_IMAGE_TYPES,
  ATTACHMENT_LIMITS,
  ATTACHMENT_VIDEO_TYPES,
  attachmentMaxBytes,
  attachmentUrl,
  isAttachmentEmbedType,
  isAttachmentImageType,
  isAttachmentVideoType,
  isDocumentAttachmentType,
  isEvidenceAttachmentType,
  type AttachmentRefusal,
  type AttachmentStatus,
  type AttachmentSummary,
  type AttachmentTargetType,
  type SPECS_ATTACHMENT_ROUTES,
} from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { Principal, RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { callerUserId, type ObjectRow, type SpecAttachmentHooks } from '../modules/storage/classes.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import type { Logger } from '../observability/logger.ts'
import type { Counter, Histogram, MetricsRegistry } from '../observability/metrics.ts'
import { recordSpecsEvent, type SpecsEventSource } from './activity.ts'
import { htmlNetworkReaches, inspectAttachment, VIDEO_HEAD_BYTES, type InspectVerdict } from './attachment-inspect.ts'
import { allowedSpecsActions, findLiveDocumentProject, isReadOnly, specsCheckOf, specsResolver, type SpecsAction, type SpecsCheck } from './authz.ts'
import { controlsOff, controlsOn } from './controls/switch.ts'
import { lostProgramsOff, lostProgramsOn } from './lost-programs/switch.ts'
import { closingOff, closingOn } from './parity/closing/switch.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, WRITES } from './http.ts'
import { findItem, itemResource, requireItem } from './work-items/records.ts'
import { mayOnTests } from '../testing/authz.ts'
import { evidenceLocked, evidenceTarget, recordEvidenceChange } from '../testing/runs.ts'

export const INSPECT_JOB = 'specs.attachments.inspect'
export const SWEEP_JOB = 'specs.attachments.sweep'
export const SWEEP_EVERY_SECONDS = 86_400
/** Rows per query of the sweep. */
export const SWEEP_BATCH = 500
/** A deleted attachment's file is kept this long (and longer while a version uses a document image). */
export const DELETED_RETENTION_DAYS = 30
/** An attachment still `uploading` after this long is abandoned. */
export const UPLOADING_RETENTION_HOURS = 24
/** A refused attachment's row is kept this long (its file went when it was refused). */
export const REFUSED_RETENTION_DAYS = 1
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/** 60 uploads per person an hour (step 4), besides the specs write limit. */
export const UPLOADS_PER_PERSON: RateLimitRule = { key: 'user', limit: ATTACHMENT_LIMITS.uploadsPerHour, windowSeconds: 3600 }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** A Postgres uuid[] literal (Bun binds a JS array as comma text). */
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('spec_attachments: not an id')
  return `{${ids.join(',')}}`
}

// ── records ─────────────────────────────────────────────────────────────────

export interface AttachmentRow {
  id: string
  orgId: string
  projectId: string
  targetType: AttachmentTargetType
  targetId: string
  documentId: string | null
  name: string
  contentType: string
  sizeBytes: number
  sha256: string
  objectId: string | null
  status: AttachmentStatus
  refuseReason: AttachmentRefusal | null
  refuseRule: string | null
  width: number | null
  height: number | null
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  readyAt: Date | null
  deletedAt: Date | null
  /** UX-1: the wireframe a prototype the chat agent wrote is a version of (its first version's id), and its number. */
  wireframeId: string | null
  wireframeVersion: number | null
}

const COLUMNS = (tx: Tx) => tx.fragment`
  a.id, a.org_id as "orgId", a.project_id as "projectId", a.target_type as "targetType", a.target_id as "targetId",
  a.document_id as "documentId", a.name, a.content_type as "contentType", a.size_bytes::int as "sizeBytes", a.sha256,
  a.object_id as "objectId", a.status, a.refuse_reason as "refuseReason", a.refuse_rule as "refuseRule", a.width, a.height,
  a.created_by as "createdBy", u.display_name as "createdByName", a.created_at as "createdAt", a.ready_at as "readyAt",
  a.deleted_at as "deletedAt", a.wireframe_id as "wireframeId", a.wireframe_version as "wireframeVersion"`

async function readAttachment(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<AttachmentRow | null> {
  if (!UUID.test(id)) return null
  const rows = opts.forUpdate
    ? await tx.named('specs.attachments.lock')<AttachmentRow>`
        select ${COLUMNS(tx)} from spec_attachments a left join users u on u.id = a.created_by
        where a.id = ${id} and a.org_id = ${tx.orgId} for update of a`
    : await tx.named('specs.attachments.read')<AttachmentRow>`
        select ${COLUMNS(tx)} from spec_attachments a left join users u on u.id = a.created_by
        where a.id = ${id} and a.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

async function attachmentOfObject(tx: Tx, orgId: string, objectId: string): Promise<AttachmentRow | null> {
  const rows = await tx.named('specs.attachments.of_object')<AttachmentRow>`
    select ${COLUMNS(tx)} from spec_attachments a left join users u on u.id = a.created_by
    where a.object_id = ${objectId} and a.org_id = ${orgId}`
  return rows[0] ?? null
}

export function attachmentJson(a: AttachmentRow): AttachmentSummary {
  return {
    id: a.id,
    projectId: a.projectId,
    targetType: a.targetType,
    targetId: a.targetId,
    documentId: a.documentId,
    name: a.name,
    contentType: a.contentType,
    sizeBytes: a.sizeBytes,
    status: a.status,
    width: a.width,
    height: a.height,
    url: attachmentUrl(a.orgId, a.id),
    createdBy: a.createdBy,
    createdByName: a.createdByName,
    createdAt: a.createdAt.toISOString(),
  }
}

/** The ready, not deleted attachments of these targets, oldest first, by target id. */
export async function readyAttachmentsOf(tx: OrgTx, targetType: AttachmentTargetType, targetIds: readonly string[]): Promise<Map<string, AttachmentSummary[]>> {
  const out = new Map<string, AttachmentSummary[]>()
  if (targetIds.length === 0) return out
  const rows = await tx.named('specs.attachments.of_targets')<AttachmentRow>`
    select ${COLUMNS(tx)} from spec_attachments a left join users u on u.id = a.created_by
    where a.org_id = ${tx.orgId} and a.target_type = ${targetType} and a.target_id = any(${uuidArray(targetIds)}::uuid[])
      and a.status = 'ready' and a.deleted_at is null
    order by a.target_id, a.created_at, a.id`
  for (const r of rows) out.set(r.targetId, [...(out.get(r.targetId) ?? []), attachmentJson(r)])
  return out
}

/** SPC-05's thread payload: each comment's ready attachments (none for a deleted comment). */
export function attachmentsOfComments(tx: OrgTx, commentIds: readonly string[]): Promise<Map<string, AttachmentSummary[]>> {
  return readyAttachmentsOf(tx, 'comment', commentIds)
}

// ── the resolver and the rights ─────────────────────────────────────────────

/**
 * `spec_attachment`: its project, null when it is not there or its document (or the document's spec) is deleted. A
 * share of its document counts for a document's or a comment's attachment (EDT-7: the images of a shared document).
 * A file that a text of a frozen release shows (SCP-4) stays readable for the project's people when its document is
 * deleted, and after the purge, when it belongs to a kept document (releases/hold.ts).
 */
export function registerAttachmentResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_attachment')) return
  registry.register(
    specsResolver('spec_attachment', async (tx, id) => {
      const rows = await tx.named('specs.authz.attachment')<{ projectId: string; documentId: string | null; gone: boolean }>`
        select a.project_id as "projectId", a.document_id as "documentId", (d.id is not null and (d.deleted_at is not null or s.deleted_at is not null)) as gone
        from spec_attachments a
        left join spec_documents d on d.id = a.document_id and d.org_id = a.org_id
        left join specs s on s.id = d.spec_id and s.org_id = d.org_id
        where a.id = ${id} and a.org_id = ${tx.orgId}`
      const row = rows[0]
      if (!row) return null
      if (row.gone) return (await shownInRelease(tx, id)) ? { projectId: row.projectId } : null
      return row.documentId ? { projectId: row.projectId, sharedDocumentId: row.documentId } : { projectId: row.projectId }
    }),
  )
}

export const attachmentResource = (i: { params: { orgId: string; attachmentId: string } }): ResourceRef => ({ type: 'spec_attachment', id: i.params.attachmentId, orgId: i.params.orgId })

/** Whether a frozen release holds a text that shows this file of a document, by the file's address in it (`attachmentUrl`). */
async function shownInRelease(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('specs.authz.attachment_held')<{ one: number }>`
    select 1 as one from spec_attachments a
    join spec_document_versions v on v.org_id = a.org_id and v.document_id = a.document_id
    join spec_release_documents h on h.org_id = v.org_id and h.version_id = v.id
    where a.org_id = ${tx.orgId} and a.id = ${id} and a.target_type = 'document' and strpos(v.markdown, ${attachmentUrl(tx.orgId, id)}) > 0
    limit 1`
  return rows.length > 0
}

/** Whether the file's document is deleted, and a frozen release still shows the file. */
async function onlyInRelease(tx: OrgTx, a: Pick<AttachmentRow, 'id' | 'targetType' | 'documentId'>): Promise<boolean> {
  if (a.targetType !== 'document' || !a.documentId) return false
  const rows = await tx.named('specs.attachments.document_gone')<{ one: number }>`
    select 1 as one from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${a.documentId} and (d.deleted_at is not null or s.deleted_at is not null)`
  return rows.length > 0 && (await shownInRelease(tx, a.id))
}

/** Whether the attachment's target is still there: a comment not deleted, a work item not gone (a document: the resolver checked). */
async function targetAlive(tx: OrgTx, a: Pick<AttachmentRow, 'targetType' | 'targetId'>): Promise<boolean> {
  if (a.targetType === 'comment') {
    const rows = await tx.named('specs.attachments.comment_alive')<{ id: string }>`
      select id from spec_comments where id = ${a.targetId} and org_id = ${tx.orgId} and deleted_at is null`
    return rows.length > 0
  }
  if (a.targetType === 'work_item') return (await findItem(tx, a.targetId)) !== null
  if (a.targetType === 'test_case') return (await liveTestCase(tx, a.targetId)) !== null
  if (a.targetType === 'test_execution') return (await liveExecution(tx, a.targetId)) !== null
  if (a.targetType === 'test_bug') return (await liveTestBug(tx, a.targetId)) !== null
  if (a.targetType === 'control_proof') return (await fileProof(tx, a.targetId)) !== null
  if (a.targetType === 'closing_point') return (await closingPoint(tx, a.targetId)) !== null
  if (a.targetType === 'program_screen') return (await programScreen(tx, a.targetId)) !== null
  return true
}

/** SCP-7: a proof whose kind is a file, with its project (locked for an upload's count). Its list is read with it: one that is for named people (SCP-2) hides it from everybody else. */
async function fileProof(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<{ projectId: string } | null> {
  if (!UUID.test(id)) return null
  const lock = opts.forUpdate ? tx.fragment`for no key update of p` : tx.fragment``
  const rows = await tx.named('specs.attachments.control_proof')<{ projectId: string }>`
    select p.project_id as "projectId" from control_proofs p join demands d on d.org_id = p.org_id and d.id = p.demand_id join demand_lists l on l.org_id = d.org_id and l.id = d.list_id
    where p.id = ${id} and p.org_id = ${tx.orgId} and p.kind = 'file' ${lock}`
  return rows[0] ?? null
}

/** RPL-9: a point of closing an old system whose proof is a file, with its project (locked for an upload's count), and whether somebody confirmed it. */
async function closingPoint(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<{ projectId: string; confirmed: boolean } | null> {
  if (!UUID.test(id)) return null
  const lock = opts.forUpdate ? tx.fragment`for no key update` : tx.fragment``
  const rows = await tx.named('specs.attachments.closing_point')<{ projectId: string; confirmed: boolean }>`
    select project_id as "projectId", second_at is not null as confirmed from parity_closing_points where id = ${id} and org_id = ${tx.orgId} and proof_kind = 'file' ${lock}`
  return rows[0] ?? null
}

/** DBR-10: a screen of a program whose source is lost, with its project (locked for an upload's count). */
async function programScreen(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<{ projectId: string } | null> {
  if (!UUID.test(id)) return null
  const lock = opts.forUpdate ? tx.fragment`for no key update` : tx.fragment``
  const rows = await tx.named('specs.attachments.program_screen')<{ projectId: string }>`select project_id as "projectId" from lost_program_screens where id = ${id} and org_id = ${tx.orgId} ${lock}`
  return rows[0] ?? null
}

/** TST-5: a bug that is not deleted, with its project (locked for an upload's count). */
async function liveTestBug(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<{ projectId: string } | null> {
  if (!UUID.test(id)) return null
  const lock = opts.forUpdate ? tx.fragment`for no key update` : tx.fragment``
  const rows = await tx.named('specs.attachments.test_bug')<{ projectId: string }>`
    select project_id as "projectId" from test_bugs where id = ${id} and org_id = ${tx.orgId} and deleted_at is null ${lock}`
  return rows[0] ?? null
}

/** TST-3.2: an execution of a run that is not deleted, with its project and its run's status. */
async function liveExecution(tx: OrgTx, id: string): Promise<{ projectId: string; runStatus: string } | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('specs.attachments.test_execution')<{ projectId: string; runStatus: string }>`
    select e.project_id as "projectId", r.status as "runStatus" from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id
    where e.id = ${id} and e.org_id = ${tx.orgId} and r.deleted_at is null`
  return rows[0] ?? null
}

/** A test case that is not deleted, with its project (locked for an upload's count). */
async function liveTestCase(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<{ projectId: string } | null> {
  if (!UUID.test(id)) return null
  const lock = opts.forUpdate ? tx.fragment`for no key update` : tx.fragment``
  const rows = await tx.named('specs.attachments.test_case')<{ projectId: string }>`
    select project_id as "projectId" from test_cases where id = ${id} and org_id = ${tx.orgId} and deleted_at is null ${lock}`
  return rows[0] ?? null
}

/** The ready attachments of a live test case, oldest first (`specs.testCases.attachments`; the route checked `tests.read`). */
export async function attachmentsOfTestCase(tx: OrgTx, caseId: string): Promise<AttachmentSummary[]> {
  return (await readyAttachmentsOf(tx, 'test_case', [caseId])).get(caseId) ?? []
}

/** TST-3.2: the ready evidence of an execution, oldest first (`specs.testExecutions.attachments`; the route checked `tests.read`). */
export async function attachmentsOfTestExecution(tx: OrgTx, executionId: string): Promise<AttachmentSummary[]> {
  return (await readyAttachmentsOf(tx, 'test_execution', [executionId])).get(executionId) ?? []
}

/** TST-5: the ready files of a live bug, oldest first (`specs.testBugs.attachments`; the route checked `tests.read`). */
export async function attachmentsOfTestBug(tx: OrgTx, bugId: string): Promise<AttachmentSummary[]> {
  return (await readyAttachmentsOf(tx, 'test_bug', [bugId])).get(bugId) ?? []
}

/** Throws 404 (or 403) unless `userId` may read the attachment's target now. */
async function checkRead(tx: OrgTx, userId: string, a: AttachmentRow, check: SpecsCheck): Promise<void> {
  const actor = { userId, source: 'person' as const }
  if (a.targetType === 'work_item') await check(tx, actor, 'project.view', { projectId: a.projectId })
  else if (a.targetType === 'test_case' || a.targetType === 'test_execution' || a.targetType === 'test_bug') {
    // a project role only: a document shared with someone (EDT-7) gives nothing on the project's test cases
    if (!(await mayOnTests(tx, userId, a.projectId, 'tests.read'))) throw new ApiError('not_found')
  } else if (a.targetType === 'control_proof' || a.targetType === 'closing_point' || a.targetType === 'program_screen') await check(tx, actor, 'document.read', { projectId: a.projectId })
  else await check(tx, actor, 'document.read', { projectId: a.projectId, documentId: a.documentId as string, shared: true })
}

/**
 * The attachment as `userId` may see it, or 404: not ready (uploading or refused) is the uploader's only; a deleted one
 * is nobody's, except a document image while `readDeletedImage` (the read route: an old version may show it).
 */
async function visibleAttachment(tx: OrgTx, userId: string, id: string, check: SpecsCheck, opts: { forUpdate?: boolean; readDeletedImage?: boolean } = {}): Promise<AttachmentRow> {
  const a = await readAttachment(tx, id, opts)
  if (!a) throw new ApiError('not_found')
  if (a.status !== 'ready' && a.createdBy !== userId) throw new ApiError('not_found')
  if (a.deletedAt && !(opts.readDeletedImage && a.targetType === 'document')) throw new ApiError('not_found')
  if (!(await targetAlive(tx, a))) throw new ApiError('not_found')
  // SCP-4: a file of a deleted document that a frozen release shows is the project's, as the release is
  if (opts.readDeletedImage && (await onlyInRelease(tx, a))) await check(tx, { userId, source: 'person' }, 'document.read', { projectId: a.projectId })
  else await checkRead(tx, userId, a, check)
  return a
}

/** SGN-3: a file of a document as `userId` may see it now, for a file made from the document; null when it is not ready or not theirs to see. */
export async function readableAttachment(tx: OrgTx, userId: string, id: string, check: SpecsCheck): Promise<AttachmentRow | null> {
  try {
    const a = await visibleAttachment(tx, userId, id, check, { readDeletedImage: true })
    return a.status === 'ready' ? a : null
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'not_found' || err.code === 'forbidden')) return null
    throw err
  }
}

/**
 * SRC-17: a file of a document of the project, for a page that is published of it: no person reads it here, and whoever may
 * publish the document publishes what it shows. Null when it is not ready, or of something else than a document.
 */
export async function documentAttachment(tx: OrgTx, projectId: string, id: string): Promise<AttachmentRow | null> {
  const a = await readAttachment(tx, id)
  return a && a.status === 'ready' && a.targetType === 'document' && a.projectId === projectId ? a : null
}

/** PLT-17's `canRead` for a `spec_attachment` object (`objects.get`, `objects.downloadUrl`): the read rule of its attachment. */
async function canReadObject(ctx: RequestContext, object: ObjectRow, check: SpecsCheck): Promise<boolean> {
  const userId = callerUserId(ctx)
  if (!userId || !object.orgId) return false
  const tx = orgScope(ctx).tx
  const a = await attachmentOfObject(tx, object.orgId, object.id)
  if (!a) return false
  try {
    await visibleAttachment(tx, userId, a.id, check)
    return true
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'not_found' || err.code === 'forbidden')) return false
    throw err
  }
}

/** Enqueues only inside the transaction that made the object ready. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('specs.attachments.inspect is enqueued in the transaction of storage.verify only')
    },
  }),
)

/**
 * The class hooks (modules/storage/classes.ts), registered at startup: `check` decides reads (`specsCheckOf(deps)`). On
 * `ready` the inspection is enqueued in verify's transaction; on `rejected` the attachment is refused (`upload_rejected`).
 */
export function specAttachmentHooks(check: SpecsCheck): SpecAttachmentHooks {
  return {
    canRead: (ctx, object) => canReadObject(ctx, object, check),
    async onReady(tx, object) {
      if (!object.orgId) return
      const a = await attachmentOfObject(tx, object.orgId, object.id)
      if (!a || a.status !== 'uploading') return
      await IN_TX.enqueue(
        { kind: INSPECT_JOB, orgId: object.orgId, payload: { orgId: object.orgId, attachmentId: a.id }, dedupeKey: `specs-attachment-inspect:${a.id}` },
        tx as Tx & { orgId?: string },
      )
    },
    async onRejected(tx, object) {
      if (!object.orgId) return
      await tx.named('specs.attachments.upload_rejected')`
        update spec_attachments set status = 'refused', refuse_reason = 'upload_rejected'
        where object_id = ${object.id} and org_id = ${object.orgId} and status = 'uploading'`
    },
  }
}

// ── metrics ─────────────────────────────────────────────────────────────────

export interface AttachmentMetrics {
  uploaded: Pick<Counter, 'inc'>
  refused: Pick<Counter, 'inc'>
  inspectSeconds: Pick<Histogram, 'observe'>
}

const INSPECT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const
const metricsByRegistry = new WeakMap<MetricsRegistry, AttachmentMetrics>()

export function createAttachmentMetrics(registry: MetricsRegistry): AttachmentMetrics {
  let m = metricsByRegistry.get(registry)
  if (!m) {
    m = {
      uploaded: registry.counter('specs_attachments_uploaded_total', 'Attachments of spec documents, comments and work items that passed their checks, by content type.', ['type']),
      refused: registry.counter('specs_attachments_refused_total', 'Attachments refused, by reason (type_not_allowed, secret_in_attachment, image_too_large, limit_reached, upload_rejected).', ['reason']),
      inspectSeconds: registry.histogram('specs_attachments_inspect_duration_seconds', 'Time specs.attachments.inspect took for one attachment (reading its bytes and checking them).', [], INSPECT_BUCKETS),
    }
    metricsByRegistry.set(registry, m)
  }
  return m
}

// ── activity ────────────────────────────────────────────────────────────────

async function specIdOf(tx: OrgTx, a: AttachmentRow): Promise<string | null> {
  if (a.targetType === 'test_case' || a.targetType === 'test_execution' || a.targetType === 'test_bug' || a.targetType === 'control_proof' || a.targetType === 'closing_point' || a.targetType === 'program_screen') return null
  const rows = a.documentId
    ? await tx.named('specs.attachments.spec_of_document')<{ specId: string | null }>`select spec_id as "specId" from spec_documents where id = ${a.documentId} and org_id = ${tx.orgId}`
    : await tx.named('specs.attachments.spec_of_item')<{ specId: string | null }>`select spec_id as "specId" from work_items where id = ${a.targetId} and org_id = ${tx.orgId}`
  return rows[0]?.specId ?? null
}

async function recordAttachment(
  tx: OrgTx,
  audit: AuditSink,
  verb: 'specs.attachment.added' | 'specs.attachment.deleted',
  a: AttachmentRow,
  actor: { userId: string | null; source: SpecsEventSource },
  meta?: { requestId?: string | null; ip?: string | null; userAgent?: string | null },
): Promise<void> {
  const specId = await specIdOf(tx, a)
  await recordSpecsEvent(tx, { audit }, {
    projectId: a.projectId,
    verb,
    objectType: 'spec_attachment',
    objectId: a.id,
    ...(specId ? { specId } : {}),
    ...(a.documentId ? { documentId: a.documentId } : {}),
    // a file of a comment is attached after the comment was posted: pages with the thread open read it again
    ...(a.targetType === 'comment' ? { eventType: 'comment.changed' } : {}),
    source: actor.source,
    actorUserId: actor.userId,
    data: { project_id: a.projectId, attachment_id: a.id, target_type: a.targetType, target_id: a.targetId, content_type: a.contentType, size_bytes: a.sizeBytes },
    ...(meta ? { meta } : {}),
  })
}

/**
 * An image of a document that an import brought from the repository (SPC-17 step 8, repo-sync/import.ts): its bytes
 * were checked as an upload's are and stored by the server, so it is `ready` at once (activity and audit
 * `specs.attachment.added`).
 */
export async function addImportedImage(
  tx: OrgTx,
  audit: AuditSink,
  a: { id: string; projectId: string; documentId: string; name: string; contentType: string; sizeBytes: number; sha256: string; objectId: string; width: number; height: number },
  actor: { userId: string | null; source: SpecsEventSource },
): Promise<void> {
  await tx.named('specs.attachments.insert_imported')`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, object_id, status, width, height, created_by, created_at, ready_at)
    values (${a.id}, ${tx.orgId}, ${a.projectId}, 'document', ${a.documentId}, ${a.documentId}, ${a.name}, ${a.contentType}, ${a.sizeBytes}, ${a.sha256},
            ${a.objectId}, 'ready', ${a.width}, ${a.height}, ${actor.userId}, now(), now())`
  await recordAttachment(tx, audit, 'specs.attachment.added', (await readAttachment(tx, a.id))!, actor)
}

/**
 * TST-4.2: a file a test agent turn made on the runner (its recording or final screenshot), stored by the server as the
 * execution's evidence (testing/agent-run.ts): its type and size were checked and its bytes put with PLT-17's
 * `putFromServer`, so it is `ready` at once (activity and audit `specs.attachment.added`; the caller writes the
 * execution's history with `recordEvidenceChange`). The caller holds the execution's lock.
 */
export async function addServerEvidence(
  tx: OrgTx,
  audit: AuditSink,
  a: ServerFile & { executionId: string },
  actor: { userId: string | null; source: SpecsEventSource },
): Promise<void> {
  await insertServerFile(tx, audit, { type: 'test_execution', id: a.executionId }, a, actor)
}

/** DBR-10: a picture that a session with the agent took of a screen, stored by the server as {@link addServerEvidence} does. */
export const addServerPicture = (tx: OrgTx, audit: AuditSink, a: ServerFile & { screenId: string }, actor: { userId: string | null; source: SpecsEventSource }): Promise<void> =>
  insertServerFile(tx, audit, { type: 'program_screen', id: a.screenId }, a, actor)

interface ServerFile {
  id: string
  projectId: string
  name: string
  contentType: string
  sizeBytes: number
  sha256: string
  objectId: string
}

async function insertServerFile(
  tx: OrgTx,
  audit: AuditSink,
  target: { type: 'test_execution' | 'program_screen'; id: string },
  a: ServerFile,
  actor: { userId: string | null; source: SpecsEventSource },
): Promise<void> {
  await tx.named('specs.attachments.insert_server_evidence')`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, object_id, status, created_by, created_at, ready_at)
    values (${a.id}, ${tx.orgId}, ${a.projectId}, ${target.type}, ${target.id}, null, ${a.name}, ${a.contentType}, ${a.sizeBytes}, ${a.sha256},
            ${a.objectId}, 'ready', ${actor.userId}, now(), now())`
  await recordAttachment(tx, audit, 'specs.attachment.added', (await readAttachment(tx, a.id))!, actor)
}

/**
 * UX-1: a version of a wireframe the chat agent wrote (`propose_wireframe`, mcp/tools/propose-wireframe.ts): an HTML
 * prototype of the document, checked as an upload is (UTF-8, the secret scan) and put with PLT-17's `putFromServer` by
 * the caller, so it is `ready` at once (activity and audit `specs.attachment.added`, by the person whose chat it is,
 * source `agent`). The caller holds the document's lock and checked the document's file count and the version number.
 */
export async function addServerWireframe(
  tx: OrgTx,
  audit: AuditSink,
  a: { id: string; projectId: string; documentId: string; name: string; sizeBytes: number; sha256: string; objectId: string; wireframeId: string; wireframeVersion: number },
  actor: { userId: string | null; source: SpecsEventSource },
): Promise<AttachmentRow> {
  await tx.named('specs.attachments.insert_wireframe')`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, object_id, status,
                                  created_by, created_at, ready_at, wireframe_id, wireframe_version)
    values (${a.id}, ${tx.orgId}, ${a.projectId}, 'document', ${a.documentId}, ${a.documentId}, ${a.name}, ${ATTACHMENT_HTML_TYPE}, ${a.sizeBytes}, ${a.sha256},
            ${a.objectId}, 'ready', ${actor.userId}, now(), now(), ${a.wireframeId}, ${a.wireframeVersion})`
  const row = (await readAttachment(tx, a.id))!
  await recordAttachment(tx, audit, 'specs.attachment.added', row, actor)
  return row
}

/** UX-1: a wireframe's versions in the document (not deleted, not refused), oldest first. */
export async function wireframeVersionsOf(tx: OrgTx, documentId: string, wireframeId: string): Promise<Array<{ id: string; version: number }>> {
  return tx.named('specs.attachments.wireframe_versions')<{ id: string; version: number }>`
    select id, wireframe_version as version from spec_attachments
    where org_id = ${tx.orgId} and document_id = ${documentId} and wireframe_id = ${wireframeId} and deleted_at is null and status = 'ready'
    order by wireframe_version`
}

/** UX-1: the attachment of a document a wireframe reference names (any version's id), or null. */
export async function wireframeOfAttachment(tx: OrgTx, documentId: string, attachmentId: string): Promise<{ wireframeId: string; latest: number } | null> {
  if (!UUID.test(attachmentId)) return null
  const rows = await tx.named('specs.attachments.wireframe_of')<{ wireframeId: string; latest: number }>`
    select a.wireframe_id as "wireframeId",
           (select max(b.wireframe_version) from spec_attachments b where b.org_id = a.org_id and b.wireframe_id = a.wireframe_id)::int as latest
    from spec_attachments a
    where a.org_id = ${tx.orgId} and a.id = ${attachmentId} and a.document_id = ${documentId} and a.wireframe_id is not null`
  return rows[0] ?? null
}

/** UX-1: how many files of the document count toward `ATTACHMENT_LIMITS.imagesPerDocument` (not deleted, not refused). */
export function documentFileCount(tx: OrgTx, documentId: string): Promise<number> {
  return countOn(tx, 'document', documentId)
}

/** TST-4.2: the execution's evidence files that count toward `ATTACHMENT_LIMITS.perTestExecution` (not deleted, not refused). */
export async function evidenceCountOf(tx: OrgTx, executionId: string): Promise<number> {
  const [row] = await tx.named('specs.attachments.evidence_count')<{ n: number }>`
    select count(*)::int as n from spec_attachments
    where org_id = ${tx.orgId} and target_type = 'test_execution' and target_id = ${executionId} and deleted_at is null and status <> 'refused'`
  return row?.n ?? 0
}

// ── the upload ──────────────────────────────────────────────────────────────

interface LockedTarget {
  documentId: string | null
}

const LIMITS: Record<AttachmentTargetType, { max: number; limit: string }> = {
  work_item: { max: ATTACHMENT_LIMITS.perWorkItem, limit: 'attachments_per_work_item' },
  test_case: { max: ATTACHMENT_LIMITS.perTestCase, limit: 'attachments_per_test_case' },
  test_execution: { max: ATTACHMENT_LIMITS.perTestExecution, limit: 'attachments_per_test_execution' },
  test_bug: { max: ATTACHMENT_LIMITS.perTestBug, limit: 'attachments_per_test_bug' },
  control_proof: { max: ATTACHMENT_LIMITS.perControlProof, limit: 'attachments_per_control_proof' },
  closing_point: { max: ATTACHMENT_LIMITS.perClosingPoint, limit: 'attachments_per_closing_point' },
  program_screen: { max: ATTACHMENT_LIMITS.perProgramScreen, limit: 'attachments_per_program_screen' },
  comment: { max: ATTACHMENT_LIMITS.perComment, limit: 'attachments_per_comment' },
  document: { max: ATTACHMENT_LIMITS.imagesPerDocument, limit: 'images_per_document' },
}

/**
 * Locks the target's row (so parallel uploads count one after another) and checks the caller's right on it. 404 when
 * it is not in the project or gone; 403 without the right (or another person's comment).
 */
async function lockTarget(tx: OrgTx, principal: Principal, userId: string, projectId: string, targetType: AttachmentTargetType, targetId: string, check: SpecsCheck): Promise<LockedTarget> {
  const actor = { userId, source: 'person' as const }
  if (targetType === 'document') {
    const rows = await tx.named('specs.attachments.lock_document')<{ projectId: string }>`
      select d.project_id as "projectId" from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
      where d.id = ${targetId} and d.org_id = ${tx.orgId} and d.deleted_at is null and s.deleted_at is null for no key update of d`
    if (rows[0]?.projectId !== projectId) throw new ApiError('not_found')
    await check(tx, actor, 'document.suggest', { projectId, documentId: targetId })
    return { documentId: targetId }
  }
  if (targetType === 'comment') {
    const rows = await tx.named('specs.attachments.lock_comment')<{ projectId: string; documentId: string; authorUserId: string | null }>`
      select t.project_id as "projectId", t.document_id as "documentId", c.author_user_id as "authorUserId"
      from spec_comments c join spec_comment_threads t on t.id = c.thread_id and t.org_id = c.org_id
      where c.id = ${targetId} and c.org_id = ${tx.orgId} and c.deleted_at is null for no key update of c`
    const row = rows[0]
    if (!row || row.projectId !== projectId) throw new ApiError('not_found')
    await check(tx, actor, 'document.comment', { projectId, documentId: row.documentId })
    if (row.authorUserId !== userId) throw new ApiError('forbidden', 'Files can be attached to your own comments only.')
    return { documentId: row.documentId }
  }
  if (targetType === 'test_case') {
    const found = await liveTestCase(tx, targetId, { forUpdate: true })
    if (!found || found.projectId !== projectId) throw new ApiError('not_found')
    if (!(await mayOnTests(tx, userId, projectId, 'tests.write'))) throw new ApiError('forbidden', 'You cannot attach files to this test case.')
    return { documentId: null }
  }
  if (targetType === 'test_bug') {
    const found = await liveTestBug(tx, targetId, { forUpdate: true })
    if (!found || found.projectId !== projectId) throw new ApiError('not_found')
    if (!(await mayOnTests(tx, userId, projectId, 'tests.read'))) throw new ApiError('not_found')
    if (!(await mayOnTests(tx, userId, projectId, 'tests.write'))) throw new ApiError('forbidden', 'You cannot attach files to this bug.')
    return { documentId: null }
  }
  if (targetType === 'test_execution') {
    // the execution and its run, locked: an upload never slips past End run or a reset
    const found = await evidenceTarget(tx, principal, userId, targetId)
    if (!found || found.row.projectId !== projectId) throw new ApiError('not_found')
    if (!(await mayOnTests(tx, userId, projectId, 'tests.read'))) throw new ApiError('not_found')
    if (!found.writer) throw new ApiError('forbidden', 'You cannot add evidence to this execution.')
    if (found.row.runStatus === 'completed') throw evidenceLocked()
    if (!found.mayChange) throw new ApiError('forbidden', "Only its tester, the run's owner or a project admin may add evidence here.")
    return { documentId: null }
  }
  if (targetType === 'control_proof') {
    const found = await fileProof(tx, targetId, { forUpdate: true })
    if (!found || found.projectId !== projectId) throw new ApiError('not_found')
    await check(tx, actor, 'document.edit', { projectId })
    return { documentId: null }
  }
  if (targetType === 'closing_point') {
    const found = await closingPoint(tx, targetId, { forUpdate: true })
    if (!found || found.projectId !== projectId) throw new ApiError('not_found')
    await check(tx, actor, 'document.edit', { projectId })
    if (found.confirmed) throw new ApiError('conflict', 'Somebody confirmed the proof: give another one to change its file.', { details: { reason: 'closing_confirmed' } })
    return { documentId: null }
  }
  if (targetType === 'program_screen') {
    const found = await programScreen(tx, targetId, { forUpdate: true })
    if (!found || found.projectId !== projectId) throw new ApiError('not_found')
    await check(tx, actor, 'document.edit', { projectId })
    return { documentId: null }
  }
  const item = await findItem(tx, targetId)
  if (!item || item.projectId !== projectId) throw new ApiError('not_found')
  await tx.named('specs.attachments.lock_item')`select id from work_items where id = ${item.id} and org_id = ${tx.orgId} for no key update`
  await check(tx, actor, 'workItem.write', { projectId })
  return { documentId: null }
}

async function countOn(tx: OrgTx, targetType: AttachmentTargetType, targetId: string): Promise<number> {
  const rows = await tx.named('specs.attachments.count')<{ n: number }>`
    select count(*)::int as n from spec_attachments
    where org_id = ${tx.orgId} and target_type = ${targetType} and target_id = ${targetId} and deleted_at is null and status <> 'refused'`
  return rows[0]?.n ?? 0
}

// ── the inspection ──────────────────────────────────────────────────────────

export interface AttachmentJobsEnv {
  db: Db
  objects: Pick<ObjectsService, 'read' | 'delete'>
  auditSink: AuditSink
  metrics: AttachmentMetrics
}

/** The whole stream, or an error past `max` bytes (the object was verified at its declared size, at most the class limit). */
async function readAll(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.byteLength
    if (size > max) throw new Error('specs.attachments.inspect: the object is larger than an attachment may be')
    chunks.push(chunk)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

/** At most the first `max` bytes of the stream (a video's header); the rest is not read. */
async function readHead(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < max) {
      const { done, value } = await reader.read()
      if (done) break
      const part = value.byteLength > max - size ? value.subarray(0, max - size) : value
      chunks.push(part)
      size += part.byteLength
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

/** The bytes the inspection checks: a video's first `VIDEO_HEAD_BYTES` (a ranged read), the whole file of any other type. */
async function bytesToInspect(objects: AttachmentJobsEnv['objects'], orgId: string, a: Pick<AttachmentRow, 'objectId' | 'contentType' | 'sizeBytes'>): Promise<Uint8Array> {
  if (isAttachmentVideoType(a.contentType)) {
    const length = Math.max(1, Math.min(VIDEO_HEAD_BYTES, a.sizeBytes))
    return readHead(await objects.read(orgId, a.objectId!, { range: { offset: 0, length } }), VIDEO_HEAD_BYTES)
  }
  return readAll(await objects.read(orgId, a.objectId!), attachmentMaxBytes(a.contentType))
}

export type InspectOutcome = 'ready' | 'refused' | 'skipped'

/** `specs.attachments.inspect` for one attachment (file comment). */
export async function inspectAttachmentJob(env: AttachmentJobsEnv, log: Pick<Logger, 'info'>, orgId: string, attachmentId: string): Promise<InspectOutcome> {
  const started = performance.now()
  const a = await env.db.withOrg(orgId, (tx) => readAttachment(tx, attachmentId), { name: 'specs.attachments.inspect.read' })
  if (!a || a.status !== 'uploading') return 'skipped'
  let verdict: InspectVerdict | { ok: false; reason: 'upload_rejected' }
  if (a.deletedAt || !a.objectId) {
    verdict = { ok: false, reason: 'upload_rejected' }
  } else {
    try {
      verdict = inspectAttachment(await bytesToInspect(env.objects, orgId, a), a.contentType)
    } catch (err) {
      // the object went (deleted with its attachment, or swept): nothing to inspect
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err
      verdict = { ok: false, reason: 'upload_rejected' }
    }
  }
  const outcome = await env.db.withOrg(
    orgId,
    async (tx): Promise<InspectOutcome> => {
      // an execution's evidence: its execution first, as a reset to Untested locks it before it deletes the evidence
      if (a.targetType === 'test_execution') await tx.named('specs.attachments.inspect.execution')`select id from test_executions where org_id = ${orgId} and id = ${a.targetId} for key share`
      const cur = await readAttachment(tx, attachmentId, { forUpdate: true })
      if (!cur || cur.status !== 'uploading') return 'skipped'
      if (cur.deletedAt) {
        if (cur.objectId) await env.objects.delete(tx, orgId, cur.objectId)
        return 'skipped'
      }
      if (verdict.ok) {
        await tx.named('specs.attachments.ready')`
          update spec_attachments set status = 'ready', width = ${verdict.width}, height = ${verdict.height}, ready_at = now()
          where id = ${attachmentId} and org_id = ${orgId}`
        await recordAttachment(tx, env.auditSink, 'specs.attachment.added', cur, cur.createdBy ? { userId: cur.createdBy, source: 'person' } : { userId: null, source: 'system' })
        if (cur.targetType === 'test_execution') {
          await recordEvidenceChange(tx, cur.targetId, cur.createdBy ? { userId: cur.createdBy, source: 'person' } : { userId: null, source: 'system' }, true, new Date())
        }
        return 'ready'
      }
      const rule = 'rule' in verdict && verdict.rule ? verdict.rule.slice(0, 100) : null
      await tx.named('specs.attachments.refuse')`
        update spec_attachments set status = 'refused', refuse_reason = ${verdict.reason}, refuse_rule = ${rule}
        where id = ${attachmentId} and org_id = ${orgId}`
      if (cur.objectId) await env.objects.delete(tx, orgId, cur.objectId)
      return 'refused'
    },
    { name: 'specs.attachments.inspect' },
  )
  env.metrics.inspectSeconds.observe({}, (performance.now() - started) / 1000)
  if (outcome === 'ready') env.metrics.uploaded.inc({ type: a.contentType })
  if (outcome === 'refused' && !verdict.ok) {
    env.metrics.refused.inc({ reason: verdict.reason })
    log.info('Attachment refused', {
      event: 'specs.attachment.refused',
      org_id: orgId,
      project_id: a.projectId,
      attachment_id: a.id,
      reason: verdict.reason,
      ...('rule' in verdict && verdict.rule ? { rule: verdict.rule } : {}),
      content_type: a.contentType,
      size_bytes: a.sizeBytes,
    })
  }
  return outcome
}

// ── the sweep ───────────────────────────────────────────────────────────────

export interface SweepCounts {
  /** `uploading` past 24 hours. */
  abandoned: number
  /** `refused` past a day. */
  refused: number
  /** Deleted past 30 days and unused. */
  deleted: number
  /** Deleted past 30 days, kept because a version or the current text of their document uses them. */
  kept: number
  /** Of a comment or a test case that was deleted, a work item that is gone, or an execution whose run was deleted. */
  orphaned: number
  /** `spec_attachment` objects without a row (a hard-deleted project's). */
  objects: number
}

type DueKind = 'abandoned' | 'refused' | 'deleted' | 'orphaned'

/** Whether the current text or a version of the document uses the attachment's URL. */
async function usedByDocument(tx: OrgTx, a: AttachmentRow): Promise<boolean> {
  if (a.targetType !== 'document' || !a.documentId) return false
  const url = attachmentUrl(a.orgId, a.id)
  const rows = await tx.named('specs.attachments.used')<{ used: boolean }>`
    select (exists (select 1 from spec_documents d where d.id = ${a.documentId} and d.org_id = ${tx.orgId} and strpos(d.markdown, ${url}) > 0)
      or exists (select 1 from spec_document_versions v where v.document_id = ${a.documentId} and v.org_id = ${tx.orgId} and strpos(v.markdown, ${url}) > 0)) as used`
  return rows[0]?.used === true
}

/** One run of `specs.attachments.sweep` at `nowMs` (file comment). Each organisation's batch commits on its own. */
export async function sweepAttachments(env: { db: Db; objects: Pick<ObjectsService, 'delete'> }, nowMs: number, opts: { batch?: number } = {}): Promise<SweepCounts> {
  const batch = opts.batch ?? SWEEP_BATCH
  const uploadingCutoff = new Date(nowMs - UPLOADING_RETENTION_HOURS * HOUR_MS)
  const refusedCutoff = new Date(nowMs - REFUSED_RETENTION_DAYS * DAY_MS)
  const deletedCutoff = new Date(nowMs - DELETED_RETENTION_DAYS * DAY_MS)
  const out: SweepCounts = { abandoned: 0, refused: 0, deleted: 0, kept: 0, orphaned: 0, objects: 0 }
  // deleted rows a version keeps are passed over by their (deleted_at, id), so a full batch of them never stops the run
  let after: { at: Date; id: string } = { at: new Date(0), id: '00000000-0000-0000-0000-000000000000' }
  for (;;) {
    const due = await env.db.system(
      'retention.sweep',
      (tx) => tx.named('specs.attachments.sweep.due')<{ orgId: string; id: string; kind: DueKind; deletedAt: Date | null }>`
        (select org_id as "orgId", id, 'abandoned' as kind, null::timestamptz as "deletedAt" from spec_attachments
         where status = 'uploading' and created_at <= ${uploadingCutoff} order by created_at limit ${batch})
        union all
        (select org_id, id, 'refused', null from spec_attachments
         where status = 'refused' and created_at <= ${refusedCutoff} order by created_at limit ${batch})
        union all
        (select org_id, id, 'deleted', deleted_at from spec_attachments
         where status = 'ready' and deleted_at <= ${deletedCutoff} and (deleted_at, id) > (${after.at}, ${after.id}::uuid)
         order by deleted_at, id limit ${batch})
        union all
        (select a.org_id, a.id, 'orphaned', null from spec_attachments a
         where a.target_type = 'comment' and a.status <> 'refused'
           and not exists (select 1 from spec_comments c where c.id = a.target_id and c.org_id = a.org_id and c.deleted_at is null)
         limit ${batch})
        union all
        (select a.org_id, a.id, 'orphaned', null from spec_attachments a
         where a.target_type = 'work_item' and a.status <> 'refused'
           and not exists (select 1 from work_items w where w.id = a.target_id and w.org_id = a.org_id)
         limit ${batch})
        union all
        (select a.org_id, a.id, 'orphaned', null from spec_attachments a
         where a.target_type = 'test_case' and a.status <> 'refused'
           and not exists (select 1 from test_cases c where c.id = a.target_id and c.org_id = a.org_id and c.deleted_at is null)
         limit ${batch})
        union all
        (select a.org_id, a.id, 'orphaned', null from spec_attachments a
         where a.target_type = 'test_execution' and a.status <> 'refused'
           and not exists (select 1 from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id
                           where e.id = a.target_id and e.org_id = a.org_id and r.deleted_at is null)
         limit ${batch})
        union all
        (select a.org_id, a.id, 'orphaned', null from spec_attachments a
         where a.target_type = 'test_bug' and a.status <> 'refused'
           and not exists (select 1 from test_bugs b where b.id = a.target_id and b.org_id = a.org_id and b.deleted_at is null)
         limit ${batch})
        union all
        (select a.org_id, a.id, 'orphaned', null from spec_attachments a
         where a.target_type = 'control_proof' and a.status <> 'refused'
           and not exists (select 1 from control_proofs p where p.id = a.target_id and p.org_id = a.org_id)
         limit ${batch})
        union all
        (select a.org_id, a.id, 'orphaned', null from spec_attachments a
         where a.target_type = 'closing_point' and a.status <> 'refused'
           and not exists (select 1 from parity_closing_points p where p.id = a.target_id and p.org_id = a.org_id and p.proof_kind = 'file')
         limit ${batch})
        union all
        (select a.org_id, a.id, 'orphaned', null from spec_attachments a
         where a.target_type = 'program_screen' and a.status <> 'refused'
           and not exists (select 1 from lost_program_screens p where p.id = a.target_id and p.org_id = a.org_id)
         limit ${batch})`,
      { name: 'specs.attachments.sweep.due' },
    )
    if (due.length === 0) break
    for (const row of due) {
      if (row.kind === 'deleted' && row.deletedAt && (row.deletedAt > after.at || (row.deletedAt.getTime() === after.at.getTime() && row.id > after.id))) {
        after = { at: row.deletedAt, id: row.id }
      }
    }
    const byOrg = new Map<string, Array<{ id: string; kind: DueKind }>>()
    for (const row of due) byOrg.set(row.orgId, [...(byOrg.get(row.orgId) ?? []), { id: row.id, kind: row.kind }])
    let changed = 0
    for (const [orgId, rows] of byOrg) {
      const n = await env.db.withOrg(
        orgId,
        async (tx) => {
          const counts: SweepCounts = { abandoned: 0, refused: 0, deleted: 0, kept: 0, orphaned: 0, objects: 0 }
          for (const { id, kind } of rows) {
            const a = await readAttachment(tx, id, { forUpdate: true })
            if (!a) continue
            // the condition again, in the organisation's transaction
            const stillDue =
              kind === 'abandoned'
                ? a.status === 'uploading' && a.createdAt <= uploadingCutoff
                : kind === 'refused'
                  ? a.status === 'refused' && a.createdAt <= refusedCutoff
                  : kind === 'deleted'
                    ? a.status === 'ready' && a.deletedAt !== null && a.deletedAt <= deletedCutoff
                    : a.status !== 'refused' && !(await targetAlive(tx, a))
            if (!stillDue) continue
            if (kind === 'deleted' && (await usedByDocument(tx, a))) {
              counts.kept++
              continue
            }
            if (a.objectId) await env.objects.delete(tx, orgId, a.objectId)
            await tx.named('specs.attachments.sweep.delete')`delete from spec_attachments where id = ${id} and org_id = ${orgId}`
            counts[kind]++
          }
          return counts
        },
        { name: 'specs.attachments.sweep' },
      )
      for (const k of Object.keys(out) as Array<keyof SweepCounts>) out[k] += n[k]
      changed += n.abandoned + n.refused + n.deleted + n.orphaned
    }
    // nothing removed and no deleted rows left to pass over: the rest is not due
    if (changed === 0 && !due.some((r) => r.kind === 'deleted')) break
  }
  // objects of the class whose row went with a hard-deleted project (an hour's margin: a row and its object are made together)
  const objectsCutoff = new Date(nowMs - HOUR_MS)
  for (;;) {
    const orphans = await env.db.system(
      'retention.sweep',
      (tx) => tx.named('specs.attachments.sweep.objects')<{ orgId: string; id: string }>`
        select o.org_id as "orgId", o.id from objects o
        where o.class = 'spec_attachment' and o.state in ('ready', 'verifying') and o.created_at <= ${objectsCutoff}
          and not exists (select 1 from spec_attachments a where a.object_id = o.id)
        order by o.created_at limit ${batch}`,
      { name: 'specs.attachments.sweep.objects' },
    )
    if (orphans.length === 0) break
    let removed = 0
    const byOrg = new Map<string, string[]>()
    for (const o of orphans) byOrg.set(o.orgId, [...(byOrg.get(o.orgId) ?? []), o.id])
    for (const [orgId, ids] of byOrg) {
      removed += await env.db.withOrg(
        orgId,
        async (tx) => {
          let n = 0
          for (const id of ids) {
            const rows = await tx.named('specs.attachments.sweep.object_row')<{ id: string }>`select id from spec_attachments where object_id = ${id} and org_id = ${orgId}`
            if (rows.length > 0) continue
            await env.objects.delete(tx, orgId, id)
            n++
          }
          return n
        },
        { name: 'specs.attachments.sweep.objects' },
      )
    }
    out.objects += removed
    if (removed === 0) break
  }
  return out
}

/** The worker's kinds: the inspection of each upload, and the daily sweep. */
export function registerAttachmentJobs(registry: JobRegistry, env: () => Omit<AttachmentJobsEnv, 'db'>): void {
  if (!registry.has(INSPECT_JOB)) {
    registry.register(INSPECT_JOB, {
      samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', attachmentId: '01a2273d-97a2-7000-9e62-918f72541c94' },
      maxAttempts: 8,
      async handler(payload, ctx) {
        const orgId = String(payload.orgId)
        const attachmentId = String(payload.attachmentId)
        if (!UUID.test(orgId) || !UUID.test(attachmentId)) throw new Error('specs.attachments.inspect: the payload names no attachment')
        await inspectAttachmentJob({ ...env(), db: ctx.db }, ctx.log, orgId, attachmentId)
      },
    })
  }
  if (!registry.has(SWEEP_JOB)) {
    registry.register(SWEEP_JOB, {
      samplePayload: {},
      schedule: { everySeconds: SWEEP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const counts = await sweepAttachments({ db: ctx.db, objects: env().objects }, ctx.now().getTime())
        ctx.log.info('Attachments swept', {
          event: 'specs.attachments.swept',
          abandoned: counts.abandoned,
          refused: counts.refused,
          deleted: counts.deleted,
          kept: counts.kept,
          orphaned: counts.orphaned,
          objects: counts.objects,
        })
      },
    })
  }
}

// ── the routes ──────────────────────────────────────────────────────────────

type R = typeof SPECS_ATTACHMENT_ROUTES

const refusalError = (a: AttachmentRow): ApiError => {
  switch (a.refuseReason) {
    case 'secret_in_attachment':
      return new ApiError('secret_in_attachment', undefined, { details: { attachmentId: a.id, ...(a.refuseRule ? { rule: a.refuseRule } : {}) } })
    case 'image_too_large':
      return new ApiError('image_too_large', undefined, { details: { attachmentId: a.id, maxSide: ATTACHMENT_LIMITS.maxImageSide, maxPixels: ATTACHMENT_LIMITS.maxImagePixels } })
    case 'type_not_allowed':
      return new ApiError('type_not_allowed', undefined, { details: { attachmentId: a.id } })
    default:
      return new ApiError('conflict', 'The upload did not arrive as it was announced (another size, type or SHA-256). Upload it again.', { details: { reason: 'upload_rejected', attachmentId: a.id } })
  }
}

/** The storage service's public origin, where the read route sends browsers. */
export function storageOrigins(config: AppDeps['config']): string[] {
  const out: string[] = []
  for (const value of [config.storage.publicEndpoint, config.storage.endpoint]) {
    if (!value) continue
    try {
      out.push(new URL(value).origin)
    } catch {
      // not a URL: the config refuses it at startup
    }
  }
  return out
}

/** Prototypes whose `reaches` this process keeps (an object's bytes never change, so the scan runs once per file). */
const REACHES_KEPT = 256
const reachesByObject = new Map<string, string[]>()

/** `htmlNetworkReaches` of a prototype's text, kept for the last `REACHES_KEPT` files read. */
function reachesOf(objectId: string, html: string): string[] {
  const known = reachesByObject.get(objectId)
  if (known) {
    reachesByObject.delete(objectId)
    reachesByObject.set(objectId, known)
    return known
  }
  const reaches = htmlNetworkReaches(html)
  reachesByObject.set(objectId, reaches)
  if (reachesByObject.size > REACHES_KEPT) reachesByObject.delete(reachesByObject.keys().next().value as string)
  return reaches
}

export function attachmentHandlers(deps: AppDeps): Handlers<R> {
  const metrics = () => createAttachmentMetrics(deps.metrics.registry)
  const check = specsCheckOf(deps)
  const userOf = (ctx: RequestContext) => actorOf(ctx).userId

  return {
    'specs.attachments.create': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: [WRITES, UPLOADS_PER_PERSON],
      audit: { none: `${OWN_AUDIT}: specs.attachment.added once the file passed its checks` },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const tx = orgScope(ctx).tx
        if (body.targetType === 'document' && !isDocumentAttachmentType(body.contentType)) {
          throw new ApiError('unsupported_media_type', 'A document takes images, HTML prototypes and videos; attach other files to a comment or a work item.', { details: { accepted: [...ATTACHMENT_IMAGE_TYPES, ...ATTACHMENT_EMBED_TYPES] } })
        }
        if ((body.targetType === 'test_case' || body.targetType === 'test_execution' || body.targetType === 'test_bug') && !deps.flags.isEnabled('specs.tests', { orgId: params.orgId, userId: actor.userId })) {
          throw new ApiError('feature_disabled', 'Tests are turned off for now in this organisation.', { details: { flag: 'specs.tests' } })
        }
        if (body.targetType === 'control_proof' && !controlsOn(deps.flags, params.orgId, actor.userId)) throw controlsOff()
        if (body.targetType === 'closing_point' && !closingOn(deps.flags, params.orgId, actor.userId)) throw closingOff()
        if (body.targetType === 'program_screen') {
          if (!lostProgramsOn(deps.flags, params.orgId, actor.userId!)) throw lostProgramsOff()
          // DBR-10: what somebody saw is a picture or a recording
          if (!isAttachmentImageType(body.contentType) && !isAttachmentVideoType(body.contentType)) {
            throw new ApiError('unsupported_media_type', 'A screen takes pictures and MP4 or WebM recordings.', { details: { accepted: [...ATTACHMENT_IMAGE_TYPES, ...ATTACHMENT_VIDEO_TYPES] } })
          }
        }
        if (body.targetType === 'test_execution') {
          // TST-3.2: evidence is a work item's types and videos (a screen recording); a prototype goes into a document
          if (isAttachmentEmbedType(body.contentType) && !isEvidenceAttachmentType(body.contentType)) {
            throw new ApiError('unsupported_media_type', 'HTML prototypes go into a document; evidence takes images, PDF, text files and MP4 or WebM videos.', { details: { accepted: [...ATTACHMENT_EVIDENCE_TYPES] } })
          }
        } else if (body.targetType !== 'document' && body.targetType !== 'program_screen' && isAttachmentEmbedType(body.contentType)) {
          throw new ApiError('unsupported_media_type', 'HTML prototypes and videos go into a document, not onto a comment, a work item or a test case.', { details: { accepted: [...ATTACHMENT_CONTENT_TYPES] } })
        }
        // each type's own limit (the class takes up to the largest, a video's)
        const maxBytes = attachmentMaxBytes(body.contentType)
        if (body.sizeBytes > maxBytes) throw new ApiError('payload_too_large', undefined, { details: { maxBytes } })
        const target = await lockTarget(tx, ctx.principal, actor.userId, params.projectId, body.targetType, body.targetId, check)
        // a prototype or a video is added in Editing only (a suggestion holds text): Editors, and not to an approved document
        if (body.targetType === 'document' && isAttachmentEmbedType(body.contentType)) await check(tx, { userId: actor.userId, source: 'person' }, 'document.edit', { projectId: params.projectId, documentId: body.targetId })
        const limit = LIMITS[body.targetType]
        if ((await countOn(tx, body.targetType, body.targetId)) >= limit.max) {
          metrics().refused.inc({ reason: 'limit_reached' })
          ctx.log.info('Attachment refused', { event: 'specs.attachment.refused', project_id: params.projectId, reason: 'limit_reached', limit: limit.limit, content_type: body.contentType, size_bytes: body.sizeBytes })
          throw new ApiError('limit_reached', undefined, { details: { limit: limit.limit, max: limit.max } })
        }
        const id = Bun.randomUUIDv7()
        const { object, upload } = await deps.objects.createUpload(tx, {
          orgId: tx.orgId,
          class: 'spec_attachment',
          fileName: body.name,
          contentType: body.contentType,
          sizeBytes: body.sizeBytes,
          sha256: body.sha256,
          createdBy: actor.userId,
          ownerRef: `spec_attachment:${id}`,
        })
        await tx.named('specs.attachments.insert')`
          insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, object_id, status, created_by, created_at)
          values (${id}, ${tx.orgId}, ${params.projectId}, ${body.targetType}, ${body.targetId}, ${target.documentId}, ${body.name}, ${object.contentType},
                  ${body.sizeBytes}, ${body.sha256}, ${object.id}, 'uploading', ${actor.userId}, ${new Date(deps.now())})`
        const row = (await readAttachment(tx, id)) as AttachmentRow
        return { attachment: attachmentJson(row), upload, objectId: object.id, url: attachmentUrl(tx.orgId, id) }
      },
    },

    'specs.attachments.read': {
      // a redirect decides in the binder's transaction and reads in its own; `specs.document.read`, which every project
      // role has, so a person a document is shared with (EDT-7) sees its images: `visibleAttachment` checks the target
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: attachmentResource, transaction: 'authz-only', guests: true },
      rateLimit: READS,
      audit: null,
      redirectOrigins: storageOrigins,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const userId = userOf(ctx)
        const object = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const a = await visibleAttachment(tx, userId, params.attachmentId, check, { readDeletedImage: true })
            if (a.status === 'refused') throw new ApiError('not_found')
            if (a.status === 'uploading') throw new ApiError('conflict', 'The file is not uploaded and checked yet.', { details: { reason: 'object_not_ready' } })
            return a.objectId ? deps.objects.find(tx, a.objectId) : null
          },
          { userId, name: 'specs.attachments.read' },
        )
        if (!object || object.state === 'deleting' || object.state === 'rejected') throw new ApiError('gone', 'This file is no longer available.')
        const link = await deps.objects.signDownload(object)
        return { location: link.url }
      },
    },

    'specs.attachments.info': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: attachmentResource, guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        // read as the image itself is: a deleted document image an old version shows still answers, so the editor can
        // check which project it belongs to before drawing it
        const a = await visibleAttachment(orgScope(ctx).tx, userOf(ctx), params.attachmentId, check, { readDeletedImage: true })
        if (a.status === 'refused') throw refusalError(a)
        // the file went (the sweep, or the organisation's storage was emptied): as the image itself answers
        if (a.status === 'ready' && !a.objectId) throw new ApiError('gone', 'This file is no longer available.')
        return attachmentJson(a)
      },
    },

    'specs.attachments.html': {
      // decides in the binder's transaction, then reads the file outside any transaction; `specs.document.read`, as the
      // file itself is read, so a person a document is shared with (EDT-7) sees its prototypes
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: attachmentResource, transaction: 'authz-only', guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const userId = userOf(ctx)
        const a = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            // as the file itself is read: an old version may still show a prototype that was deleted from the text
            const found = await visibleAttachment(tx, userId, params.attachmentId, check, { readDeletedImage: true })
            if (found.status === 'refused') throw new ApiError('not_found')
            if (found.contentType !== ATTACHMENT_HTML_TYPE) {
              throw new ApiError('unsupported_media_type', 'Only an HTML prototype is read this way; other files are read from the attachment itself.', { details: { accepted: [ATTACHMENT_HTML_TYPE] } })
            }
            if (found.status === 'uploading') throw new ApiError('conflict', 'The file is not uploaded and checked yet.', { details: { reason: 'object_not_ready' } })
            const object = found.objectId ? await deps.objects.find(tx, found.objectId) : null
            if (!object || object.state !== 'ready') throw new ApiError('gone', 'This file is no longer available.')
            return found
          },
          { userId, name: 'specs.attachments.html' },
        )
        let bytes: Uint8Array
        try {
          bytes = await readAll(await deps.objects.read(params.orgId, a.objectId!), ATTACHMENT_LIMITS.maxHtmlBytes)
        } catch (err) {
          if (err instanceof ApiError && (err.code === 'not_found' || err.code === 'gone')) throw new ApiError('gone', 'This file is no longer available.')
          throw err
        }
        // checked at upload (UTF-8, no NUL byte); a byte order mark is not part of the page
        const decoded = new TextDecoder('utf-8').decode(bytes)
        const html = decoded.charCodeAt(0) === 0xfeff ? decoded.slice(1) : decoded
        // UX-1: a version of the agent's wireframe says its number and the earlier versions still there
        const wireframe =
          a.wireframeId && a.wireframeVersion && a.documentId
            ? await deps.db.withOrg(params.orgId, (tx) => wireframeVersionsOf(tx, a.documentId!, a.wireframeId!), { userId, name: 'specs.attachments.html.wireframe' })
            : null
        return {
          id: a.id,
          html,
          reaches: reachesOf(a.objectId!, html),
          ...(wireframe && a.wireframeId && a.wireframeVersion
            ? {
                wireframe: {
                  id: a.wireframeId,
                  version: a.wireframeVersion,
                  earlier: wireframe
                    .filter((v) => v.version < a.wireframeVersion!)
                    .reverse()
                    .map((v) => ({ version: v.version, attachmentId: v.id })),
                },
              }
            : {}),
        }
      },
    },

    'specs.attachments.delete': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: attachmentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        const tx = orgScope(ctx).tx
        // an execution's evidence: the execution and its run are locked first (as a reset to Untested and End run lock
        // them before they touch the evidence), then the file; changed by whoever may record on it, never once Completed
        const peek = await readAttachment(tx, params.attachmentId)
        const evidence = peek?.targetType === 'test_execution' ? await evidenceTarget(tx, ctx.principal, actor.userId, peek.targetId) : null
        const a = await readAttachment(tx, params.attachmentId, { forUpdate: true })
        if (!a || (a.status !== 'ready' && a.createdBy !== actor.userId) || !(await targetAlive(tx, a))) throw new ApiError('not_found')
        await checkRead(tx, actor.userId, a, check)
        if (a.deletedAt) return undefined
        if (evidence?.row.runStatus === 'completed') throw evidenceLocked()
        // RPL-9: a proof is replaced or taken back on its point, which starts the second person's look again
        if (a.targetType === 'closing_point' && a.status === 'ready') throw new ApiError('conflict', 'This file is the proof of a point: take the proof back, or give another one.', { details: { reason: 'closing_proof' } })
        const own = a.createdBy === actor.userId && deps.now() - a.createdAt.getTime() <= ATTACHMENT_LIMITS.deleteWindowHours * HOUR_MS && !(await isReadOnly(tx, a.projectId))
        if (!own) {
          let may: boolean
          if (a.targetType === 'test_case' || a.targetType === 'test_bug') may = await mayOnTests(tx, actor.userId, a.projectId, 'tests.write')
          else if (a.targetType === 'test_execution') may = evidence?.mayChange === true
          else {
            // KB-3: the project of a document, the organisation's knowledge project too
            const project = await findLiveDocumentProject(tx, a.projectId)
            const allowed = project ? (await allowedSpecsActions(tx, actor, project)).allowed : []
            const moderates: SpecsAction | null = a.targetType === 'comment' ? 'comment.moderate' : a.targetType === 'work_item' ? 'workItem.write' : a.targetType === 'control_proof' || a.targetType === 'program_screen' ? 'document.edit' : null
            may = moderates !== null && allowed.includes(moderates)
          }
          if (!may) {
            throw new ApiError('forbidden', a.createdBy === actor.userId ? 'Your attachment is more than 24 hours old: ask someone who moderates it to delete it.' : 'You cannot delete this attachment.')
          }
        }
        await tx.named('specs.attachments.delete')`update spec_attachments set deleted_at = ${new Date(deps.now())} where id = ${a.id} and org_id = ${tx.orgId}`
        if (a.status === 'ready') {
          await recordAttachment(tx, deps.auditSink, 'specs.attachment.deleted', a, { userId: actor.userId, source: actor.source }, actor.meta)
          if (a.targetType === 'test_execution') await recordEvidenceChange(tx, a.targetId, { userId: actor.userId, source: actor.source }, false, new Date(deps.now()))
        } else if (a.objectId) {
          // an upload given up before it was checked: its file goes now
          await deps.objects.delete(tx, tx.orgId, a.objectId)
        }
        return undefined
      },
    },

    'specs.attachments.listForItem': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const item = await requireItem(tx, params.key)
        return { items: (await readyAttachmentsOf(tx, 'work_item', [item.id])).get(item.id) ?? [] }
      },
    },
  }
}
