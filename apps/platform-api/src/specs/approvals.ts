/**
 * Approvals of a spec's phases (SPC-07): the approval policy, approve, withdraw, Finish approval, reopen, the lock of
 * an approved document, review requests, and deciding suggestions on an approved document.
 *
 * - Who may approve (`mayApprove`): the person's effective project role (SPC-01) is in the spec's `approverRoles`, or
 *   their id is in `approvers` and their role is at least `editor`. `mayReopen`: owners, admins and anyone who may
 *   approve. An agent or an automation never approves, withdraws, finishes or reopens; an API token or an MCP client
 *   only with the scope `specs:approve` (PLT-14), for a person who may. `source` is recorded on every row.
 * - Approve (`approvePhaseOf`): one transaction that locks the spec row and then the document row (`for no key
 *   update`: the activity rows a materialization inserts meanwhile only take a key share of them, so no deadlock), so
 *   two approvers are counted one after the other and SPC-02's group commit (which reads the document row) either
 *   stored its updates before or finds the lock after. It writes an `approval` version with `writeDocumentVersion`
 *   (which materializes the stored updates first) and compares its revision with the one the person looked at (409
 *   `stale_revision`), then stores the approval. When the open approvals reach `required`, `workflow =
 *   approvePhase(workflow, phase)`, the document is locked (`lock = 'approved'`), live editors are told
 *   (`notifyRightsChanged`), open review requests close, and `specs.phase.approved` is recorded (SPC-10 subscribes).
 * - Withdraw: the approver's own open approval while the phase is not approved yet. An open approval of a phase that
 *   is not approved is also withdrawn (`approver_removed`) when its approver may no longer approve:
 *   `withdrawStaleApprovals` runs in the transaction of a member change, a policy change and an organisation removal.
 *   Changing the policy never approves a phase by itself: the next Approve, or Finish approval, completes it.
 * - Reopen: `workflow = reopenPhase(workflow, phase)`; every open approval of that phase and of later phases is
 *   withdrawn (`reopened`), their documents unlock, the approvers are told (`specs.phase.reopened`).
 * - Review requests: editors and up ask people who may approve the current phase; one request per phase in 10
 *   minutes (429), and the notification's dedupe key is the 10-minute window.
 * - On an approved document SPC-04 asks `canDecideOnLocked` (registered by `startApprovals`): a person who may reopen
 *   the phase reopens it in the check's own transaction, which commits before the decision; anyone else gets 403.
 *
 * - DSI-1: a spec's API contracts belong to its Design phase (`contracts/approval.ts`). Approving it compares each with
 *   its last approved version, writes an `approval` version of each beside the document's, and stores the breaking
 *   changes and the reasons given with the approval; a contract at another revision than the one compared is 409
 *   `stale_revision`. The approved phase locks them (`approved_version_id` is what the next approval compares with),
 *   reopening it unlocks them.
 *
 * Activity and audit: `specs.phase.approval_added|approved|approval_withdrawn|reopened|review_requested` and
 * `specs.approval_policy.changed`, with ids, phases, codes and counts; never a note or a reason.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  APPROVAL_LIMITS,
  ApprovalPolicy as ApprovalPolicySchema,
  DEFAULT_APPROVAL_POLICY,
  SPECS_APPROVE_SCOPE,
  type ApproveContract,
  type ApprovalPolicy,
  type ApprovedContract,
  type SPECS_APPROVAL_ROUTES,
  type SpecApprovals,
  type SpecPhase,
  type SpecPhaseApproval,
  type SpecPhaseApprovalResult,
  type SpecPhaseReopen,
  type SpecReviewRequest,
  type WithdrawReason,
} from '@nexgile/platform-client'
import { approvePhase, currentPhase, flowPhases, isGatedFlow, isPhaseApproved, parseWorkflowState, reopenPhase, SpecGateError, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../notifications/producers.ts'
import type { Logger } from '../observability/logger.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import { registerOnMemberRemoved, registerOnMemberRoleChanged } from '../modules/orgs/hooks.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from './activity.ts'
import { combineRoles, effectiveRole, findLiveProject, specsCheckOf, type SpecsActor, type SpecsCheck, type SpecsRole } from './authz.ts'
import { runMaterializedHandlers, type DocumentMaterialized } from './collab/materialize.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { writeDocumentVersion } from './collab/versions.ts'
import { approvedContracts, contractsForApproval, lockContracts } from './contracts/approval.ts'
import type { ContractsEnv } from './contracts/compare.ts'
import { actorOf, OWN_AUDIT, READS, specResource, WRITES } from './http.ts'
import type { SpecsChangeActor } from './store.ts'
import { registerLockedDecisionCheck, type LockedDecisionCheck } from './suggestions.ts'

/** Step 10: approve, withdraw, Finish and reopen, 30 a minute per person (each route its own count). */
export const APPROVAL_CALLS: RateLimitRule = { key: 'user', limit: APPROVAL_LIMITS.perMinute, windowSeconds: 60 }
/** One review request per phase in this window. */
export const REVIEW_REQUEST_WINDOW_MS = APPROVAL_LIMITS.reviewRequestMinutes * 60_000

const RANK: Readonly<Record<SpecsRole, number>> = { owner: 5, admin: 4, editor: 3, commenter: 2, viewer: 1 }

export interface ApprovalsMetrics {
  approvals: Pick<Counter, 'inc'>
  reopens: Pick<Counter, 'inc'>
  duration: Pick<Histogram, 'observe'>
  /** SPC-06's `specs_versions_written_total{kind}`, which counts the `approval` versions too. */
  versionsWritten?: Pick<Counter, 'inc'>
}

/** What the approval functions need: the database, the event sinks, the clock, the limits, metrics and logs. */
export interface ApprovalsEnv {
  db: Db
  events: SpecsEventContext
  now: () => number
  /** SPECS_MAX_DOCUMENT_BYTES (the approval version's Markdown). */
  maxDocumentBytes: number
  metrics: ApprovalsMetrics
  logger: Logger
  /** PLT-12's notifier for `specs.*` types; without one nobody is notified. */
  notifier?: SpecsNotifier
  /** SPC-01's check (the app's authorizer); PLT-04's default registry when absent. */
  check?: SpecsCheck
  /** DSI-1: counts a comparison of an API contract that was stopped. */
  contractStopped?: ContractsEnv['stopped']
}

/** The context of an `approval` version (SPC-06 counts it). */
const versionCtx = (env: ApprovalsEnv) => ({
  ...env.events,
  maxDocumentBytes: env.maxDocumentBytes,
  ...(env.metrics.versionsWritten ? { onVersionWritten: (kind: string) => env.metrics.versionsWritten!.inc({ kind }) } : {}),
})

export function approvalsEnv(deps: AppDeps): ApprovalsEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    maxDocumentBytes: deps.config.specs.maxDocumentBytes,
    metrics: { approvals: m.specsPhaseApprovals, reopens: m.specsPhaseReopens, duration: m.specsApprovalDuration, versionsWritten: m.specsVersionsWritten },
    logger: deps.logger,
    notifier: createSpecsNotifier(deps.notifier),
    check: specsCheckOf(deps),
    contractStopped: m.specsChecksStopped,
  }
}

// ---- the policy ----

/** The stored policy, or the default for a value that does not parse (never stricter than the stored one allows). */
export function policyOf(raw: unknown): ApprovalPolicy {
  const parsed = ApprovalPolicySchema.safeParse(raw)
  return parsed.success ? parsed.data : { ...DEFAULT_APPROVAL_POLICY }
}

/** Step 2's rule for a role: in `approverRoles`, or named in `approvers` with at least `editor`. Pure. */
export function roleMayApprove(policy: ApprovalPolicy, userId: string, role: SpecsRole | null): boolean {
  if (!role) return false
  if ((policy.approverRoles as readonly string[]).includes(role)) return true
  return policy.approvers.includes(userId) && RANK[role] >= RANK.editor
}

/** `mayReopen`'s rule for a role: owners and admins, and anyone who may approve. Pure. */
export function roleMayReopen(policy: ApprovalPolicy, userId: string, role: SpecsRole | null): boolean {
  if (role === 'owner' || role === 'admin') return true
  return roleMayApprove(policy, userId, role)
}

/** Whether the actor's source may act on approvals: a person; an API token or MCP client with `specs:approve`. */
export function sourceMayApprove(actor: Pick<SpecsActor, 'source' | 'scopes'>): boolean {
  if (actor.source === 'person') return true
  if (actor.source === 'api' || actor.source === 'mcp') return actor.scopes?.includes(SPECS_APPROVE_SCOPE) === true
  return false
}

export interface SpecPolicyRef {
  id: string
  projectId: string
  approvalPolicy: ApprovalPolicy
}

async function roleOn(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, projectId: string): Promise<SpecsRole | null> {
  const project = await findLiveProject(tx, projectId)
  return project ? effectiveRole(tx, actor, project) : null
}

/** Step 2: whether `actor` may approve `phase` of `spec` now (the phase is not checked against the flow here). */
export async function mayApprove(tx: OrgTx, actor: SpecsActor, spec: SpecPolicyRef, _phase: SpecPhase): Promise<boolean> {
  if (!sourceMayApprove(actor)) return false
  return roleMayApprove(spec.approvalPolicy, actor.userId, await roleOn(tx, actor, spec.projectId))
}

/** Owners, admins and people who may approve the phase. */
export async function mayReopen(tx: OrgTx, actor: SpecsActor, spec: SpecPolicyRef, _phase: SpecPhase): Promise<boolean> {
  if (!sourceMayApprove(actor)) return false
  return roleMayReopen(spec.approvalPolicy, actor.userId, await roleOn(tx, actor, spec.projectId))
}

/** The people of the organisation who may approve with `policy` on the project, with their names. */
export async function approverPeopleOf(tx: OrgTx, projectId: string, policy: ApprovalPolicy): Promise<Array<{ userId: string; displayName: string | null }>> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return []
  const rows = await tx.named('specs.approvals.people')<{ userId: string; displayName: string | null; orgRole: 'owner' | 'admin' | 'editor' | 'viewer'; projectRole: SpecsRole | null }>`
    select m.user_id::text as "userId", u.display_name as "displayName", m.role as "orgRole", pm.role as "projectRole"
    from memberships m
    join organizations o on o.id = m.org_id
    left join users u on u.id = m.user_id
    left join spec_project_members pm on pm.project_id = ${projectId} and pm.user_id = m.user_id
    where m.org_id = ${tx.orgId} and o.deleted_at is null`
  return rows
    .filter((r) => roleMayApprove(policy, r.userId, combineRoles(r.orgRole, r.projectRole, project.visibility)))
    .map((r) => ({ userId: r.userId, displayName: r.displayName ? r.displayName.slice(0, 200) : null }))
}

/** Their ids, sorted. */
export async function approversOf(tx: OrgTx, projectId: string, policy: ApprovalPolicy): Promise<string[]> {
  return (await approverPeopleOf(tx, projectId, policy)).map((p) => p.userId).sort()
}

// ---- rows ----

interface SpecLocked {
  id: string
  projectId: string
  slug: string
  createdBy: string | null
  workflow: SpecWorkflowState
  approvalPolicy: ApprovalPolicy
}

/** The live spec, its row locked (`for no key update`), or 404. */
async function lockSpec(tx: OrgTx, specId: string, opts: { forUpdate: boolean } = { forUpdate: true }): Promise<SpecLocked> {
  const rows = opts.forUpdate
    ? await tx.named('specs.approvals.spec_lock')<{ id: string; projectId: string; slug: string; createdBy: string | null; workflow: unknown; approvalPolicy: unknown; deleted: boolean }>`
        select id, project_id as "projectId", slug, created_by as "createdBy", workflow, approval_policy as "approvalPolicy", deleted_at is not null as deleted
        from specs where id = ${specId} and org_id = ${tx.orgId} for no key update`
    : await tx.named('specs.approvals.spec')<{ id: string; projectId: string; slug: string; createdBy: string | null; workflow: unknown; approvalPolicy: unknown; deleted: boolean }>`
        select id, project_id as "projectId", slug, created_by as "createdBy", workflow, approval_policy as "approvalPolicy", deleted_at is not null as deleted
        from specs where id = ${specId} and org_id = ${tx.orgId}`
  const row = rows[0]
  if (!row || row.deleted) throw new ApiError('not_found')
  const workflow = parseWorkflowState(row.workflow)
  if (!workflow) throw new Error(`specs: the workflow of spec ${specId} does not parse`)
  return { id: row.id, projectId: row.projectId, slug: row.slug, createdBy: row.createdBy, workflow, approvalPolicy: policyOf(row.approvalPolicy) }
}

interface PhaseDocument {
  id: string
  revision: number
  lock: 'none' | 'approved'
}

/** The live document of a phase, locked (`for no key update`) when asked; null when the spec has none of that kind. */
async function phaseDocument(tx: OrgTx, specId: string, phase: SpecPhase, forUpdate: boolean): Promise<PhaseDocument | null> {
  const rows = forUpdate
    ? await tx.named('specs.approvals.document_lock')<PhaseDocument>`
        select id, revision::float8 as revision, lock from spec_documents
        where org_id = ${tx.orgId} and spec_id = ${specId} and kind = ${phase} and deleted_at is null for no key update`
    : await tx.named('specs.approvals.document')<PhaseDocument>`
        select id, revision::float8 as revision, lock from spec_documents
        where org_id = ${tx.orgId} and spec_id = ${specId} and kind = ${phase} and deleted_at is null`
  return rows[0] ?? null
}

interface ApprovalRow {
  id: string
  phase: SpecPhase
  userId: string | null
  displayName: string | null
  source: SpecPhaseApproval['source']
  versionId: string
  revision: number
  note: string | null
  createdAt: Date
  withdrawnAt: Date | null
  withdrawnBy: string | null
  withdrawReason: WithdrawReason | null
  /** DSI-1: `{ items }`, on an approval of the Design phase of a spec with API contracts. */
  contracts: { items: ApprovedContract[] } | null
}

const APPROVAL_COLUMNS = (tx: OrgTx) => tx.fragment`
  a.id, a.phase, a.user_id::text as "userId", u.display_name as "displayName", a.source, a.version_id::text as "versionId", a.revision::float8 as revision,
  a.note, a.created_at as "createdAt", a.withdrawn_at as "withdrawnAt", a.withdrawn_by::text as "withdrawnBy", a.withdraw_reason as "withdrawReason", a.contracts`

async function openApprovals(tx: OrgTx, specId: string, phase?: SpecPhase): Promise<ApprovalRow[]> {
  return tx.named('specs.approvals.open')<ApprovalRow>`
    select ${APPROVAL_COLUMNS(tx)} from spec_phase_approvals a left join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and a.spec_id = ${specId} and a.withdrawn_at is null and (${phase ?? null}::text is null or a.phase = ${phase ?? null}::text)
    order by a.created_at, a.id`
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)

export function approvalJson(a: ApprovalRow): SpecPhaseApproval {
  return {
    id: a.id,
    phase: a.phase,
    userId: a.userId,
    displayName: a.displayName ? a.displayName.slice(0, 200) : null,
    source: a.source,
    versionId: a.versionId,
    revision: Number(a.revision),
    note: a.note,
    createdAt: iso(a.createdAt) as string,
    withdrawnAt: iso(a.withdrawnAt),
    withdrawnBy: a.withdrawnBy,
    withdrawReason: a.withdrawReason,
    ...(a.contracts ? { contracts: a.contracts.items } : {}),
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A Postgres array literal of ids (Bun binds a JS array as comma text). */
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('spec approvals: not an id')
  return `{${ids.join(',')}}`
}
const PHASE = /^(requirements|bugfix|design|tasks)$/
function phaseArray(phases: readonly string[]): string {
  for (const p of phases) if (!PHASE.test(p)) throw new TypeError('spec approvals: not a phase')
  return `{${phases.join(',')}}`
}

// ---- refusals ----

function refused(env: ApprovalsEnv, err: ApiError, specId: string, phase: SpecPhase): ApiError {
  env.metrics.approvals.inc({ result: err.code === 'stale_revision' ? 'stale' : 'refused' })
  env.logger.info('Approval refused', { event: 'specs.approval.refused', code: err.code, spec_id: specId, phase })
  return err
}

/** 403 for a source that may never approve, or a person the policy does not let approve. */
async function requireApprover(tx: OrgTx, actor: SpecsActor, spec: SpecPolicyRef, phase: SpecPhase, what: 'approve' | 'reopen'): Promise<void> {
  const ok = what === 'approve' ? await mayApprove(tx, actor, spec, phase) : await mayReopen(tx, actor, spec, phase)
  if (ok) return
  if (!sourceMayApprove(actor)) throw new ApiError('forbidden', actor.source === 'api' || actor.source === 'mcp' ? `This needs the scope ${SPECS_APPROVE_SCOPE}.` : 'An agent or an automation cannot approve or reopen a phase.')
  throw new ApiError('forbidden', what === 'approve' ? "The spec's approval policy does not let you approve this phase." : 'Only owners, admins and people who may approve can reopen this phase.')
}

/** 409 `not_current_phase` unless `phase` is the spec's current phase (the message of `SpecGateError`). */
export function requireCurrent(workflow: SpecWorkflowState, phase: SpecPhase, nowIso: string): SpecWorkflowState {
  try {
    return approvePhase(workflow, phase, nowIso)
  } catch (err) {
    if (err instanceof SpecGateError) throw new ApiError('not_current_phase', err.message, { details: { currentPhase: currentPhase(workflow) } })
    throw err
  }
}

// ---- approve and Finish ----

export interface ApproveInput {
  revision: number
  note?: string | undefined
  /** DSI-1: the API contracts as the person looked at them. */
  contracts?: readonly ApproveContract[] | undefined
}

/** The `approval` versions of the spec's API contracts, by contract (empty for another phase or a spec without one). */
type ContractVersions = ReadonlyMap<string, { versionId: string; revision: number; name: string }>

/** Writes an `approval` version of every API contract of the spec (their rows locked), for its Design phase. */
async function writeContractVersions(env: ApprovalsEnv, tx: OrgTx, actor: SpecsChangeActor, specId: string, phase: SpecPhase, after: DocumentMaterialized[]): Promise<ContractVersions> {
  const out = new Map<string, { versionId: string; revision: number; name: string }>()
  if (phase !== 'design') return out
  for (const contract of await lockContracts(tx, specId)) {
    const version = await writeDocumentVersion(tx, contract.id, { kind: 'approval', createdBy: actor.userId }, versionCtx(env))
    if (version.materialized) after.push(version.materialized)
    out.set(contract.id, { versionId: version.versionId, revision: version.revision, name: contract.name })
  }
  return out
}

interface Completion {
  approved: boolean
  workflow: SpecWorkflowState
  count: number
}

/**
 * When the open approvals of `phase` reach `required`: the phase is approved, its document locked at `versionId`, live
 * editors told, open review requests closed, the activity recorded and the owner and requesters notified.
 */
async function completeIfReady(env: ApprovalsEnv, tx: OrgTx, actor: SpecsChangeActor, spec: SpecLocked, phase: SpecPhase, doc: PhaseDocument, versionId: string, contracts: ContractVersions): Promise<Completion> {
  const open = await openApprovals(tx, spec.id, phase)
  if (open.length < spec.approvalPolicy.required) return { approved: false, workflow: spec.workflow, count: open.length }
  return { approved: true, workflow: await completePhase(env, tx, actor, spec, phase, doc, versionId, contracts), count: open.length }
}

/** The phase approved (see `completeIfReady`); returns the new workflow. */
async function completePhase(env: ApprovalsEnv, tx: OrgTx, actor: SpecsChangeActor, spec: SpecLocked, phase: SpecPhase, doc: PhaseDocument, versionId: string, contracts: ContractVersions): Promise<SpecWorkflowState> {
  const nowIso = new Date(env.now()).toISOString()
  const workflow = requireCurrent(spec.workflow, phase, nowIso)
  await tx.named('specs.approvals.workflow')`update specs set workflow = ${workflow}::jsonb, updated_at = ${new Date(nowIso)} where id = ${spec.id} and org_id = ${tx.orgId}`
  await tx.named('specs.approvals.lock')`update spec_documents set lock = 'approved', updated_at = ${new Date(nowIso)} where id = ${doc.id} and org_id = ${tx.orgId}`
  for (const [id, version] of contracts) {
    await tx.named('specs.approvals.lock_contract')`update spec_documents set lock = 'approved', approved_version_id = ${version.versionId}, updated_at = ${new Date(nowIso)} where id = ${id} and org_id = ${tx.orgId}`
  }
  await notifyRightsChanged(tx, spec.projectId)
  const requests = await tx.named('specs.approvals.requests_close')<{ requestedBy: string | null }>`
    update spec_review_requests set closed_at = ${new Date(nowIso)}
    where org_id = ${tx.orgId} and spec_id = ${spec.id} and phase = ${phase} and closed_at is null
    returning requested_by::text as "requestedBy"`
  await recordSpecsEvent(tx, env.events, {
    projectId: spec.projectId,
    verb: 'specs.phase.approved',
    objectType: 'approval',
    objectId: spec.id,
    specId: spec.id,
    documentId: doc.id,
    eventType: 'approval.changed',
    ...eventActor(actor),
    data: { specId: spec.id, phase, versionId },
    meta: actor.meta,
  })
  const recipients = [spec.createdBy, ...requests.map((r) => r.requestedBy)].filter((id): id is string => !!id)
  await notifyPhase(env, tx, 'specs.phase.approved', spec, phase, doc.id, actor, recipients, `phase.approved:${spec.id}:${phase}:${versionId}`)
  env.logger.info('Spec phase approved', { event: 'specs.approval.locked', spec_id: spec.id, phase, version_id: versionId })
  return workflow
}

/**
 * SPC-13: a phase the repository's `workflow.json` approved, recorded by an import as an approval of the person who
 * imported it with source `import`, in the caller's transaction: the `approval` version, the row and the activity, then
 * the phase approved as `completeIfReady` does it (workflow, the document's lock, live editors told, open review
 * requests closed, `specs.phase.approved`, which SPC-10 subscribes to). The policy, its `required` count and the
 * revision, suggestion and comment checks of a person's approval are not applied: the repository's team approved it.
 * Null when the phase is approved here already, or the spec has no document of it; 409 `not_current_phase` while an
 * earlier phase is not approved here.
 */
export async function recordImportedApproval(env: ApprovalsEnv, tx: OrgTx, specId: string, phase: SpecPhase, actor: SpecsChangeActor): Promise<{ versionId: string; materialized: DocumentMaterialized[] } | null> {
  const spec = await lockSpec(tx, specId)
  if (isPhaseApproved(spec.workflow, phase)) return null
  requireCurrent(spec.workflow, phase, new Date(env.now()).toISOString())
  const doc = await phaseDocument(tx, specId, phase, true)
  if (!doc) return null
  const version = await writeDocumentVersion(tx, doc.id, { kind: 'approval', createdBy: actor.userId }, versionCtx(env))
  const materialized = version.materialized ? [version.materialized] : []
  const contracts = await writeContractVersions(env, tx, actor, specId, phase, materialized)
  const approvalId = Bun.randomUUIDv7()
  await tx.named('specs.approvals.insert_imported')`
    insert into spec_phase_approvals (id, org_id, project_id, spec_id, phase, user_id, source, version_id, revision, created_at)
    values (${approvalId}, ${tx.orgId}, ${spec.projectId}, ${specId}, ${phase}, ${actor.userId}, 'import', ${version.versionId}, ${version.revision}, ${new Date(env.now())})
    on conflict do nothing`
  const count = (await openApprovals(tx, specId, phase)).length
  await recordSpecsEvent(tx, env.events, {
    projectId: spec.projectId,
    verb: 'specs.phase.approval_added',
    objectType: 'approval',
    objectId: specId,
    specId,
    documentId: doc.id,
    eventType: 'approval.changed',
    ...eventActor(actor),
    data: { specId, phase, approvalId, versionId: version.versionId, count, required: spec.approvalPolicy.required },
    meta: actor.meta,
  })
  await completePhase(env, tx, actor, spec, phase, doc, version.versionId, contracts)
  env.metrics.approvals.inc({ result: 'imported' })
  return { versionId: version.versionId, materialized }
}

/**
 * Approve: 409 `not_current_phase`, `stale_revision`, `pending_suggestions`, `open_comments`, `already_approved`, and
 * `conflict` for a breaking change of an API contract without the reason the policy asks for; 403
 * for someone the policy (or the source) does not allow; 404 for a spec or document the person cannot read.
 */
export async function approvePhaseOf(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, input: ApproveInput): Promise<SpecPhaseApprovalResult> {
  const started = performance.now()
  let ran: SpecPhaseApprovalResult
  const after: DocumentMaterialized[] = []
  try {
    // compared before the rows are held: it may take seconds
    const compared = phase === 'design' ? await contractsForApproval({ db: env.db, logger: env.logger, stopped: env.contractStopped ?? { inc: () => {} } }, orgId, actor.userId, specId) : []
    ran = await env.db.withOrg(
      orgId,
      async (tx) => {
        const spec = await lockSpec(tx, specId)
        await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
        await requireApprover(tx, actor, spec, phase, 'approve')
        const mine = (await openApprovals(tx, specId, phase)).find((a) => a.userId === actor.userId)
        if (mine) throw new ApiError('already_approved', undefined, { details: { approvalId: mine.id } })
        requireCurrent(spec.workflow, phase, new Date(env.now()).toISOString())
        const doc = await phaseDocument(tx, specId, phase, true)
        if (!doc) throw new ApiError('not_found', 'The spec has no document for this phase.')
        const approving = uuidArray([doc.id, ...(phase === 'design' ? (await lockContracts(tx, specId)).map((c) => c.id) : [])])
        if (spec.approvalPolicy.blockOnPendingSuggestions) {
          const [{ n }] = (await tx.named('specs.approvals.pending_suggestions')<{ n: number }>`
            select count(*)::int as n from spec_suggestions where org_id = ${tx.orgId} and document_id = any(${approving}::uuid[]) and status = 'pending'`) as [{ n: number }]
          if (n > 0) throw new ApiError('pending_suggestions', undefined, { details: { count: n } })
        }
        if (spec.approvalPolicy.blockOnOpenComments) {
          const [{ n }] = (await tx.named('specs.approvals.open_comments')<{ n: number }>`
            select count(*)::int as n from spec_comment_threads where org_id = ${tx.orgId} and document_id = any(${approving}::uuid[]) and status = 'open'`) as [{ n: number }]
          if (n > 0) throw new ApiError('open_comments', undefined, { details: { count: n } })
        }
        // the stored updates are materialized first: the version is the text at the revision compared
        const version = await writeDocumentVersion(tx, doc.id, { kind: 'approval', createdBy: actor.userId }, versionCtx(env))
        if (version.revision !== input.revision) throw new ApiError('stale_revision', undefined, { details: { revision: version.revision } })
        if (version.materialized) after.push(version.materialized)
        const versions = await writeContractVersions(env, tx, actor, specId, phase, after)
        const contracts = approvedContracts(compared, versions, input.contracts, spec.approvalPolicy.requireBreakingChangeReasons === true)
        const approvalId = Bun.randomUUIDv7()
        const at = new Date(env.now())
        const inserted = await tx.named('specs.approvals.insert')<{ id: string }>`
          insert into spec_phase_approvals (id, org_id, project_id, spec_id, phase, user_id, source, version_id, revision, note, contracts, created_at)
          values (${approvalId}, ${tx.orgId}, ${spec.projectId}, ${specId}, ${phase}, ${actor.userId}, ${actor.source}, ${version.versionId}, ${version.revision}, ${input.note ?? null}, ${contracts.length > 0 ? { items: contracts } : null}::jsonb, ${at})
          on conflict do nothing
          returning id`
        if (inserted.length === 0) throw new ApiError('already_approved')
        const count = (await openApprovals(tx, specId, phase)).length
        await recordSpecsEvent(tx, env.events, {
          projectId: spec.projectId,
          verb: 'specs.phase.approval_added',
          objectType: 'approval',
          objectId: specId,
          specId,
          documentId: doc.id,
          eventType: 'approval.changed',
          ...eventActor(actor),
          data: {
            specId,
            phase,
            approvalId,
            versionId: version.versionId,
            count,
            required: spec.approvalPolicy.required,
            ...(contracts.length > 0 ? { contracts: contracts.length, breaking_changes: contracts.reduce((n, c) => n + c.breaking, 0), reasons: contracts.reduce((n, c) => n + c.reasons.length, 0) } : {}),
          },
          meta: actor.meta,
        })
        const done = await completeIfReady(env, tx, actor, spec, phase, doc, version.versionId, versions)
        const [row] = await tx.named('specs.approvals.read')<ApprovalRow>`
          select ${APPROVAL_COLUMNS(tx)} from spec_phase_approvals a left join users u on u.id = a.user_id where a.id = ${approvalId} and a.org_id = ${tx.orgId}`
        return { approval: approvalJson(row as ApprovalRow), phase, count: done.count, required: spec.approvalPolicy.required, approved: done.approved, workflow: done.workflow as SpecPhaseApprovalResult['workflow'] }
      },
      { userId: actor.userId, name: 'specs.approvals.approve' },
    )
  } catch (err) {
    if (err instanceof ApiError) throw refused(env, err, specId, phase)
    throw err
  }
  for (const event of after) await runMaterializedHandlers(event, env.logger)
  env.metrics.approvals.inc({ result: ran.approved ? 'approved' : 'partial' })
  env.metrics.duration.observe(undefined, (performance.now() - started) / 1000)
  return ran
}

/**
 * Finish approval: after `required` was lowered to the open approvals, a person who may approve completes the phase
 * with the newest open approval's version. 409 `approvals_missing` while they are fewer than `required`.
 */
export async function finishPhaseOf(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase): Promise<SpecPhaseApprovalResult> {
  try {
    const result = await env.db.withOrg(
      orgId,
      async (tx) => {
        const spec = await lockSpec(tx, specId)
        await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
        await requireApprover(tx, actor, spec, phase, 'approve')
        requireCurrent(spec.workflow, phase, new Date(env.now()).toISOString())
        const doc = await phaseDocument(tx, specId, phase, true)
        if (!doc) throw new ApiError('not_found', 'The spec has no document for this phase.')
        const open = await openApprovals(tx, specId, phase)
        if (open.length < spec.approvalPolicy.required) throw new ApiError('approvals_missing', undefined, { details: { count: open.length, required: spec.approvalPolicy.required } })
        const last = open[open.length - 1] as ApprovalRow
        // the lock is the text the newest approval approved: a document that changed after it needs a new approval
        const version = await writeDocumentVersion(tx, doc.id, { kind: 'approval', createdBy: actor.userId }, versionCtx(env))
        if (version.revision !== Number(last.revision)) throw new ApiError('stale_revision', 'The document changed after the last approval: approve it again.', { details: { revision: version.revision } })
        const contracts = await writeContractVersions(env, tx, actor, specId, phase, [])
        const approved = new Map((last.contracts?.items ?? []).map((c) => [c.documentId, c.revision]))
        for (const [id, c] of contracts) {
          if (approved.get(id) !== c.revision) throw new ApiError('stale_revision', `The API contract ${c.name} changed after the last approval: approve the phase again.`, { details: { documentId: id, name: c.name, revision: c.revision } })
        }
        const done = await completeIfReady(env, tx, actor, spec, phase, doc, version.versionId, contracts)
        return { approval: null, phase, count: done.count, required: spec.approvalPolicy.required, approved: done.approved, workflow: done.workflow as SpecPhaseApprovalResult['workflow'] }
      },
      { userId: actor.userId, name: 'specs.approvals.finish' },
    )
    env.metrics.approvals.inc({ result: 'approved' })
    return result
  } catch (err) {
    if (err instanceof ApiError) throw refused(env, err, specId, phase)
    throw err
  }
}

// ---- withdraw ----

async function withdrawRows(tx: OrgTx, ids: readonly string[], by: string | null, reason: WithdrawReason, at: Date): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.approvals.withdraw')`
    update spec_phase_approvals set withdrawn_at = ${at}, withdrawn_by = ${by}::uuid, withdraw_reason = ${reason}
    where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and withdrawn_at is null`
}

/** The approver takes back their open approval of a phase that is not approved yet (409 `phase_approved` after). */
export async function withdrawApprovalOf(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase): Promise<SpecPhaseApprovalResult> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const spec = await lockSpec(tx, specId)
      await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
      // only someone who may approve has an open approval (one who loses the right has theirs withdrawn)
      await requireApprover(tx, actor, spec, phase, 'approve')
      if (spec.workflow.approvals[phase]) throw new ApiError('phase_approved', 'This phase is approved: reopen it to change its approvals.')
      const open = await openApprovals(tx, specId, phase)
      const mine = open.find((a) => a.userId === actor.userId)
      if (!mine) throw new ApiError('not_found', 'You have no open approval of this phase.')
      const at = new Date(env.now())
      await withdrawRows(tx, [mine.id], actor.userId, 'withdrawn', at)
      const doc = await phaseDocument(tx, specId, phase, false)
      await recordSpecsEvent(tx, env.events, {
        projectId: spec.projectId,
        verb: 'specs.phase.approval_withdrawn',
        objectType: 'approval',
        objectId: specId,
        specId,
        ...(doc ? { documentId: doc.id } : {}),
        eventType: 'approval.changed',
        ...eventActor(actor),
        data: { specId, phase, approvalId: mine.id, reason: 'withdrawn', count: open.length - 1, required: spec.approvalPolicy.required },
        meta: actor.meta,
      })
      const [row] = await tx.named('specs.approvals.read')<ApprovalRow>`
        select ${APPROVAL_COLUMNS(tx)} from spec_phase_approvals a left join users u on u.id = a.user_id where a.id = ${mine.id} and a.org_id = ${tx.orgId}`
      return { approval: approvalJson(row as ApprovalRow), phase, count: open.length - 1, required: spec.approvalPolicy.required, approved: false, workflow: spec.workflow as SpecPhaseApprovalResult['workflow'] }
    },
    { userId: actor.userId, name: 'specs.approvals.withdraw' },
  )
}

/**
 * Withdraws (`approver_removed`) every open approval of a phase that is not approved yet whose approver may no longer
 * approve it, in the caller's transaction: of one project (a member or policy change) or of one person across the
 * organisation (they left it). Returns how many were withdrawn.
 */
export async function withdrawStaleApprovals(tx: OrgTx, events: SpecsEventContext, scope: { projectId: string } | { userId: string }, at: Date = new Date()): Promise<number> {
  const projectId = 'projectId' in scope ? scope.projectId : null
  const userId = 'userId' in scope ? scope.userId : null
  const rows = await tx.named('specs.approvals.stale_candidates')<{ id: string; specId: string; projectId: string; phase: SpecPhase; userId: string; workflow: unknown; approvalPolicy: unknown }>`
    select a.id, a.spec_id::text as "specId", a.project_id::text as "projectId", a.phase, a.user_id::text as "userId", s.workflow, s.approval_policy as "approvalPolicy"
    from spec_phase_approvals a join specs s on s.id = a.spec_id and s.org_id = a.org_id
    where a.org_id = ${tx.orgId} and a.withdrawn_at is null and a.user_id is not null and s.deleted_at is null
      and (${projectId}::uuid is null or a.project_id = ${projectId}::uuid)
      and (${userId}::uuid is null or a.user_id = ${userId}::uuid)
    order by a.created_at, a.id`
  let withdrawn = 0
  const roles = new Map<string, SpecsRole | null>()
  for (const r of rows) {
    const workflow = parseWorkflowState(r.workflow)
    if (!workflow || workflow.approvals[r.phase]) continue
    const policy = policyOf(r.approvalPolicy)
    const key = `${r.projectId}:${r.userId}`
    if (!roles.has(key)) roles.set(key, await roleOn(tx, { userId: r.userId }, r.projectId))
    if (roleMayApprove(policy, r.userId, roles.get(key) ?? null)) continue
    await withdrawRows(tx, [r.id], null, 'approver_removed', at)
    const [{ n }] = (await tx.named('specs.approvals.count')<{ n: number }>`
      select count(*)::int as n from spec_phase_approvals where org_id = ${tx.orgId} and spec_id = ${r.specId} and phase = ${r.phase} and withdrawn_at is null`) as [{ n: number }]
    await recordSpecsEvent(tx, events, {
      projectId: r.projectId,
      verb: 'specs.phase.approval_withdrawn',
      objectType: 'approval',
      objectId: r.specId,
      specId: r.specId,
      eventType: 'approval.changed',
      source: 'system',
      actorUserId: null,
      data: { specId: r.specId, phase: r.phase, approvalId: r.id, reason: 'approver_removed', count: n, required: policy.required },
    })
    withdrawn++
  }
  return withdrawn
}

// ---- reopen ----

export interface ReopenInput {
  cause: 'person' | 'suggestion'
  reason: string | null
}

/**
 * Reopens `phase` in the caller's transaction (the spec row already locked): the workflow, the approvals of it and
 * of later phases (`reopened`), the documents' locks, the activity and the notice to the approvers. 409
 * `phase_not_approved` when there is nothing to reopen.
 */
async function reopenInTx(env: ApprovalsEnv, tx: OrgTx, actor: SpecsChangeActor, spec: SpecLocked, phase: SpecPhase, input: ReopenInput): Promise<{ reopen: SpecPhaseReopen; withdrawn: number; workflow: SpecWorkflowState }> {
  if (!isGatedFlow(spec.workflow.flow)) throw new ApiError('phase_not_approved', 'Quick specs have no approval steps.')
  const phases = flowPhases(spec.workflow.flow)
  const idx = phases.indexOf(phase)
  if (idx < 0) throw new ApiError('phase_not_approved', 'This phase is not part of the spec\'s flow.')
  const affected = phases.slice(idx) as SpecPhase[]
  const open = (await openApprovals(tx, spec.id)).filter((a) => affected.includes(a.phase))
  const approvedPhases = affected.filter((p) => spec.workflow.approvals[p])
  if (approvedPhases.length === 0 && open.length === 0) throw new ApiError('phase_not_approved')
  const at = new Date(env.now())
  const workflow = reopenPhase(spec.workflow, phase, at.toISOString())
  await tx.named('specs.approvals.workflow')`update specs set workflow = ${workflow}::jsonb, updated_at = ${at} where id = ${spec.id} and org_id = ${tx.orgId}`
  await withdrawRows(tx, open.map((a) => a.id), actor.userId, 'reopened', at)
  const unlocked = await tx.named('specs.approvals.unlock')<{ id: string }>`
    update spec_documents set lock = 'none', updated_at = ${at}
    where org_id = ${tx.orgId} and spec_id = ${spec.id} and (kind = any(${phaseArray(affected)}::text[]) or (kind = 'contract' and ${affected.includes('design')})) and lock = 'approved'
    returning id`
  if (unlocked.length > 0) await notifyRightsChanged(tx, spec.projectId)
  const reopenId = Bun.randomUUIDv7()
  await tx.named('specs.approvals.reopen_insert')`
    insert into spec_phase_reopens (id, org_id, project_id, spec_id, phase, reopened_by, source, cause, reason, phases, created_at)
    values (${reopenId}, ${tx.orgId}, ${spec.projectId}, ${spec.id}, ${phase}, ${actor.userId}, ${actor.source}, ${input.cause}, ${input.reason}, ${phaseArray(approvedPhases)}::text[], ${at})`
  const doc = await phaseDocument(tx, spec.id, phase, false)
  await recordSpecsEvent(tx, env.events, {
    projectId: spec.projectId,
    verb: 'specs.phase.reopened',
    objectType: 'approval',
    objectId: spec.id,
    specId: spec.id,
    ...(doc ? { documentId: doc.id } : {}),
    eventType: 'approval.changed',
    ...eventActor(actor),
    data: { specId: spec.id, phase, reopenId, cause: input.cause, withdrawn: open.length, phases: approvedPhases },
    meta: actor.meta,
  })
  if (doc) {
    const approvers = [...new Set(open.map((a) => a.userId).filter((id): id is string => !!id))]
    await notifyPhase(env, tx, 'specs.phase.reopened', spec, phase, doc.id, actor, approvers, `phase.reopened:${reopenId}`)
  }
  env.metrics.reopens.inc({ cause: input.cause })
  const [name] = await tx.named('specs.approvals.user_name')<{ displayName: string | null }>`select display_name as "displayName" from users where id = ${actor.userId}`
  return {
    reopen: {
      id: reopenId,
      phase,
      reopenedBy: actor.userId,
      reopenedByName: name?.displayName ? name.displayName.slice(0, 200) : null,
      source: actor.source,
      cause: input.cause,
      reason: input.reason,
      phases: approvedPhases,
      createdAt: at.toISOString(),
    },
    withdrawn: open.length,
    workflow,
  }
}

/** Reopen (step 5): `mayReopen`, then `reopenInTx`. */
export async function reopenPhaseOf(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, reason: string) {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const spec = await lockSpec(tx, specId)
      await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
      await requireApprover(tx, actor, spec, phase, 'reopen')
      const out = await reopenInTx(env, tx, actor, spec, phase, { cause: 'person', reason })
      return { reopen: out.reopen, withdrawn: out.withdrawn, workflow: out.workflow as SpecPhaseApprovalResult['workflow'] }
    },
    { userId: actor.userId, name: 'specs.approvals.reopen' },
  )
}

/**
 * SPC-04's check on an approved document (step 6), in its own transaction that commits before the decision: a
 * person who may reopen the document's phase reopens it (`reopen_then_decide`); anyone else gets 403.
 */
export function lockedDecisionCheck(env: ApprovalsEnv): LockedDecisionCheck {
  return async (tx, actor, suggestion) => {
    const [doc] = await tx.named('specs.approvals.suggestion_document')<{ specId: string | null; kind: string }>`
      select spec_id::text as "specId", kind from spec_documents where id = ${suggestion.documentId} and org_id = ${tx.orgId}`
    // DSI-1: an API contract is approved with the Design phase
    const kind = doc?.kind === 'contract' ? 'design' : doc?.kind
    if (!doc?.specId || !kind || !PHASE.test(kind)) return 'refuse'
    const spec = await lockSpec(tx, doc.specId)
    const phase = kind as SpecPhase
    if (!(await mayReopen(tx, actor, spec, phase))) {
      throw new ApiError('forbidden', 'The document is approved: only people who may reopen its phase can decide suggestions on it.')
    }
    // reopen only what is approved: a document locked by an earlier phase's reopen race has nothing to withdraw
    if (!spec.workflow.approvals[phase]) {
      await tx.named('specs.approvals.unlock_one')`update spec_documents set lock = 'none', updated_at = ${new Date(env.now())} where id = ${suggestion.documentId} and org_id = ${tx.orgId}`
      await notifyRightsChanged(tx, spec.projectId)
      return 'reopen_then_decide'
    }
    await reopenInTx(env, tx, actor, spec, phase, { cause: 'suggestion', reason: null })
    return 'reopen_then_decide'
  }
}

// ---- the policy ----

export type PolicyPatch = Partial<ApprovalPolicy>

/** Owners and admins change the policy; 422 `not_enough_approvers` when fewer people may approve than `required`. */
export async function updatePolicyOf(env: ApprovalsEnv, tx: OrgTx, actor: SpecsChangeActor, specId: string, patch: PolicyPatch): Promise<ApprovalPolicy> {
  const spec = await lockSpec(tx, specId)
  await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
  const role = await roleOn(tx, actor, spec.projectId)
  if (actor.source !== 'person' || (role !== 'owner' && role !== 'admin')) throw new ApiError('forbidden', 'Only owners and admins of the project can change the approval policy.')
  const policy: ApprovalPolicy = { ...spec.approvalPolicy, ...patch }
  if (patch.approvers && patch.approvers.length > 0) {
    const members = await tx.named('specs.approvals.org_members')<{ userId: string }>`
      select user_id::text as "userId" from memberships where org_id = ${tx.orgId} and user_id = any(${uuidArray(patch.approvers)}::uuid[])`
    const known = new Set(members.map((m) => m.userId))
    const missing = patch.approvers.filter((id) => !known.has(id))
    if (missing.length > 0) throw new ApiError('not_org_member', undefined, { details: { userIds: missing } })
  }
  const approvers = await approversOf(tx, spec.projectId, policy)
  if (policy.required > approvers.length) throw new ApiError('not_enough_approvers', undefined, { details: { approvers: approvers.length, required: policy.required } })
  const at = new Date(env.now())
  await tx.named('specs.approvals.policy')`update specs set approval_policy = ${policy}::jsonb, updated_at = ${at} where id = ${specId} and org_id = ${tx.orgId}`
  const withdrawn = await withdrawStaleApprovals(tx, env.events, { projectId: spec.projectId }, at)
  const fields = (['approverRoles', 'approvers', 'required', 'blockOnOpenComments', 'blockOnPendingSuggestions', 'requireBreakingChangeReasons'] as const).filter((f) => f in patch)
  await recordSpecsEvent(tx, env.events, {
    projectId: spec.projectId,
    verb: 'specs.approval_policy.changed',
    objectType: 'approval',
    objectId: specId,
    specId,
    eventType: 'approval.changed',
    ...eventActor(actor),
    data: { specId, fields: [...fields], approverRoles: [...policy.approverRoles], approvers: policy.approvers.length, required: policy.required, withdrawn },
    meta: actor.meta,
  })
  return policy
}

// ---- review requests ----

/**
 * Editors and up ask people who may approve the current phase to review it (step 7). One request per phase in 10
 * minutes (429 `rate_limited` with `Retry-After`); 400 when a person named may not approve it.
 */
export async function requestReviewOf(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, userIds: readonly string[]): Promise<SpecReviewRequest> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const spec = await lockSpec(tx, specId)
      await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
      const role = await roleOn(tx, actor, spec.projectId)
      if (!role || RANK[role] < RANK.editor) throw new ApiError('forbidden', 'Editors, admins and owners can ask for review.')
      requireCurrent(spec.workflow, phase, new Date(env.now()).toISOString())
      const doc = await phaseDocument(tx, specId, phase, false)
      if (!doc) throw new ApiError('not_found', 'The spec has no document for this phase.')
      const approvers = new Set(await approversOf(tx, spec.projectId, spec.approvalPolicy))
      const notApprovers = userIds.filter((id) => !approvers.has(id))
      if (notApprovers.length > 0) throw new ApiError('validation_failed', 'Each person asked must be able to approve this phase.', { details: [{ path: 'userIds', message: 'names people who may not approve this phase', userIds: notApprovers }] })
      const now = env.now()
      const [last] = await tx.named('specs.approvals.last_request')<{ createdAt: Date }>`
        select created_at as "createdAt" from spec_review_requests where org_id = ${tx.orgId} and spec_id = ${specId} and phase = ${phase} order by created_at desc limit 1`
      if (last && now - new Date(last.createdAt).getTime() < REVIEW_REQUEST_WINDOW_MS) {
        const retryAfter = Math.max(1, Math.ceil((new Date(last.createdAt).getTime() + REVIEW_REQUEST_WINDOW_MS - now) / 1000))
        throw new ApiError('rate_limited', 'Review of this phase was asked for less than 10 minutes ago.', { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
      }
      const id = Bun.randomUUIDv7()
      const at = new Date(now)
      await tx.named('specs.approvals.request_insert')`
        insert into spec_review_requests (id, org_id, project_id, spec_id, phase, requested_by, requested_of, created_at)
        values (${id}, ${tx.orgId}, ${spec.projectId}, ${specId}, ${phase}, ${actor.userId}, ${uuidArray(userIds)}::uuid[], ${at})`
      await recordSpecsEvent(tx, env.events, {
        projectId: spec.projectId,
        verb: 'specs.phase.review_requested',
        objectType: 'approval',
        objectId: specId,
        specId,
        documentId: doc.id,
        eventType: 'approval.changed',
        ...eventActor(actor),
        data: { specId, phase, requestId: id, recipients: userIds.length },
        meta: actor.meta,
      })
      const window = Math.floor(now / REVIEW_REQUEST_WINDOW_MS)
      await notifyPhase(env, tx, 'specs.review.requested', spec, phase, doc.id, actor, userIds, `review:${specId}:${phase}:${window}`)
      return (await readRequests(tx, specId, { id }))[0] as SpecReviewRequest
    },
    { userId: actor.userId, name: 'specs.approvals.request_review' },
  )
}

async function readRequests(tx: OrgTx, specId: string, filter: { id?: string; open?: boolean } = {}, limit = 200): Promise<SpecReviewRequest[]> {
  const rows = await tx.named('specs.approvals.requests')<{ id: string; phase: SpecPhase; requestedBy: string | null; requestedByName: string | null; requestedOf: string; createdAt: Date; closedAt: Date | null }>`
    select r.id, r.phase, r.requested_by::text as "requestedBy", u.display_name as "requestedByName", r.requested_of::text as "requestedOf", r.created_at as "createdAt", r.closed_at as "closedAt"
    from spec_review_requests r left join users u on u.id = r.requested_by
    where r.org_id = ${tx.orgId} and r.spec_id = ${specId}
      and (${filter.id ?? null}::uuid is null or r.id = ${filter.id ?? null}::uuid)
      and (${filter.open ?? false} = false or r.closed_at is null)
    order by r.created_at desc, r.id desc limit ${limit}`
  const ids = [...new Set(rows.flatMap((r) => parseUuidArray(r.requestedOf)))]
  const names = new Map<string, string | null>()
  if (ids.length > 0) {
    const people = await tx.named('specs.approvals.names')<{ id: string; displayName: string | null }>`select id::text as id, display_name as "displayName" from users where id = any(${uuidArray(ids)}::uuid[])`
    for (const p of people) names.set(p.id, p.displayName)
  }
  return rows.map((r) => ({
    id: r.id,
    phase: r.phase,
    requestedBy: r.requestedBy,
    requestedByName: r.requestedByName ? r.requestedByName.slice(0, 200) : null,
    requestedOf: parseUuidArray(r.requestedOf).map((userId) => ({ userId, displayName: names.get(userId)?.slice(0, 200) ?? null })),
    createdAt: (iso(r.createdAt) as string),
    closedAt: iso(r.closedAt),
  }))
}

/** `{a,b}` (a uuid[] as text) → ids. */
function parseUuidArray(text: string | string[]): string[] {
  if (Array.isArray(text)) return text
  return text.replace(/^\{|\}$/g, '').split(',').filter(Boolean)
}

type PhaseNotice = 'specs.review.requested' | 'specs.phase.approved' | 'specs.phase.reopened'

async function notifyPhase(env: ApprovalsEnv, tx: OrgTx, type: PhaseNotice, spec: SpecLocked, phase: SpecPhase, documentId: string, actor: SpecsActor, recipients: readonly string[], dedupeKey: string): Promise<void> {
  if (!env.notifier) return
  const ids = [...new Set(recipients)].filter((id) => id !== actor.userId)
  if (ids.length === 0) return
  const [project] = await tx.named('specs.approvals.project_key')<{ key: string }>`select key from spec_projects where id = ${spec.projectId} and org_id = ${tx.orgId}`
  const [who] = await tx.named('specs.approvals.user_name')<{ displayName: string | null }>`select display_name as "displayName" from users where id = ${actor.userId}`
  if (!project) return
  await env.notifier.notify(tx, {
    type,
    orgId: tx.orgId,
    recipients: ids,
    payload: { projectKey: project.key, specSlug: spec.slug, documentKind: phase, documentId, actorName: who?.displayName ? who.displayName.slice(0, 200) : null },
    actorId: actor.userId,
    dedupeKey,
  })
}

// ---- reads ----

/** The spec's approvals for the workflow bar and the Approvals panel (the caller's transaction). */
export async function readApprovals(tx: OrgTx, actor: SpecsActor, specId: string): Promise<SpecApprovals> {
  const spec = await lockSpec(tx, specId, { forUpdate: false })
  const workflow = spec.workflow
  const gated = isGatedFlow(workflow.flow)
  const cur = currentPhase(workflow)
  const role = await roleOn(tx, actor, spec.projectId)
  const canApprove = sourceMayApprove(actor) && roleMayApprove(spec.approvalPolicy, actor.userId, role)
  const canReopen = sourceMayApprove(actor) && roleMayReopen(spec.approvalPolicy, actor.userId, role)
  const open = await openApprovals(tx, specId)
  const openRequests = await readRequests(tx, specId, { open: true })
  const docs = await tx.named('specs.approvals.documents')<{ id: string; kind: string; name: string | null; revision: number }>`
    select id, kind, name, revision::float8 as revision from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and deleted_at is null order by lower(name)`
  // what the Approve dialog shows of each document: its pending suggestions and open comment threads
  const counts = await tx.named('specs.approvals.blocking_counts')<{ documentId: string; suggestions: number; comments: number }>`
    select d.id::text as "documentId",
      (select count(*)::int from spec_suggestions s where s.org_id = d.org_id and s.document_id = d.id and s.status = 'pending') as suggestions,
      (select count(*)::int from spec_comment_threads c where c.org_id = d.org_id and c.document_id = d.id and c.status = 'open') as comments
    from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.deleted_at is null`
  const phases = gated
    ? (flowPhases(workflow.flow) as SpecPhase[]).map((phase) => {
        const approvals = open.filter((a) => a.phase === phase).map(approvalJson)
        const approvedAt = workflow.approvals[phase]?.approvedAt ?? null
        const state = approvedAt ? ('approved' as const) : phase === cur ? ('current' as const) : ('waiting' as const)
        const approvedByMe = approvals.some((a) => a.userId === actor.userId)
        const doc = docs.find((d) => d.kind === phase)
        const count = doc ? counts.find((c) => c.documentId === doc.id) : undefined
        return {
          phase,
          state,
          approvedAt,
          documentId: doc?.id ?? null,
          approvals,
          reviewRequests: openRequests.filter((r) => r.phase === phase),
          mayApprove: state === 'current' && canApprove && !approvedByMe,
          mayReopen: canReopen && (state === 'approved' || approvals.length > 0),
          approvedByMe,
          mayFinish: state === 'current' && canApprove && approvals.length > 0 && approvals.length >= spec.approvalPolicy.required,
          revision: doc ? doc.revision : null,
          pendingSuggestions: count?.suggestions ?? 0,
          openComments: count?.comments ?? 0,
          ...(phase === 'design' && docs.some((d) => d.kind === 'contract')
            ? {
                contracts: docs
                  .filter((d) => d.kind === 'contract')
                  .map((d) => {
                    const own = counts.find((c) => c.documentId === d.id)
                    return { documentId: d.id, name: d.name ?? '', revision: d.revision, pendingSuggestions: own?.suggestions ?? 0, openComments: own?.comments ?? 0 }
                  }),
              }
            : {}),
        }
      })
    : []
  const historyApprovals = await tx.named('specs.approvals.history')<ApprovalRow>`
    select ${APPROVAL_COLUMNS(tx)} from spec_phase_approvals a left join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and a.spec_id = ${specId} order by a.created_at desc, a.id desc limit 200`
  const people = await approverPeopleOf(tx, spec.projectId, spec.approvalPolicy)
  const reopens = await tx.named('specs.approvals.reopens')<{ id: string; phase: SpecPhase; reopenedBy: string | null; reopenedByName: string | null; source: SpecPhaseReopen['source']; cause: 'person' | 'suggestion'; reason: string | null; phases: string | string[]; createdAt: Date }>`
    select r.id, r.phase, r.reopened_by::text as "reopenedBy", u.display_name as "reopenedByName", r.source, r.cause, r.reason, r.phases::text as phases, r.created_at as "createdAt"
    from spec_phase_reopens r left join users u on u.id = r.reopened_by
    where r.org_id = ${tx.orgId} and r.spec_id = ${specId} order by r.created_at desc, r.id desc limit 200`
  return {
    specId,
    gated,
    policy: spec.approvalPolicy,
    workflow: workflow as SpecApprovals['workflow'],
    currentPhase: (cur as SpecPhase | null) ?? null,
    phases,
    mayManagePolicy: actor.source === 'person' && (role === 'owner' || role === 'admin'),
    mayRequestReview: !!role && RANK[role] >= RANK.editor,
    approverCount: people.length,
    approvers: people.sort((x, y) => (x.displayName ?? '\uffff').localeCompare(y.displayName ?? '\uffff') || x.userId.localeCompare(y.userId)).slice(0, 500),
    history: {
      approvals: historyApprovals.map(approvalJson),
      reopens: reopens.map((r) => ({
        id: r.id,
        phase: r.phase,
        reopenedBy: r.reopenedBy,
        reopenedByName: r.reopenedByName ? r.reopenedByName.slice(0, 200) : null,
        source: r.source,
        cause: r.cause,
        reason: r.reason,
        phases: parseUuidArray(r.phases) as SpecPhase[],
        createdAt: iso(r.createdAt) as string,
      })),
      reviewRequests: await readRequests(tx, specId),
    },
  }
}

// ---- start ----

/**
 * main.ts: registers SPC-04's check for decisions on an approved document and the organisation removal hook (an
 * approver who leaves the organisation loses their open approvals). Returns a function that removes both (tests).
 */
export function startApprovals(env: ApprovalsEnv): () => void {
  const offCheck = registerLockedDecisionCheck(lockedDecisionCheck(env))
  const eventsOf = (audit: SpecsEventContext['audit']): SpecsEventContext => ({ audit, ...(env.events.onActivityJob ? { onActivityJob: env.events.onActivityJob } : {}) })
  const offRemoved = registerOnMemberRemoved('specs.approvals', async (tx, e) => {
    await withdrawStaleApprovals(tx, eventsOf(e.audit), { userId: e.userId }, e.at)
    // a person who left is no longer named in any policy or review request of the organisation (a request of only
    // them goes)
    await tx.named('specs.approvals.policy_forget')`
      update specs set approval_policy = jsonb_set(approval_policy, '{approvers}', (approval_policy -> 'approvers') - ${e.userId}::text)
      where org_id = ${tx.orgId} and jsonb_exists(approval_policy -> 'approvers', ${e.userId}::text)`
    await tx.named('specs.approvals.requests_forget')`
      update spec_review_requests set requested_of = array_remove(requested_of, ${e.userId}::uuid)
      where org_id = ${tx.orgId} and ${e.userId}::uuid = any(requested_of) and cardinality(requested_of) > 1`
    await tx.named('specs.approvals.requests_forget_only')`
      delete from spec_review_requests where org_id = ${tx.orgId} and requested_of = array[${e.userId}::uuid]`
  })
  // an organisation admin demoted, or an owner: their effective role on projects without a role of their own drops
  const offRoleChanged = registerOnMemberRoleChanged('specs.approvals', async (tx, e) => {
    await withdrawStaleApprovals(tx, eventsOf(e.audit), { userId: e.userId }, e.at)
  })
  return () => {
    offCheck()
    offRemoved()
    offRoleChanged()
  }
}

// ---- routes ----

type R = typeof SPECS_APPROVAL_ROUTES

function approvalActorOf(ctx: RequestContext): SpecsChangeActor {
  return actorOf(ctx)
}

export function approvalHandlers(deps: AppDeps): Handlers<R> {
  const env = () => approvalsEnv(deps)
  return {
    'specs.approvals.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const out = await readApprovals(orgScope(ctx).tx, approvalActorOf(ctx), params.specId)
        return out
      },
    },

    'specs.approvals.updatePolicy': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const patch = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) as PolicyPatch
        return updatePolicyOf(env(), orgScope(ctx).tx, approvalActorOf(ctx), params.specId, patch)
      },
    },

    'specs.phases.approve': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return approvePhaseOf(env(), approvalActorOf(ctx), params.orgId, params.specId, params.phase, { revision: body.revision, note: body.note, contracts: body.contracts })
      },
    },

    'specs.phases.withdrawApproval': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        return withdrawApprovalOf(env(), approvalActorOf(ctx), params.orgId, params.specId, params.phase)
      },
    },

    'specs.phases.finish': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        return finishPhaseOf(env(), approvalActorOf(ctx), params.orgId, params.specId, params.phase)
      },
    },

    'specs.phases.reopen': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return reopenPhaseOf(env(), approvalActorOf(ctx), params.orgId, params.specId, params.phase, body.reason.trim())
      },
    },

    'specs.phases.requestReview': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const out = await requestReviewOf(env(), approvalActorOf(ctx), params.orgId, params.specId, params.phase, body.userIds)
        return out
      },
    },
  }
}
