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
 *   `stale_revision`, unless everything since is their own: `onlyChangedBySince`), then stores the approval. When the open approvals reach `required`, `workflow =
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
 * - On an approved document SPC-04 asks `canDecideOnLocked` (registered by `startApprovals`): accepting reopens the
 *   phase in the check's own transaction, which commits before the decision, for a person who may reopen it; anyone
 *   else gets 403. Rejecting leaves the approved text as it is and reopens nothing.
 *
 * - Steps (SGN-1; the pure rules are @nexgile/spec-model's `approval-steps`): a policy, or one phase of it, may have
 *   ordered groups. `standingOf` reads where a phase is: an approval counts in the step it was given in, and only while
 *   the text is the one it approved (by the versions' hashes), unless the policy says `keep`. Only people of an open
 *   step approve (409 `step_not_open`); the people of a step that opens are told once (`specs.phase.step_opened`). A
 *   changed policy keeps the approvals that still fit (`refitApprovals`) and answers which it dropped. A step may send
 *   the phase back (`sendBackPhaseOf`): the reason is a comment on the document. A phase without steps is one step of
 *   the policy's own roles, people and number, and behaves as before SGN-1.
 *
 * - Deputies (SGN-8, `deputies/`): while somebody stands in for a person, both may act in the person's steps: approve,
 *   withdraw, send back, finish, reopen. The row says both, "Dana for Kim" (`user_id`, `for_user_id`). Who stands in for
 *   whom is read in the transaction of the action, at its moment (`actingOf`), so nothing has to end a right. The deputy
 *   needs the role that approving needs there (`deputyMayApprove`); their own right comes first, and an approval takes
 *   the turn of both. What a deputy gave stays after their last day, while the person and they would still have the roles.
 *
 * - DSI-1: a spec's API contracts belong to its Design phase (`contracts/approval.ts`). Approving it compares each with
 *   its last approved version, writes an `approval` version of each beside the document's, and stores the breaking
 *   changes and the reasons given with the approval; a contract at another revision than the one compared is 409
 *   `stale_revision`. The approved phase locks them (`approved_version_id` is what the next approval compares with),
 *   reopening it unlocks them. With steps, a contract that changed, came or went since an approval is a changed text.
 *
 * - SGN-11, signatures (`signatures/`): a policy with `signature` takes an approval only with one, given by a person who
 *   signed in again for it; everything else about approving stays. `rehearse` runs every check and writes nothing. What the
 *   policy does not ask a signature of (Finish, withdraw, reopen, send back) stays without one. An import approves nothing
 *   there, and a policy that starts to ask keeps only signed approvals.
 *
 * Activity and audit: `specs.phase.approval_added|approved|approval_withdrawn|reopened|review_requested|sent_back` and
 * `specs.approval_policy.changed`, with ids, phases, codes and counts; never a note or a reason.
 */
import type { Db, OrgTx, SqlFragment } from '@nexgile/db'
import { APPROVAL_LIMITS, type ApprovalCandidates, type ApprovalPolicy, ApprovalPolicy as ApprovalPolicySchema, type ApprovalPolicyResult, type ApprovalStepRules, ApprovalStepRules as ApprovalStepRulesSchema, type ApproveContract, type ApprovedContract, type ApproverRole, changeRequestKey, DEFAULT_APPROVAL_POLICY, type EarlierApprovals, type GuestApprovalState, type MemberStanding, type PhaseApprovalRule, type ReopenPhaseBody, type SignatureRule, type SpecApprovals, type SpecPhase, type SpecPhaseApproval, type SpecPhaseApprovalResult, type SpecPhaseReopen, type SpecPhaseSendBack, type SpecPhaseSendBackResult, type SpecReviewRequest, type SPECS_APPROVAL_ROUTES, SPECS_APPROVE_SCOPE, type UpdateApprovalPolicyBody, type WithdrawReason } from '@nexgile/platform-client'
import {
  approvalProgress,
  DEFAULT_STEP_ID,
  hasSteps,
  isApprovalOf,
  openStepNames,
  refitApprovals,
  requiredInAll,
  shortSteps,
  stepsOfPhase,
  turnToApprove,
  type ApprovalProgress,
  type ApprovalStepRule,
  type ApprovalTurn,
  type GivenApproval,
} from '@nexgile/spec-model/approval-steps'
import { approvePhase, currentPhase, flowPhases, isGatedFlow, isPhaseApproved, parseWorkflowState, reopenPhase, SpecGateError, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { orgScope } from '../authz/authorize.ts'
import { guestDocument, type GuestDocument } from '../authz/guest.ts'
import { standingOfEveryRow } from '../authz/own-roles.ts'
import type { FlagKey } from '../flags/registry.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { requireFieldsUnchanged } from '../http/unchanged.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import type { NotificationPayload } from '../notifications/catalogue.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../notifications/producers.ts'
import type { Logger } from '../observability/logger.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import { registerOnMemberRemoved, registerOnMemberRoleChanged, registerOnRightsLost } from '../modules/orgs/hooks.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from './activity.ts'
import {
  APPROVAL_STEPS_FLAG,
  basePolicyOf,
  namedInPolicy,
  patchedPolicy,
  POLICY_FIELDS,
  policyOf,
  requireOrgMembers,
  requireReadableStepNames,
  requireSignatureFlag,
  requireStepsFlag,
  stepRulesOf,
  withoutPerson,
  type PolicyPatch,
} from './approval-policy.ts'
import { forgetPersonInTemplates, newSpecPolicy } from './approval-templates.ts'
import { approverOf, belongsTo, deputyMayApprove, deputyNeeds, ROLE_RANK, roleMayApprove, sourceMayApprove, type Acting, type ApprovingRole, type Who } from './approver-rules.ts'
import { combineRoles, effectiveAccess, findLiveProject, readOnlyRow, runsProject, type SpecsActor, type SpecsCheck, specsCheckOf, type SpecsRole } from './authz.ts'
import { onlyChangedBySince } from './collab/authors.ts'
import { offDocumentMaterialized, onDocumentMaterialized, runMaterializedHandlers, type DocumentMaterialized } from './collab/materialize.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { writeDocumentVersion } from './collab/versions.ts'
import { checkBody, checkCommentRate, commentsEnv, insertThread, type CommentsEnv } from './comments.ts'
import { finishRequestsOf, warrantOfReopen, warrantOfSuggestions, type Warrant } from './change-requests/gate.ts'
import { approvedPlan, plansForApproval, requirePlans, type PlansOfSpec } from './api-callers/spec.ts'
import { API_CALLERS_FLAG } from './api-callers/store.ts'
import { approvedContracts, contractsForApproval, lockContracts } from './contracts/approval.ts'
import type { ContractsEnv } from './contracts/compare.ts'
import { deciderName } from './decider-names.ts'
import { endDeputiesOfLeaver } from './deputies/service.ts'
import { deputiesAt, deputiesOf, deputiesToTell, standsInFor, type DeputiesAt } from './deputies/store.ts'
import { guestApprovers, guestPhases, guestSigner } from './guests/approvers.ts'
import { actorOf, OWN_AUDIT, READS, specResource, WRITES } from './http.ts'
import { isLookedAt, keepWith, requireLookedAt } from './impact/approval.ts'
import { IMPACT_FLAG } from './impact/job.ts'
import { readImpact, unreadRepositories, type ImpactRead } from './impact/read.ts'
import { reportsOf, type DoneReport } from './impact/store.ts'
import { ODDITIES_FLAG } from './open-points/oddities.ts'
import { OPEN_POINTS_FLAG } from './open-points/service.ts'
import { openPointsOfSpec } from './open-points/store.ts'
import { rehearsalState } from './rehearsals.ts'
import { registerReleaseGuard } from './releases/store.ts'
import { keepSignedRelease } from './signatures/keep.ts'
import { claimRequest, requireMeaning, type SigningNow } from './signatures/requests.ts'
import { printedNameOf, writeSignature } from './signatures/store.ts'
import { repoSyncHost } from './repo-sync/hosts.ts'
import { draftSourcesOf, type RestsOn } from './requirement-sources.ts'
import { changedSourcesOf } from './source-changes/rows.ts'
import { coverageOn, missingInSpec } from './source-coverage.ts'
import { isStarterText, type FirstText } from './starter-text.ts'
import { lockProjectsOf, type SpecsChangeActor } from './store.ts'
import { registerLockedDecisionCheck, type LockedDecisionCheck } from './suggestions.ts'
import { notifyReworded } from './work-items/notify.ts'
import { compareNames, nameOrder } from '../text-search/name-order.ts'

/** Step 10: approve, withdraw, Finish and reopen, 30 a minute per person (each route its own count). */
export const APPROVAL_CALLS: RateLimitRule = { key: 'user', limit: APPROVAL_LIMITS.perMinute, windowSeconds: 60 }
/** One review request per phase in this window. */
export const REVIEW_REQUEST_WINDOW_MS = APPROVAL_LIMITS.reviewRequestMinutes * 60_000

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
  /** IMP-4: reads the file of a repository that a contract was taken from; such a contract is compared with nothing without it (tests). */
  contractHost?: ContractsEnv['host']
  /** IMP-1: the repositories of an impact report whose code a person cannot open; none without it (tests). */
  codeNotRead?: (who: { orgId: string; userId: string }, report: DoneReport) => Promise<Set<string>>
  /** OPS-16's switches; every one is on without it (tests). */
  flagEnabled?: (key: FlagKey, ctx: { orgId: string; userId?: string }) => boolean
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
    contractHost: repoSyncHost(deps, 'repository_read'),
    codeNotRead: (who, report) => unreadRepositories(deps, who, report),
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
  }
}

// ---- the policy ----

/** Whether a deputy may approve in any step of `phase` for `person` (its turn aside). Pure. */
export function deputyMayApprovePhase(policy: ApprovalPolicy, phase: SpecPhase, person: { userId: string; role: SpecsRole | null }, role: SpecsRole | null): boolean {
  return stepsOfPhase(policy, phase).some((step) => deputyMayApprove(step, person, role))
}

/** Whether a person may approve in any step of `phase` (its turn aside). Pure. */
export function roleMayApprovePhase(policy: ApprovalPolicy, phase: SpecPhase, userId: string, role: ApprovingRole | null): boolean {
  return stepsOfPhase(policy, phase).some((step) => roleMayApprove(step, userId, role))
}

/** `mayReopen`'s rule for a role: owners and admins, and anyone who may approve. Pure. */
export function roleMayReopen(policy: ApprovalPolicy, userId: string, role: SpecsRole | null, phase?: SpecPhase): boolean {
  if (runsProject(role)) return true
  return phase ? roleMayApprovePhase(policy, phase, userId, role) : roleMayApprove(policy, userId, role)
}

export interface SpecPolicyRef {
  id: string
  projectId: string
  approvalPolicy: ApprovalPolicy
}

async function roleOn(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, projectId: string): Promise<SpecsRole | null> {
  const project = await findLiveProject(tx, projectId)
  const access = project ? await effectiveAccess(tx, actor, project) : null
  // a guest's role on the whole project neither approves, nor asks for it, nor opens a phase again (SGN-10)
  return access?.guest ? null : (access?.role ?? null)
}

/** Who somebody is for an approval of `phase`: their project role, or a guest who was invited to approve its document. */
async function approvingRoleOn(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, spec: Pick<SpecPolicyRef, 'id' | 'projectId'>, phase: SpecPhase): Promise<ApprovingRole | null> {
  const project = await findLiveProject(tx, spec.projectId)
  const access = project ? await effectiveAccess(tx, actor, project) : null
  // SGN-10: a guest's role on the whole project does not approve, nor does it stand in the way of the spec they were given to approve beside it
  if (access?.role && !access.guest) return access.role
  const guests = await guestApprovers(tx, spec.id, actor.userId)
  return guests.some((g) => g.phases.has(phase)) ? 'guest' : null
}

/** Somebody with their role on a project and whom they stand in for there. `at`: the moment, or null for their own right alone (deputies are switched off, or the actor is a guest). */
export async function actingOn(tx: OrgTx, { userId, role }: Pick<Acting, 'userId' | 'role'>, projectId: string, at: DeputiesAt): Promise<Acting> {
  const people = role && role !== 'guest' ? await standsInFor(tx, userId, projectId, at) : []
  const standing: Acting['standsInFor'] = []
  for (const p of people) standing.push({ ...p, role: await roleOn(tx, p, projectId) })
  return { userId, role, standsInFor: standing }
}

const actingOf = async (tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, spec: Pick<SpecPolicyRef, 'id' | 'projectId'>, phase: SpecPhase, at: DeputiesAt): Promise<Acting> =>
  actingOn(tx, { userId: actor.userId, role: await approvingRoleOn(tx, actor, spec, phase) }, spec.projectId, at)

/** Whom somebody acts for in one of `steps`: null for themselves (their own right comes first), else the first they stand in for. */
function actsFor(acting: Acting, steps: readonly Who[]): string | null {
  const { mayApprove, standsInFor } = approverOf(acting)
  if (steps.some(mayApprove)) return null
  return standsInFor.find((p) => steps.some(p.mayApprove))?.userId ?? null
}

/** An approval somebody may take back: theirs, one they gave for whom they stand in for still, and one their deputy gave for them. */
const mayTakeBack = (acting: Acting) => (a: Pick<ApprovalRow, 'userId' | 'forUserId' | 'asDeputy'>) =>
  a.forUserId === acting.userId || (a.userId === acting.userId && (!a.asDeputy || acting.standsInFor.some((p) => p.userId === a.forUserId)))

/** Step 2: whether `actor` may approve `phase` of `spec` now (the phase is not checked against the flow here), by their own right. */
export async function mayApprove(tx: OrgTx, actor: SpecsActor, spec: SpecPolicyRef, phase: SpecPhase): Promise<boolean> {
  if (!sourceMayApprove(actor)) return false
  return roleMayApprovePhase(spec.approvalPolicy, phase, actor.userId, await approvingRoleOn(tx, actor, spec, phase))
}

/** Owners, admins and people who may approve the phase, and who stands in for one of those: null for nobody of them. */
async function reopener(tx: OrgTx, actor: SpecsActor, spec: SpecPolicyRef, phase: SpecPhase, at: DeputiesAt): Promise<{ forUserId: string | null } | null> {
  if (!sourceMayApprove(actor)) return null
  if (roleMayReopen(spec.approvalPolicy, actor.userId, await roleOn(tx, actor, spec.projectId), phase)) return { forUserId: null }
  const forUserId = actsFor(await actingOf(tx, actor, spec, phase, at), stepsOfPhase(spec.approvalPolicy, phase))
  return forUserId ? { forUserId } : null
}

/** Whether the actor may reopen an approved phase: with `at`, also for somebody they stand in for (SGN-8). */
export const mayReopen = async (tx: OrgTx, actor: SpecsActor, spec: SpecPolicyRef, phase: SpecPhase, at: DeputiesAt): Promise<boolean> => (await reopener(tx, actor, spec, phase, at)) !== null

export interface ProjectPerson {
  userId: string
  displayName: string | null
  role: SpecsRole
}

/** Everyone with a role on the project, by their effective role, with their names. */
export async function projectPeople(tx: OrgTx, projectId: string): Promise<ProjectPerson[]> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return []
  const rows = await tx.named('specs.approvals.people')<{ userId: string; displayName: string | null; who: MemberStanding; projectRole: SpecsRole | null }>`
    select m.user_id::text as "userId", u.display_name as "displayName", ${standingOfEveryRow(tx)} as who, pm.role as "projectRole"
    from memberships m
    join organizations o on o.id = m.org_id
    left join users u on u.id = m.user_id
    left join spec_project_members pm on pm.project_id = ${projectId} and pm.user_id = m.user_id
    where m.org_id = ${tx.orgId} and o.deleted_at is null and u.deleted_at is null`
  return rows.flatMap((r) => {
    const role = combineRoles(r.who, r.projectRole, project.visibility)
    return role ? [{ userId: r.userId, displayName: r.displayName ? r.displayName.slice(0, 200) : null, role }] : []
  })
}

/** Someone who can count for an approval: a person of the project, or a guest of the spec with the phases they may approve. */
interface Approver extends Pick<ProjectPerson, 'userId' | 'displayName'> {
  role: ApprovingRole
  guest?: { domain: string; phases: ReadonlySet<SpecPhase> }
}

/** Everyone with a role on the spec's project, and the guests who may approve a phase of the spec (SGN-2). */
async function approversOf(tx: OrgTx, spec: Pick<SpecPolicyRef, 'id' | 'projectId'>): Promise<Approver[]> {
  const people = await projectPeople(tx, spec.projectId)
  const guests = await guestApprovers(tx, spec.id)
  return [...people, ...guests.map((g): Approver => ({ userId: g.userId, displayName: g.displayName, role: 'guest', guest: { domain: g.domain, phases: g.phases } }))]
}

/** The people of the project, and those of the spec's guests who may approve `phase`. */
const forPhase = (people: readonly Approver[], phase: SpecPhase): Approver[] => people.filter((p) => !p.guest || p.guest.phases.has(phase))

/** The people who may approve in any of `steps`. */
function peopleOfSteps(people: readonly Approver[], steps: readonly Who[]): Approver[] {
  return people.filter((p) => steps.some((step) => roleMayApprove(step, p.userId, p.role)))
}
/** TRC-2: the people of the project who may approve `phase`, in any of its steps. Guests are not among them. */
export async function phaseApprovers(tx: OrgTx, spec: Pick<SpecPolicyRef, 'projectId' | 'approvalPolicy'>, phase: SpecPhase): Promise<string[]> {
  return peopleOfSteps(await projectPeople(tx, spec.projectId), stepsOfPhase(spec.approvalPolicy, phase)).map((p) => p.userId)
}

const idsOf = (people: readonly Approver[]) => (step: Who) => people.filter((p) => roleMayApprove(step, p.userId, p.role)).map((p) => p.userId)

// ---- rows ----

interface SpecLocked {
  id: string
  projectId: string
  slug: string
  createdBy: string | null
  workflow: SpecWorkflowState
  approvalPolicy: ApprovalPolicy
}

interface SpecRow {
  id: string
  projectId: string
  slug: string
  createdBy: string | null
  workflow: unknown
  approvalPolicy: unknown
  approvalSteps: unknown
  deleted: boolean
}

const SPEC_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", slug, created_by as "createdBy", workflow, approval_policy as "approvalPolicy", approval_steps as "approvalSteps", deleted_at is not null as deleted`

function specOf(row: SpecRow): SpecLocked {
  const workflow = parseWorkflowState(row.workflow)
  if (!workflow) throw new Error(`specs: the workflow of spec ${row.id} does not parse`)
  return { id: row.id, projectId: row.projectId, slug: row.slug, createdBy: row.createdBy, workflow, approvalPolicy: policyOf(row.approvalPolicy, row.approvalSteps) }
}

/** The live spec, its row locked (`for no key update`), or 404. */
async function lockSpec(tx: OrgTx, specId: string, opts: { forUpdate: boolean } = { forUpdate: true }): Promise<SpecLocked> {
  const rows = opts.forUpdate
    ? await tx.named('specs.approvals.spec_lock')<SpecRow>`select ${SPEC_COLUMNS(tx)} from specs where id = ${specId} and org_id = ${tx.orgId} for no key update`
    : await tx.named('specs.approvals.spec')<SpecRow>`select ${SPEC_COLUMNS(tx)} from specs where id = ${specId} and org_id = ${tx.orgId}`
  const row = rows[0]
  if (!row || row.deleted) throw new ApiError('not_found')
  return specOf(row)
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
  specId: string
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
  stepId: string
  stepName: string | null
  /** DSI-1: `{ items }`, on an approval of the Design phase of a spec with API contracts. */
  contracts: { items: ApprovedContract[] } | null
  /** SGN-2: the mail domain of a guest who gave it, and the name they signed with. */
  guestDomain: string | null
  signedName: string | null
  /** SGN-8: given for this person by their deputy; `asDeputy` stays when that person's account is gone. */
  forUserId: string | null
  forName: string | null
  asDeputy: boolean
  /** IMP-1: the impact report it was given with, for a phase approved while the spec had one. */
  impact: NonNullable<SpecPhaseApproval['impact']> | null
  /** SGN-11: with the names it prints. */
  signature: (NonNullable<SpecPhaseApproval['signature']> & { printedName: string; signedFor: string | null }) | null
  /** The phase's document, or an API contract of its Design phase, is not the text the approval was given for (by hash). */
  textChanged: boolean
}

/** DSI-1: whether the spec's API contracts are not the texts approval `a` was given for: one changed, came or went. */
const contractsChanged = (tx: OrgTx) => tx.fragment`(
  exists (
    select 1 from spec_documents c
    where c.org_id = a.org_id and c.spec_id = a.spec_id and c.kind = 'contract' and c.deleted_at is null and not exists (
      select 1 from jsonb_array_elements(coalesce(a.contracts->'items', '[]'::jsonb)) i
      join spec_document_versions cv on cv.org_id = a.org_id and cv.id = (i->>'versionId')::uuid
      where cv.document_id = c.id and cv.markdown_sha256 is not distinct from c.markdown_sha256))
  or exists (
    select 1 from jsonb_array_elements(coalesce(a.contracts->'items', '[]'::jsonb)) i
    where not exists (
      select 1 from spec_documents c
      where c.org_id = a.org_id and c.id = (i->>'documentId')::uuid and c.spec_id = a.spec_id and c.kind = 'contract' and c.deleted_at is null)))`

/** Whether the texts of approval `a`'s phase are not the ones it was given for, compared by hash. */
export const approvedTextChanged = (tx: OrgTx) => tx.fragment`(
  coalesce((select v.markdown_sha256 is distinct from d.markdown_sha256 from spec_document_versions v
    join spec_documents d on d.org_id = v.org_id and d.id = v.document_id where v.id = a.version_id and v.org_id = a.org_id), false)
    or (a.phase = 'design' and ${contractsChanged(tx)}))`

const APPROVAL_COLUMNS = (tx: OrgTx) => tx.fragment`
  a.step_id as "stepId", a.step_name as "stepName",
  ${approvedTextChanged(tx)} as "textChanged",
  a.id, a.spec_id::text as "specId", a.phase, a.user_id::text as "userId", ${deciderName(tx, tx.fragment`u.display_name`, tx.fragment`a.user_id`)} as "displayName", a.source, a.version_id::text as "versionId", a.revision::float8 as revision,
  a.note, a.created_at as "createdAt", a.withdrawn_at as "withdrawnAt", a.withdrawn_by::text as "withdrawnBy", a.withdraw_reason as "withdrawReason", a.contracts,
  a.guest_domain as "guestDomain", a.signed_name as "signedName",
  a.for_user_id::text as "forUserId", ${deciderName(tx, tx.fragment`(select f.display_name from users f where f.id = a.for_user_id)`, tx.fragment`a.for_user_id`)} as "forName", a.as_deputy as "asDeputy",
  (select jsonb_build_object('open', k.open_entries, 'isOld', k.old is not null) from spec_impact_approvals k where k.org_id = a.org_id and k.approval_id = a.id) as impact,
  (select jsonb_build_object('id', g.id, 'meaning', g.meaning, 'signedLocal', g.signed_local, 'timeZone', g.time_zone, 'method', g.method, 'sha256', g.text_sha256, 'printedName', g.printed_name, 'signedFor', g.signed_for)
    from approval_signatures g where g.org_id = a.org_id and g.approval_id = a.id) as signature`

async function openApprovals(tx: OrgTx, specId: string, phase?: SpecPhase): Promise<ApprovalRow[]> {
  return tx.named('specs.approvals.open')<ApprovalRow>`
    select ${APPROVAL_COLUMNS(tx)} from spec_phase_approvals a left join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and a.spec_id = ${specId} and a.withdrawn_at is null and (${phase ?? null}::text is null or a.phase = ${phase ?? null}::text)
    order by a.created_at, a.id`
}

/** Whose approval a row is: who gave it, and whom they gave it for (SGN-8). */
const peopleOfApproval = (a: Pick<GivenApproval, 'userId' | 'forUserId'>): string[] => [a.userId, a.forUserId].filter((id): id is string => !!id)

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)

export function approvalJson(a: ApprovalRow, opts: { outdated?: boolean; earlierText?: boolean } = {}): SpecPhaseApproval {
  return {
    id: a.id,
    phase: a.phase,
    userId: a.userId,
    // a guest's approval and a signature keep the name they were signed with, whatever becomes of the account
    displayName: (a.signature?.printedName ?? a.signedName ?? a.displayName)?.slice(0, 200) ?? null,
    source: a.source,
    versionId: a.versionId,
    revision: Number(a.revision),
    note: a.note,
    createdAt: iso(a.createdAt) as string,
    withdrawnAt: iso(a.withdrawnAt),
    withdrawnBy: a.withdrawnBy,
    withdrawReason: a.withdrawReason,
    ...(a.contracts ? { contracts: a.contracts.items } : {}),
    // a phase without steps answers as before SGN-1
    ...(a.stepId !== DEFAULT_STEP_ID && a.stepName ? { step: { id: a.stepId, name: a.stepName } } : {}),
    ...(opts.outdated ? { outdated: true as const } : {}),
    ...(opts.earlierText ? { earlierText: true as const } : {}),
    ...(a.guestDomain ? { guest: { domain: a.guestDomain } } : {}),
    ...(a.asDeputy ? { standingInFor: { userId: a.forUserId, displayName: (a.signature?.signedFor ?? a.forName)?.slice(0, 200) ?? null } } : {}),
    ...(a.impact ? { impact: a.impact } : {}),
    ...(a.signature ? { signature: signatureJson(a.signature) } : {}),
  }
}

const signatureJson = ({ printedName: _name, signedFor: _for, ...signature }: NonNullable<ApprovalRow['signature']>): SpecPhaseApproval['signature'] => signature

// ---- where a phase stands ----

interface Standing {
  /** The phase goes by named steps (SGN-1); else it is one step that counts as before. */
  stepped: boolean
  /** An approval counts for the text it was given for: in named steps, unless the policy keeps it, and wherever approvals are signed (SGN-11). */
  holdsText: boolean
  steps: ApprovalStepRule[]
  rows: ApprovalRow[]
  given: GivenApproval[]
  progress: ApprovalProgress
  /** The approvals that count, and the number the phase needs (over all steps). */
  count: number
  required: number
}

const holdsTextOf = (policy: ApprovalPolicy, phase: SpecPhase): boolean => (hasSteps(policy, phase) ? policy.earlierApprovals !== 'keep' : policy.signature !== undefined)

/** The standing of a phase from its open approvals (oldest first). */
export function standingFrom(policy: ApprovalPolicy, phase: SpecPhase, rows: ApprovalRow[]): Standing {
  const stepped = hasSteps(policy, phase)
  const steps = stepsOfPhase(policy, phase)
  const holdsText = holdsTextOf(policy, phase)
  const given = rows.map((r): GivenApproval => ({ id: r.id, userId: r.userId, ...(r.forUserId ? { forUserId: r.forUserId } : {}), stepId: r.stepId, ...(holdsText && r.textChanged ? { outdated: true } : {}) }))
  const progress = approvalProgress(steps, given)
  return { stepped, holdsText, steps, rows, given, progress, count: stepped ? progress.count : given.filter((a) => !a.outdated).length, required: progress.required }
}

/**
 * A phase without steps has the approvals it needs, because their number was lowered, and its text changed after the
 * last one. Nobody approved the text it would be locked with, so nobody can finish it: somebody approves the text as
 * it is now, also a person whose approval is of an earlier one.
 */
const lacksNewestText = (now: Standing): boolean => !now.stepped && !now.holdsText && now.progress.complete && now.rows[now.rows.length - 1]?.textChanged === true

/** The approvals as they take somebody's turn: while the newest text lacks one, an approval of an earlier text takes none. */
const givenForTurn = (now: Standing): GivenApproval[] => {
  if (!lacksNewestText(now)) return now.given
  const earlier = new Set(now.rows.filter((r) => r.textChanged).map((r) => r.id))
  return now.given.map((a) => (earlier.has(a.id) ? { ...a, outdated: true } : a))
}

async function standingOf(tx: OrgTx, spec: SpecLocked, phase: SpecPhase): Promise<Standing> {
  return standingFrom(spec.approvalPolicy, phase, await openApprovals(tx, spec.id, phase))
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

/** 403 for a source that may never approve. */
function requireSource(actor: SpecsActor): void {
  if (!sourceMayApprove(actor)) throw new ApiError('forbidden', actor.source === 'api' || actor.source === 'mcp' ? `This needs the scope ${SPECS_APPROVE_SCOPE}.` : 'An agent or an automation cannot approve or reopen a phase.')
}

/** Who the actor is for an approval of the phase; 403 for a source or a person that may not approve it, for themselves or as a deputy. */
async function requireApprover(env: ApprovalsEnv, tx: OrgTx, actor: SpecsActor, spec: SpecPolicyRef, phase: SpecPhase): Promise<Acting> {
  requireSource(actor)
  const acting = await actingOf(tx, actor, spec, phase, deputiesAt(env, tx.orgId))
  if (!stepsOfPhase(spec.approvalPolicy, phase).some(belongsTo(acting))) throw new ApiError('forbidden', "The spec's approval policy does not let you approve this phase.")
  return acting
}

/**
 * The approval that takes the turn of the actor: their own, one their deputy gave for them, or, when they act as a deputy
 * alone, one of the person they stand in for. Undefined while somebody of them has the turn.
 */
function takenTurn(now: Standing, acting: Acting, stepId: string | undefined): ApprovalRow | undefined {
  const counted = new Set(now.given.filter((a) => !a.outdated).map((a) => a.id))
  const takenBy = (userId: string) => now.rows.find((r) => counted.has(r.id) && isApprovalOf(r, userId))
  const { mayApprove, standsInFor } = approverOf(acting)
  const parts = [{ userId: acting.userId, mayApprove }, ...standsInFor].filter((p) => now.steps.some((s) => (stepId === undefined || s.id === stepId) && p.mayApprove(s)))
  return takenBy(acting.userId) ?? (parts.every((p) => takenBy(p.userId)) ? takenBy(parts[0]?.userId ?? acting.userId) : undefined)
}

/** 409 `already_approved`, saying whose approval stands when it is not the actor's own. */
function alreadyApproved(taken: ApprovalRow, acting: Acting): ApiError {
  const name = (who: string | null | undefined) => who?.slice(0, 200) ?? 'Somebody'
  if (taken.forUserId === acting.userId) return new ApiError('already_approved', `${name(taken.displayName)} approved this phase for you. Withdraw that approval to give your own.`, { details: { approvalId: taken.id, forYou: true, name: name(taken.displayName) } })
  if (taken.userId === acting.userId) return new ApiError('already_approved', undefined, { details: { approvalId: taken.id } })
  const person = acting.standsInFor.find((p) => isApprovalOf(taken, p.userId))
  return new ApiError('already_approved', `${name(person?.displayName)}, for whom you stand in, has an approval of this phase already.`, { details: { approvalId: taken.id, standsInFor: true, name: name(person?.displayName) } })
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

/**
 * RPL-2: 409 `rehearsal_missing` for the spec's last phase while the policy asks for a rehearsal and the latest one did
 * not hold every check of the requirements as they are now (`details.reason`).
 */
async function requireRehearsalHeld(tx: OrgTx, spec: SpecLocked, phase: SpecPhase): Promise<void> {
  if (!spec.approvalPolicy.requireRehearsal || flowPhases(spec.workflow.flow).at(-1) !== phase) return
  const state = (await rehearsalState(tx, spec.id)) ?? 'no_checks'
  if (state !== 'held') throw new ApiError('rehearsal_missing', undefined, { details: { reason: state } })
}

/**
 * SGN-2: a guest is not asked why a contract breaks its clients: that is for the organisation to say. So where the
 * policy asks for reasons, an approval with them has to stand before a guest's.
 */
async function requireReasonsGiven(tx: OrgTx, specId: string, breaking: readonly string[]): Promise<void> {
  if (breaking.length === 0) return
  const given = (await openApprovals(tx, specId, 'design')).filter((a) => !a.textChanged && !a.guestDomain)
  if (given.some((a) => breaking.every((id) => a.contracts?.items.some((c) => c.documentId === id && c.reasons.length > 0)))) return
  throw new ApiError('conflict', 'This design changes an API contract in a way that breaks its clients: somebody of the organisation has to approve it first and give the reasons.', { details: { reason: 'breaking_change_reasons_missing' } })
}

export interface ApproveInput {
  revision: number
  note?: string | undefined
  /** SGN-1: the step to approve in, for someone who belongs to more than one open step. */
  stepId?: string | undefined
  /** DSI-1: the API contracts as the person looked at them. */
  contracts?: readonly ApproveContract[] | undefined
  /** SGN-2: the person acts as a guest of the organisation. */
  asGuest?: boolean | undefined
  /** SGN-11: the request the person signs, in the session of the sign-in they made for it. */
  signing?: SigningNow | undefined
}

/** 404 for a spec the person cannot read, by their role on the project or, `asGuest`, by the document of `phase` being given to them. */
async function requireReader(env: ApprovalsEnv, tx: OrgTx, actor: SpecsActor, spec: SpecLocked, phase: SpecPhase, asGuest: boolean | undefined): Promise<void> {
  if (!asGuest) return (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId: spec.id })
  const doc = await phaseDocument(tx, spec.id, phase, false)
  if (!doc || !(await guestDocument(tx, actor.userId, doc.id))) throw new ApiError('not_found')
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
 * When the open approvals of `phase` reach `required` (each step its own): the phase is approved, its document locked at
 * `versionId`, live editors told, open review requests closed, the activity recorded and the owner and requesters
 * notified. Approvals of an earlier text, which did not count, are withdrawn (`text_changed`).
 */
async function completeIfReady(env: ApprovalsEnv, tx: OrgTx, actor: SpecsChangeActor, spec: SpecLocked, phase: SpecPhase, doc: PhaseDocument, versionId: string, contracts: ContractVersions, at: Date): Promise<Completion> {
  const now = await standingOf(tx, spec, phase)
  if (!now.progress.complete) return { approved: false, workflow: spec.workflow, count: now.count }
  await withdrawRows(tx, now.given.filter((a) => a.outdated).map((a) => a.id), null, 'text_changed', at)
  return { approved: true, workflow: await completePhase(env, tx, actor, spec, phase, doc, versionId, contracts), count: now.count }
}

const listed = (names: readonly string[]) => (names.length <= 1 ? (names[0] ?? 'An earlier step') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/**
 * SGN-1: the step an approval of the actor counts in now, and for whom it is (SGN-8). 409 `already_approved`; 409
 * `step_not_open` naming the steps the phase waits for, while an earlier step misses approvals or the person's own step
 * has them all; 403 for a step they do not belong to.
 */
async function requireTurn(tx: OrgTx, spec: SpecLocked, phase: SpecPhase, now: Standing, acting: Acting, stepId?: string): Promise<ApprovalTurn> {
  const { allowSamePerson } = spec.approvalPolicy
  const belongs = belongsTo(acting)
  if (stepId !== undefined && !now.steps.some((s) => s.id === stepId && belongs(s))) throw new ApiError('forbidden', 'You do not belong to this step of the approval.')
  const taken = takenTurn(now, acting, stepId)
  const choices = now.progress.steps.filter((s) => s.state === 'open' && belongs(s.step)).length
  let leavesRoom: ((step: ApprovalStepRule, forUserId: string | null) => boolean) | undefined
  if (choices > 1 && stepId === undefined) {
    // someone of several open steps: counted where the others can still fill the rest
    const people = idsOf(forPhase(await approversOf(tx, spec), phase))
    leavesRoom = (step, forUserId) => shortSteps(now.steps, people, { allowSamePerson, given: [...now.given, { id: 'this', userId: acting.userId, forUserId, stepId: step.id }] }).length === 0
  }
  const turn = turnToApprove(now.progress, now.given, approverOf(acting), { allowSamePerson, stepId, leavesRoom })
  if (turn) return turn
  const waiting = now.progress.steps.some((s) => s.state === 'waiting' && belongs(s.step) && (stepId === undefined || s.step.id === stepId))
  if (taken && !(allowSamePerson && waiting)) throw alreadyApproved(taken, acting)
  const waitingFor = openStepNames(now.progress)
  const own = now.progress.steps.find((s) => belongs(s.step) && (stepId === undefined || s.step.id === stepId))
  const verb = waitingFor.length > 1 ? 'have' : 'has'
  throw new ApiError(
    'step_not_open',
    waiting || waitingFor.length === 0 ? `${listed(waitingFor)} ${verb} to approve ${phase}.md first.` : `${own?.step.name ?? 'This step'} has its approvals: ${phase}.md waits for ${listed(waitingFor)}.`,
    { details: { waitingFor, ...(own?.step.name ? { step: own.step.name } : {}) } },
  )
}

/** Whom an approval of a phase without steps is for (null: the actor): whoever may approve it and has not. 409 `already_approved`. */
function requireFreeTurn(now: Standing, acting: Acting): ApprovalTurn {
  const everyone = { ...now.progress, steps: now.progress.steps.map((s) => ({ ...s, state: 'open' as const })) }
  const turn = turnToApprove(everyone, now.given, approverOf(acting))
  if (turn) return turn
  throw alreadyApproved(takenTurn(now, acting, undefined)!, acting)
}

/**
 * The people of the steps that opened since `before`, told once that it is their turn (never the actor, nor someone who approved).
 * With the policy it had `before`, also those a changed policy adds to a step that was open already.
 */
async function tellOpenedSteps(env: ApprovalsEnv, tx: OrgTx, spec: SpecLocked, phase: SpecPhase, documentId: string, actor: SpecsActor, before: ApprovalProgress | null, now: Standing, cause: string, policyBefore?: ApprovalPolicy): Promise<void> {
  if (!env.notifier || !now.stepped) return
  const wasOpen = new Set((before?.steps ?? []).filter((s) => s.state === 'open').map((s) => s.step.id))
  const opened = now.progress.steps.filter((s) => s.state === 'open' && (policyBefore !== undefined || !wasOpen.has(s.step.id)))
  if (opened.length === 0) return
  const people = forPhase(await approversOf(tx, spec), phase)
  const stepsBefore = policyBefore ? stepsOfPhase(policyBefore, phase) : []
  const hadTurn = (stepId: string): ReadonlySet<string> => {
    const step = wasOpen.has(stepId) ? stepsBefore.find((s) => s.id === stepId) : undefined
    return new Set(step ? idsOf(people)(step) : [])
  }
  const done = new Set(spec.approvalPolicy.allowSamePerson ? [] : now.given.filter((a) => !a.outdated).flatMap(peopleOfApproval))
  const told = new Set<string>()
  for (const { step } of opened) {
    const knew = hadTurn(step.id)
    const recipients = idsOf(people)(step).filter((id) => !done.has(id) && !told.has(id) && !knew.has(id))
    for (const id of recipients) told.add(id)
    if (recipients.length === 0) continue
    await notifyPhase(env, tx, 'specs.phase.step_opened', spec, phase, documentId, actor, recipients, `phase.step:${spec.id}:${phase}:${step.id}:${cause}`, { stepName: step.name ?? '' }, { people, steps: [step], done })
  }
}

/**
 * How many comment threads of these documents are open, by document, those that only members read counted too: an approval
 * waits for them whoever gives it, and a guest's own transaction does not show them (docs/specs/comments.md#only-for-members).
 */
async function openThreadsOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, { threads: number; membersOnly: number }>> {
  const rows = await tx.named('specs.approvals.open_comments')<{ documentId: string; threads: number; membersOnly: number }>`
    select document_id::text as "documentId", threads, members_only as "membersOnly" from open_comment_threads(${uuidArray(documentIds)}::uuid[])`
  return new Map(rows.map((r) => [r.documentId, r]))
}

/** The pending suggestions, open comments and changed sources (TRC-2) of the documents to approve: the phase's own and, for Design, the API contracts. */
async function requireDecided(tx: OrgTx, policy: ApprovalPolicy, documents: readonly string[]): Promise<void> {
  const documentIds = uuidArray(documents)
  if (policy.blockOnPendingSuggestions) {
    const [{ n }] = (await tx.named('specs.approvals.pending_suggestions')<{ n: number }>`
      select count(*)::int as n from spec_suggestions where org_id = ${tx.orgId} and document_id = any(${documentIds}::uuid[]) and status = 'pending'`) as [{ n: number }]
    if (n > 0) throw new ApiError('pending_suggestions', undefined, { details: { count: n } })
  }
  if (policy.blockOnOpenComments) {
    const n = sumOf([...(await openThreadsOf(tx, documents)).values()].map((d) => d.threads))
    if (n > 0) throw new ApiError('open_comments', undefined, { details: { count: n } })
  }
  if (policy.blockOnChangedSources) {
    const n = sumOf((await changedSourcesOf(tx, documents)).values())
    if (n > 0) throw new ApiError('changed_sources', undefined, { details: { count: n } })
  }
}

/**
 * REG-1.3: 409 `open_points` with their number while the policy lets nobody approve a spec that open points concern
 * (REG-4: `assumptions` of them, where it says so for those too). Not while open points are switched off: nobody could
 * decide one then.
 */
async function requirePointsDecided(env: ApprovalsEnv, tx: OrgTx, actor: SpecsActor, spec: SpecLocked): Promise<void> {
  if (!(env.flagEnabled?.(OPEN_POINTS_FLAG, { orgId: tx.orgId, userId: actor.userId }) ?? true)) return
  const { count, assumptions } = await blockingPoints(tx, spec)
  if (count > 0) throw new ApiError('open_points', undefined, { details: { count, ...(assumptions > 0 ? { assumptions } : {}) } })
}

/** The kinds of open points that somebody decides: RUL-4's rules that look wrong beside the contradictions. Assumptions have a setting of their own. */
const DECIDED_KINDS = ['contradiction', 'behaviour'] as const

/** The open points that keep a spec from being approved with its policy, `assumptions` of them. */
async function blockingPoints(tx: OrgTx, spec: Pick<SpecLocked, 'id' | 'approvalPolicy'>): Promise<{ count: number; assumptions: number }> {
  const points = spec.approvalPolicy.blockOnOpenPoints ? (await openPointsOfSpec(tx, spec.id, DECIDED_KINDS, 1)).n : 0
  const assumptions = spec.approvalPolicy.blockOnAssumptions ? (await openPointsOfSpec(tx, spec.id, ['assumption'], 1)).n : 0
  return { count: points + assumptions, assumptions }
}

/** IMP-1: how to read what a spec touches for one approval. */
interface ImpactLook {
  read(tx: OrgTx, spec: SpecLocked): Promise<ImpactRead>
  /** The repositories whose code the person cannot open. */
  unread: ReadonlySet<string>
}

/** Before the rows are held, because a person's access to code may be asked of its Git host; null while the switch is off. */
async function impactLook(env: ApprovalsEnv, actor: SpecsActor, orgId: string, specId: string, isGuest: boolean | undefined): Promise<ImpactLook | null> {
  const { userId } = actor
  const isOn = (flag: FlagKey) => env.flagEnabled?.(flag, { orgId, userId }) ?? true
  if (!isOn(IMPACT_FLAG)) return null
  const report = isGuest || !env.codeNotRead ? null : (await env.db.withOrg(orgId, (tx) => reportsOf(tx, specId), { userId, name: 'specs.approvals.impact' })).done
  const reader = { userId, readsTests: isOn('specs.tests'), readsOddities: isOn(OPEN_POINTS_FLAG) && isOn(ODDITIES_FLAG), isGuest }
  return { read: (tx, spec) => readImpact(tx, spec, reader), unread: report ? await env.codeNotRead!({ orgId, userId }, report) : new Set() }
}

const impactMustBeLookedAt = (spec: SpecLocked, phase: SpecPhase) => phase === 'design' && spec.approvalPolicy.requireImpactLookedAt === true

const contractsEnvOf = (env: ApprovalsEnv): ContractsEnv => ({ db: env.db, logger: env.logger, stopped: env.contractStopped ?? { inc: () => {} } })

const plansMustBeThere = (spec: SpecLocked, phase: SpecPhase) => phase === 'design' && spec.approvalPolicy.requireBreakingChangePlans === true

/** IMP-4: the plans of the spec's contracts, and what each changes for those who call its API; null for another phase, and while the switch is off. */
async function plansLook(env: ApprovalsEnv, actor: SpecsActor, orgId: string, specId: string, phase: SpecPhase): Promise<PlansOfSpec | null> {
  const { userId } = actor
  if (phase !== 'design' || !(env.flagEnabled?.(API_CALLERS_FLAG, { orgId, userId }) ?? true)) return null
  const isAsked = await env.db.withOrg(orgId, async (tx) => plansMustBeThere(await lockSpec(tx, specId, { forUpdate: false }), phase), { userId, name: 'specs.approvals.plans' })
  return plansForApproval({ ...contractsEnvOf(env), ...(env.contractHost ? { host: env.contractHost } : {}) }, orgId, userId, specId, isAsked)
}

const sumOf = (counts: Iterable<number>) => [...counts].reduce((sum, n) => sum + n, 0)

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
  const [approved] = await tx.named('specs.approvals.people')<{ people: number }>`
    select count(distinct coalesce(user_id, id))::int as people from spec_phase_approvals
    where org_id = ${tx.orgId} and spec_id = ${spec.id} and phase = ${phase} and withdrawn_at is null`
  await recordSpecsEvent(tx, env.events, {
    projectId: spec.projectId,
    verb: 'specs.phase.approved',
    objectType: 'approval',
    objectId: spec.id,
    specId: spec.id,
    documentId: doc.id,
    eventType: 'approval.changed',
    ...eventActor(actor),
    data: { specId: spec.id, phase, versionId, people: approved?.people ?? 0 },
    meta: actor.meta,
  })
  const recipients = [spec.createdBy, ...requests.map((r) => r.requestedBy)].filter((id): id is string => !!id)
  await notifyPhase(env, tx, 'specs.phase.approved', spec, phase, doc.id, actor, recipients, `phase.approved:${spec.id}:${phase}:${versionId}`)
  if (phase === 'requirements' || phase === 'bugfix') await notifyReworded(tx, env.notifier, actor, spec.id)
  await finishRequestsOf(tx, env, actor, spec)
  env.logger.info('Spec phase approved', { event: 'specs.approval.locked', spec_id: spec.id, phase, version_id: versionId })
  return workflow
}

/**
 * SPC-13: whether an import approves `phase`: the approval is the importing person's, so it is taken over only where the
 * policy asks for one approval in all and that person may give it. Named steps, several approvals, other people and
 * signatures are waited for here, whatever a file in the repository says. Pure.
 */
export function importApproves(policy: ApprovalPolicy, phase: SpecPhase, userId: string | null, role: ApprovingRole | null): boolean {
  const steps = stepsOfPhase(policy, phase)
  return userId !== null && !policy.signature && steps.length === 1 && steps[0]!.required <= 1 && roleMayApprove(steps[0]!, userId, role)
}

/** `importApproves` for an import by `actor` into a project: of a spec by its id, and with null of one the import makes. */
export async function importApprovals(tx: OrgTx, actor: Pick<SpecsActor, 'userId'>, projectId: string, specIds: readonly string[]): Promise<(specId: string | null, phase: SpecPhase) => boolean> {
  const role = await roleOn(tx, actor, projectId)
  const rows = await tx.named('specs.approvals.import_policies')<Pick<SpecRow, 'id' | 'approvalPolicy' | 'approvalSteps'>>`
    select id, approval_policy as "approvalPolicy", approval_steps as "approvalSteps" from specs where org_id = ${tx.orgId} and id = any(${uuidArray(specIds)}::uuid[])`
  const policies = new Map(rows.map((r) => [r.id, policyOf(r.approvalPolicy, r.approvalSteps)]))
  const ofNew = await newSpecPolicy(tx, projectId)
  return (specId, phase) => {
    const policy = specId === null ? ofNew : policies.get(specId)
    return policy !== undefined && importApproves(policy, phase, actor.userId, role)
  }
}

/**
 * SPC-13: a phase the repository's `workflow.json` approved, recorded by an import as an approval of the person who
 * imported it with source `import`, in the caller's transaction: the `approval` version, the row and the activity, then
 * the phase approved as `completeIfReady` does it (workflow, the document's lock, live editors told, open review
 * requests closed, `specs.phase.approved`, which SPC-10 subscribes to). The revision, suggestion and comment checks of
 * a person's approval are not applied: the repository's team approved it. Null when the phase is approved here already,
 * the spec has no document of it, or its policy asks for more than the importing person's approval (`importApproves`):
 * a signature, which nobody gives by importing a file (SGN-11), named steps, more approvals or other people; 409
 * `not_current_phase` while an earlier phase is not approved here.
 */
export async function recordImportedApproval(env: ApprovalsEnv, tx: OrgTx, specId: string, phase: SpecPhase, actor: SpecsChangeActor): Promise<{ versionId: string; materialized: DocumentMaterialized[] } | null> {
  const spec = await lockSpec(tx, specId)
  if (isPhaseApproved(spec.workflow, phase)) return null
  if (!importApproves(spec.approvalPolicy, phase, actor.userId, await roleOn(tx, actor, spec.projectId))) return null
  requireCurrent(spec.workflow, phase, new Date(env.now()).toISOString())
  const doc = await phaseDocument(tx, specId, phase, true)
  if (!doc) return null
  const version = await writeDocumentVersion(tx, doc.id, { kind: 'approval', createdBy: actor.userId }, versionCtx(env))
  const materialized = version.materialized ? [version.materialized] : []
  const contracts = await writeContractVersions(env, tx, actor, specId, phase, materialized)
  const approvalId = Bun.randomUUIDv7()
  const step = stepsOfPhase(spec.approvalPolicy, phase)[0]
  await tx.named('specs.approvals.insert_imported')`
    insert into spec_phase_approvals (id, org_id, project_id, spec_id, phase, user_id, source, version_id, revision, step_id, step_name, created_at)
    values (${approvalId}, ${tx.orgId}, ${spec.projectId}, ${specId}, ${phase}, ${actor.userId}, 'import', ${version.versionId}, ${version.revision}, ${step?.id ?? DEFAULT_STEP_ID}, ${step?.name ?? null}, ${new Date(env.now())})
    on conflict do nothing`
  const now = await standingOf(tx, spec, phase)
  await recordSpecsEvent(tx, env.events, {
    projectId: spec.projectId,
    verb: 'specs.phase.approval_added',
    objectType: 'approval',
    objectId: specId,
    specId,
    documentId: doc.id,
    eventType: 'approval.changed',
    ...eventActor(actor),
    data: { specId, phase, approvalId, versionId: version.versionId, count: now.rows.length, required: now.required },
    meta: actor.meta,
  })
  await completePhase(env, tx, actor, spec, phase, doc, version.versionId, contracts)
  env.metrics.approvals.inc({ result: 'imported' })
  return { versionId: version.versionId, materialized }
}

/**
 * Approve (`approvePhaseOf`, `rehearseApproval`): 409 `not_current_phase`, `stale_revision`, `pending_suggestions`, `open_comments`, `open_points`, `already_approved`,
 * `rehearsal_missing` (the last phase of a spec that moves data, when the policy asks for a rehearsal),
 * `signature_required` (SGN-11: without the request that a person signs),
 * `impact_not_looked_at` (the Design phase, when the policy has the spec's impact looked at first), and `conflict`
 * for a breaking change of an API contract without the reason the policy asks for; 403
 * for someone the policy (or the source) does not allow; 404 for a spec or document the person cannot read.
 */
async function runApproval(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, input: ApproveInput, mode: 'approve' | 'rehearse'): Promise<SpecPhaseApprovalResult> {
  const started = performance.now()
  let ran: SpecPhaseApprovalResult
  const after: DocumentMaterialized[] = []
  try {
    const impact = await impactLook(env, actor, orgId, specId, input.asGuest)
    // compared before the rows are held: it may take seconds
    const compared = phase === 'design' ? await contractsForApproval(contractsEnvOf(env), orgId, actor.userId, specId) : []
    const plans = await plansLook(env, actor, orgId, specId, phase)
    ran = await env.db.withOrg(
      orgId,
      async (tx) => {
        const spec = await lockSpec(tx, specId)
        await requireReader(env, tx, actor, spec, phase, input.asGuest)
        const acting = await requireApprover(env, tx, actor, spec, phase)
        const stepped = hasSteps(spec.approvalPolicy, phase)
        // which approvals count is known once the text is stored
        const late = stepped || holdsTextOf(spec.approvalPolicy, phase)
        const stood = late ? null : await standingOf(tx, spec, phase)
        const early = stood && { ...stood, given: givenForTurn(stood) }
        const free = early && requireFreeTurn(early, acting)
        if (!stepped && input.stepId !== undefined) throw new ApiError('validation_failed', 'This phase has no approval steps.', { details: [{ path: 'stepId', message: 'names a step of a phase without steps' }] })
        requireCurrent(spec.workflow, phase, new Date(env.now()).toISOString())
        const asked = spec.approvalPolicy.signature
        if (asked && mode === 'approve' && !(input.signing && actor.source === 'person')) throw new ApiError('signature_required', undefined, { details: { meanings: asked.meanings } })
        const doc = await phaseDocument(tx, specId, phase, true)
        if (!doc) throw new ApiError('not_found', 'The spec has no document for this phase.')
        const approving = [doc.id, ...(phase === 'design' ? (await lockContracts(tx, specId)).map((c) => c.id) : [])]
        if (!late) {
          await requireDecided(tx, spec.approvalPolicy, approving)
          await requirePointsDecided(env, tx, actor, spec)
          await requireRehearsalHeld(tx, spec, phase)
        }
        // the stored updates are materialized first: the version is the text at the revision compared, and what the
        // earlier approvals are compared with
        const version = await writeDocumentVersion(tx, doc.id, { kind: 'approval', createdBy: actor.userId }, versionCtx(env))
        const versions = await writeContractVersions(env, tx, actor, specId, phase, after)
        const before = late ? await standingOf(tx, spec, phase) : null
        const turn = !before ? free! : stepped ? await requireTurn(tx, spec, phase, before, acting, input.stepId) : requireFreeTurn(before, acting)
        const step = stepped ? turn.step : null
        const { forUserId } = turn
        if (version.revision !== input.revision) {
          // The revision follows two seconds behind the text: what the person themself typed or decided just before is on the page they approve
          const own = actor.source === 'person' && !asked && input.revision < version.revision && (await onlyChangedBySince(tx, { specId, documentId: doc.id, revision: input.revision, userId: actor.userId }))
          if (!own) throw new ApiError('stale_revision', undefined, { details: { revision: version.revision } })
        }
        if (input.asGuest && version.revision === 1 && (await stillStarter(tx, specId, phase))) throw new ApiError('conflict', 'Nobody has written this document yet.', { details: { reason: 'not_written' } })
        if (late) {
          await requireDecided(tx, spec.approvalPolicy, approving)
          await requirePointsDecided(env, tx, actor, spec)
          await requireRehearsalHeld(tx, spec, phase)
        }
        // as the texts are now, which the approval stores
        const touches = (await impact?.read(tx, spec)) ?? null
        if (touches && impactMustBeLookedAt(spec, phase)) requireLookedAt(touches, impact!.unread)
        if (version.materialized) after.push(version.materialized)
        const reasons = spec.approvalPolicy.requireBreakingChangeReasons === true
        if (reasons && input.asGuest) await requireReasonsGiven(tx, specId, compared.filter((c) => c.asks.length > 0).map((c) => c.documentId))
        const taken = approvedContracts(compared, versions, input.contracts, reasons && !input.asGuest)
        // the contracts are held, and are what was compared
        if (plans && plansMustBeThere(spec, phase)) requirePlans(plans)
        const contracts = taken.map((c) => {
          const plan = plans?.plans.get(c.documentId)
          return plan ? { ...c, plan: approvedPlan(plan) } : c
        })
        const signer = input.asGuest ? await guestSigner(tx, actor.userId) : null
        const printedName = asked ? (signer?.name ?? (await printedNameOf(tx, actor.userId))) : null
        if (mode === 'rehearse') throw new Rehearsed(forUserId)
        const approvalId = Bun.randomUUIDv7()
        const at = new Date(env.now())
        const signing = input.signing ? await claimRequest(tx, actor.userId, input.signing, at) : null
        if (signing) requireMeaning(asked, signing.meaning)
        // SGN-1: their approval of an earlier text is given again (in every step, when they count in one only), and with it
        // that of the person it is for
        const again = ((before ?? early)?.given ?? []).filter((a) => a.outdated && (isApprovalOf(a, actor.userId) || (forUserId !== null && isApprovalOf(a, forUserId))) && (a.stepId === (step?.id ?? DEFAULT_STEP_ID) || !spec.approvalPolicy.allowSamePerson))
        await withdrawRows(tx, again.map((a) => a.id), actor.userId, 'text_changed', at)
        const inserted = await tx.named('specs.approvals.insert')<{ id: string }>`
          insert into spec_phase_approvals (id, org_id, project_id, spec_id, phase, user_id, source, version_id, revision, note, step_id, step_name, contracts, guest_domain, signed_name, for_user_id, as_deputy, created_at)
          values (${approvalId}, ${tx.orgId}, ${spec.projectId}, ${specId}, ${phase}, ${actor.userId}, ${actor.source}, ${version.versionId}, ${version.revision}, ${input.note ?? null}, ${step?.id ?? DEFAULT_STEP_ID}, ${step?.name ?? null}, ${contracts.length > 0 ? { items: contracts } : null}::jsonb, ${signer?.domain ?? null}, ${signer?.name ?? null}, ${forUserId}, ${forUserId !== null}, ${at})
          on conflict do nothing
          returning id`
        if (inserted.length === 0) throw new ApiError('already_approved')
        if (signing && printedName) {
          await writeSignature(tx, signing, { approvalId, projectId: spec.projectId, specId, phase, userId: actor.userId, printedName, guestDomain: signer?.domain ?? null, forUserId, documentId: doc.id, versionId: version.versionId, contracts: versions, at })
        }
        if (touches) await keepWith(tx, approvalId, touches, impact!.unread)
        const now = await standingOf(tx, spec, phase)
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
            count: now.count,
            required: now.required,
            ...(step ? { stepId: step.id } : {}),
            ...(forUserId ? { forUserId } : {}),
            ...(signer ? { guestId: signer.guestId } : {}),
            ...(signing ? { signatureId: signing.requestId } : {}),
            ...(contracts.length > 0 ? { contracts: contracts.length, breaking_changes: contracts.reduce((n, c) => n + c.breaking, 0), reasons: contracts.reduce((n, c) => n + c.reasons.length, 0) } : {}),
          },
          meta: actor.meta,
        })
        const done = await completeIfReady(env, tx, actor, spec, phase, doc, version.versionId, versions, at)
        await tellDoneFor(env, tx, 'approved', spec, phase, doc.id, actor, forUserId, step?.name, approvalId)
        if (before && !done.approved) await tellOpenedSteps(env, tx, spec, phase, doc.id, actor, before.progress, now, approvalId)
        const [row] = await tx.named('specs.approvals.read')<ApprovalRow>`
          select ${APPROVAL_COLUMNS(tx)} from spec_phase_approvals a left join users u on u.id = a.user_id where a.id = ${approvalId} and a.org_id = ${tx.orgId}`
        return { approval: approvalJson(row as ApprovalRow), phase, count: done.count, required: now.required, approved: done.approved, workflow: done.workflow as SpecPhaseApprovalResult['workflow'] }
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

/** Thrown at the end of a rehearsal, so its transaction is rolled back. `forUserId`: whom the approval would be for (SGN-8). */
class Rehearsed extends Error {
  constructor(readonly forUserId: string | null) {
    super()
  }
}

export const approvePhaseOf = (env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, input: ApproveInput): Promise<SpecPhaseApprovalResult> => runApproval(env, actor, orgId, specId, phase, input, 'approve')

/** SGN-11: every check of an approval, as `approvePhaseOf` throws them, before the person signs in again for its signature. Nothing is written. Answers whom the approval would be for: the person a deputy stands in for, or null. */
export async function rehearseApproval(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, input: ApproveInput): Promise<string | null> {
  const { versionsWritten: _none, ...metrics } = env.metrics
  try {
    await runApproval({ ...env, metrics }, actor, orgId, specId, phase, input, 'rehearse')
    return null
  } catch (err) {
    if (err instanceof Rehearsed) return err.forUserId
    throw err
  }
}

/**
 * Finish approval: after `required` was lowered to the open approvals, a person who may approve completes the phase
 * with the newest open approval's version. 409 `approvals_missing` while they are fewer than `required`, 409
 * `stale_revision` when the text changed after the newest one (it is not offered then: `lacksNewestText`), and
 * `open_points`, `rehearsal_missing` and `impact_not_looked_at` as Approve.
 */
export async function finishPhaseOf(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase): Promise<SpecPhaseApprovalResult> {
  try {
    const impact = await impactLook(env, actor, orgId, specId, false)
    const plans = await plansLook(env, actor, orgId, specId, phase)
    const result = await env.db.withOrg(
      orgId,
      async (tx) => {
        const spec = await lockSpec(tx, specId)
        await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
        await requireApprover(env, tx, actor, spec, phase)
        requireCurrent(spec.workflow, phase, new Date(env.now()).toISOString())
        const doc = await phaseDocument(tx, specId, phase, true)
        if (!doc) throw new ApiError('not_found', 'The spec has no document for this phase.')
        let open = await standingOf(tx, spec, phase)
        const missing = () => new ApiError('approvals_missing', undefined, { details: { count: open.count, required: open.required } })
        if (!open.progress.complete) throw missing()
        await requirePointsDecided(env, tx, actor, spec)
        await requireRehearsalHeld(tx, spec, phase)
        if (impact && impactMustBeLookedAt(spec, phase)) requireLookedAt(await impact.read(tx, spec), impact.unread)
        const last = open.rows[open.rows.length - 1] as ApprovalRow
        // the lock is the text the newest approval approved: a document that changed after it needs a new approval
        const version = await writeDocumentVersion(tx, doc.id, { kind: 'approval', createdBy: actor.userId }, versionCtx(env))
        const contracts = await writeContractVersions(env, tx, actor, specId, phase, [])
        if (plans && plansMustBeThere(spec, phase)) requirePlans(plans)
        if (open.stepped || open.holdsText) {
          // the text stored by now decides which approvals count
          open = await standingOf(tx, spec, phase)
          if (!open.progress.complete) throw missing()
        } else {
          if (version.revision !== Number(last.revision)) throw new ApiError('stale_revision', 'The document changed after the last approval: approve it again.', { details: { revision: version.revision } })
          const approved = new Map((last.contracts?.items ?? []).map((c) => [c.documentId, c.revision]))
          for (const [id, c] of contracts) {
            if (approved.get(id) !== c.revision) throw new ApiError('stale_revision', `The API contract ${c.name} changed after the last approval: approve the phase again.`, { details: { documentId: id, name: c.name, revision: c.revision } })
          }
        }
        const done = await completeIfReady(env, tx, actor, spec, phase, doc, version.versionId, contracts, new Date(env.now()))
        return { approval: null, phase, count: done.count, required: open.required, approved: done.approved, workflow: done.workflow as SpecPhaseApprovalResult['workflow'] }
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

/**
 * The approver takes back their open approval of a phase that is not approved yet (409 `phase_approved` after). SGN-8:
 * so does the person a deputy gave it for, and the deputy while they still stand in for them.
 */
export async function withdrawApprovalOf(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, opts: { asGuest?: boolean } = {}): Promise<SpecPhaseApprovalResult> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const spec = await lockSpec(tx, specId)
      await requireReader(env, tx, actor, spec, phase, opts.asGuest)
      // only someone who may approve has an open approval (one who loses the right has theirs withdrawn)
      const acting = await requireApprover(env, tx, actor, spec, phase)
      if (spec.workflow.approvals[phase]) throw new ApiError('phase_approved', 'This phase is approved: reopen it to change its approvals.')
      // with steps one person may have several (`allowSamePerson`): all of theirs, one event each
      const own = (await openApprovals(tx, specId, phase)).filter(mayTakeBack(acting))
      const mine = own[own.length - 1]
      if (!mine) throw new ApiError('not_found', 'You have no open approval of this phase.')
      const at = new Date(env.now())
      await withdrawRows(tx, own.map((a) => a.id), actor.userId, 'withdrawn', at)
      const now = await standingOf(tx, spec, phase)
      const doc = await phaseDocument(tx, specId, phase, false)
      for (const approval of own) await recordSpecsEvent(tx, env.events, {
        projectId: spec.projectId,
        verb: 'specs.phase.approval_withdrawn',
        objectType: 'approval',
        objectId: specId,
        specId,
        ...(doc ? { documentId: doc.id } : {}),
        eventType: 'approval.changed',
        ...eventActor(actor),
        data: { specId, phase, approvalId: approval.id, reason: 'withdrawn', count: now.count, required: now.required },
        meta: actor.meta,
      })
      const [row] = await tx.named('specs.approvals.read')<ApprovalRow>`
        select ${APPROVAL_COLUMNS(tx)} from spec_phase_approvals a left join users u on u.id = a.user_id where a.id = ${mine.id} and a.org_id = ${tx.orgId}`
      return { approval: approvalJson(row as ApprovalRow), phase, count: now.count, required: now.required, approved: false, workflow: spec.workflow as SpecPhaseApprovalResult['workflow'] }
    },
    { userId: actor.userId, name: 'specs.approvals.withdraw' },
  )
}

/**
 * Withdraws (`approver_removed`) every open approval of a phase that is not approved yet whose approver may no longer
 * approve it, in the caller's transaction: of one project (a member change), of one spec (a policy change) or of some people
 * across the organisation (they left it, or may do less in it). A guest's approval stays: it was theirs to give, whatever became of their access (SGN-2).
 * One a deputy gave (SGN-8) stands while the person could approve there and the deputy still has the role it needs; the
 * end of their time takes nothing back. Returns how many were withdrawn.
 */
export async function withdrawStaleApprovals(tx: OrgTx, events: SpecsEventContext, scope: { projectId: string } | { specId: string } | { userIds: readonly string[] }, at: Date = new Date()): Promise<number> {
  const projectId = 'projectId' in scope ? scope.projectId : null
  const specId = 'specId' in scope ? scope.specId : null
  const userIds = 'userIds' in scope ? uuidArray(scope.userIds) : null
  const roles = new Map<string, SpecsRole | null>()
  /** Those that no longer fit: of `held`, or wherever they are. */
  const read = async (held: string | null) => {
    const rows = await tx.named('specs.approvals.stale_candidates')<{ id: string; specId: string; projectId: string; phase: SpecPhase; stepId: string; userId: string; forUserId: string | null; workflow: unknown; approvalPolicy: unknown; approvalSteps: unknown }>`
      select a.id, a.for_user_id::text as "forUserId", a.spec_id::text as "specId", a.project_id::text as "projectId", a.phase, a.step_id as "stepId", a.user_id::text as "userId", s.workflow, s.approval_policy as "approvalPolicy", s.approval_steps as "approvalSteps"
      from spec_phase_approvals a join specs s on s.id = a.spec_id and s.org_id = a.org_id
      where a.org_id = ${tx.orgId} and a.withdrawn_at is null and a.user_id is not null and a.guest_domain is null and s.deleted_at is null
        and (${projectId}::uuid is null or a.project_id = ${projectId}::uuid) and (${specId}::uuid is null or a.spec_id = ${specId}::uuid)
        and (${userIds}::uuid[] is null or a.user_id = any(${userIds}::uuid[]) or a.for_user_id = any(${userIds}::uuid[]))
        and (${held}::uuid[] is null or a.spec_id = any(${held}::uuid[]))
      order by a.created_at, a.id`
    const stale: Array<Pick<(typeof rows)[number], 'id' | 'specId' | 'projectId' | 'phase'> & { policy: ApprovalPolicy }> = []
    for (const r of rows) {
      const workflow = parseWorkflowState(r.workflow)
      if (!workflow || workflow.approvals[r.phase]) continue
      const policy = policyOf(r.approvalPolicy, r.approvalSteps)
      const roleHere = async (id: string) => {
        const key = `${r.projectId}:${id}`
        if (!roles.has(key)) roles.set(key, await roleOn(tx, { userId: id }, r.projectId))
        return roles.get(key) ?? null
      }
      const role = await roleHere(r.userId)
      // the step it was given in: its people decide, not another step's
      const step = stepsOfPhase(policy, r.phase).find((s) => s.id === r.stepId)
      if (step && (r.forUserId ? deputyMayApprove(step, { userId: r.forUserId, role: await roleHere(r.forUserId) }, role) : roleMayApprove(step, r.userId, role))) continue
      stale.push({ ...r, policy })
    }
    return stale
  }
  const found = await read(null)
  if (found.length === 0) return 0
  // The specs first, as whoever approves, reopens or sends back one has it before its approvals: else the two wait for each other. What they did
  // while this waited is read again: a phase that was approved meanwhile keeps its approvals.
  const specs = uuidArray([...new Set(found.map((r) => r.specId))])
  await tx.named('specs.approvals.stale_specs')`select 1 from specs where org_id = ${tx.orgId} and id = any(${specs}::uuid[]) order by id for no key update`
  const rows = await read(specs)
  for (const r of rows) {
    await withdrawRows(tx, [r.id], null, 'approver_removed', at)
    const now = standingFrom(r.policy, r.phase, await openApprovals(tx, r.specId, r.phase))
    await recordSpecsEvent(tx, events, {
      projectId: r.projectId,
      verb: 'specs.phase.approval_withdrawn',
      objectType: 'approval',
      objectId: r.specId,
      specId: r.specId,
      eventType: 'approval.changed',
      source: 'system',
      actorUserId: null,
      data: { specId: r.specId, phase: r.phase, approvalId: r.id, reason: 'approver_removed', count: now.count, required: now.required },
    })
  }
  return rows.length
}

// ---- reopen ----

export interface ReopenInput {
  cause: 'person' | 'suggestion'
  reason: string | null
  /** SGN-8: whom the actor stands in for as they reopen it; null when it is their own right. */
  forUserId: string | null
  /** SCP-3: the accepted change request, or the urgent fix, it is reopened for. */
  warrant: Warrant
}

/** The request or the urgent fix a phase was reopened for, for the answers. */
const warrantJson = (w: Warrant): Pick<SpecPhaseReopen, 'changeRequest' | 'urgentFix'> => ({
  ...(w.changeRequest ? { changeRequest: { number: w.changeRequest.number, key: changeRequestKey(w.changeRequest.number), title: w.changeRequest.title } } : {}),
  ...(w.urgentFix ? { urgentFix: w.urgentFix } : {}),
})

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
    insert into spec_phase_reopens (id, org_id, project_id, spec_id, phase, reopened_by, for_user_id, source, cause, reason, phases, change_request_id, urgent_fix_id, created_at)
    values (${reopenId}, ${tx.orgId}, ${spec.projectId}, ${spec.id}, ${phase}, ${actor.userId}, ${input.forUserId}, ${actor.source}, ${input.cause}, ${input.reason}, ${phaseArray(approvedPhases)}::text[],
      ${input.warrant.changeRequest?.id ?? null}, ${input.warrant.urgentFix?.id ?? null}, ${at})`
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
    data: {
      specId: spec.id,
      phase,
      reopenId,
      cause: input.cause,
      withdrawn: open.length,
      phases: approvedPhases,
      ...(input.warrant.changeRequest ? { changeRequest: changeRequestKey(input.warrant.changeRequest.number) } : {}),
      ...(input.forUserId ? { forUserId: input.forUserId } : {}),
      ...(input.warrant.urgentFix ? { urgentFixId: input.warrant.urgentFix.id } : {}),
    },
    meta: actor.meta,
  })
  if (doc) {
    const approvers = [...new Set(open.flatMap(peopleOfApproval))].filter((id) => id !== input.forUserId)
    await notifyPhase(env, tx, 'specs.phase.reopened', spec, phase, doc.id, actor, approvers, `phase.reopened:${reopenId}`)
    await tellDoneFor(env, tx, 'reopened', spec, phase, doc.id, actor, input.forUserId, null, reopenId)
  }
  env.metrics.reopens.inc({ cause: input.cause })
  const nameOf = async (id: string) => (await tx.named('specs.approvals.user_name')<{ displayName: string | null }>`select left(display_name, 200) as "displayName" from users where id = ${id}`)[0]?.displayName ?? null
  return {
    reopen: {
      id: reopenId,
      phase,
      reopenedBy: actor.userId,
      reopenedByName: await nameOf(actor.userId),
      ...(input.forUserId ? { standingInFor: { userId: input.forUserId, displayName: await nameOf(input.forUserId) } } : {}),
      source: actor.source,
      cause: input.cause,
      reason: input.reason,
      phases: approvedPhases,
      ...warrantJson(input.warrant),
      createdAt: at.toISOString(),
    },
    withdrawn: open.length,
    workflow,
  }
}

/** The reason a person gave; without one, the request or the urgent fix it is for. */
function reasonOf(given: string | undefined, w: Warrant): string {
  const words = given ?? (w.changeRequest ? `${changeRequestKey(w.changeRequest.number)}: ${w.changeRequest.title}` : (w.urgentFix?.text ?? ''))
  return Array.from(words).slice(0, APPROVAL_LIMITS.reasonChars).join('')
}

/** Reopen (step 5): who may (`reopener`), what the reopen rests on (SCP-3), then `reopenInTx`. */
export async function reopenPhaseOf(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, body: ReopenPhaseBody) {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const spec = await lockSpec(tx, specId)
      await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
      requireSource(actor)
      const may = await reopener(tx, actor, spec, phase, deputiesAt(env, tx.orgId))
      if (!may) throw new ApiError('forbidden', 'Only owners, admins and people who may approve can reopen this phase.')
      const warrant = await warrantOfReopen(tx, env, actor.userId, spec, phase, body)
      const out = await reopenInTx(env, tx, actor, spec, phase, { cause: 'person', reason: reasonOf(body.reason, warrant), warrant, ...may })
      return { reopen: out.reopen, withdrawn: out.withdrawn, workflow: out.workflow as SpecPhaseApprovalResult['workflow'] }
    },
    { userId: actor.userId, name: 'specs.approvals.reopen' },
  )
}

/**
 * SPC-04's check on an approved document (step 6), in its own transaction that commits before the decision: only a
 * person who may reopen the document's phase decides; anyone else gets 403. Accepting changes the approved text, so it
 * reopens the phase (`reopen_then_decide`). Rejecting changes nothing of that text, so it reopens nothing and the
 * approvals stay (`decide_locked`). SCP-3: where a reopen needs a change request, suggestions are accepted for the
 * request, or the urgent fix, that named them.
 */
export function lockedDecisionCheck(env: ApprovalsEnv): LockedDecisionCheck {
  return async (tx, actor, suggestion, about) => {
    const [doc] = await tx.named('specs.approvals.suggestion_document')<{ specId: string | null; kind: string }>`
      select spec_id::text as "specId", kind from spec_documents where id = ${suggestion.documentId} and org_id = ${tx.orgId}`
    // DSI-1: an API contract is approved with the Design phase
    const kind = doc?.kind === 'contract' ? 'design' : doc?.kind
    if (!doc?.specId || !kind || !PHASE.test(kind)) return 'refuse'
    const spec = await lockSpec(tx, doc.specId)
    const phase = kind as SpecPhase
    const may = await reopener(tx, actor, spec, phase, deputiesAt(env, tx.orgId))
    if (!may) {
      throw new ApiError('forbidden', 'The document is approved: only people who may reopen its phase can decide suggestions on it.')
    }
    // reopen only what is approved: a document locked by an earlier phase's reopen race has nothing to withdraw
    if (!spec.workflow.approvals[phase]) {
      await tx.named('specs.approvals.unlock_one')`update spec_documents set lock = 'none', updated_at = ${new Date(env.now())} where id = ${suggestion.documentId} and org_id = ${tx.orgId}`
      await notifyRightsChanged(tx, spec.projectId)
      return 'reopen_then_decide'
    }
    if (about.decision === 'reject') return 'decide_locked'
    const warrant = await warrantOfSuggestions(tx, env, actor.userId, spec, about.ids)
    await reopenInTx(env, tx, actor, spec, phase, { cause: 'suggestion', reason: null, warrant, ...may })
    return 'reopen_then_decide'
  }
}

// ---- the policy ----

/**
 * Owners and admins change the policy; 422 `not_enough_approvers` when fewer people may approve than a phase (or one of
 * its steps, named in `details`) needs, 409 `rehearsal_no_checks` when it would start asking for a rehearsal of a spec
 * that moves no data (RPL-2). Open approvals that still fit stay, in a step of the changed policy; the others
 * are withdrawn and answered as `dropped`.
 */
export async function updatePolicyOf(env: ApprovalsEnv, tx: OrgTx, actor: SpecsChangeActor, specId: string, patch: PolicyPatch, expected?: PolicyPatch): Promise<ApprovalPolicyResult> {
  const spec = await lockSpec(tx, specId)
  await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
  const role = await roleOn(tx, actor, spec.projectId)
  if (actor.source !== 'person' || !runsProject(role)) throw new ApiError('forbidden', 'Only owners and admins of the project can change the approval policy.')
  requireFieldsUnchanged<PolicyPatch>(expected, spec.approvalPolicy, POLICY_FIELDS.filter((f) => f in patch))
  requireStepsFlag(env.flagEnabled, tx.orgId, actor.userId, patch)
  if (!spec.approvalPolicy.signature) requireSignatureFlag(env.flagEnabled, tx.orgId, actor.userId, patch)
  requireReadableStepNames(spec.approvalPolicy, patch)
  const policy = patchedPolicy(spec.approvalPolicy, patch)
  if (patch.requireRehearsal && !spec.approvalPolicy.requireRehearsal && (await rehearsalState(tx, specId)) === null) throw new ApiError('rehearsal_no_checks')
  const people = await approversOf(tx, spec)
  // the settings are sent whole: a guest they name already stays there after the guest's access is over, without an approval
  await requireOrgMembers(tx, namedInPolicy(patch), new Set([...people.filter((p) => p.guest).map((p) => p.userId), ...namedInPolicy(spec.approvalPolicy)]))
  const phases = (isGatedFlow(spec.workflow.flow) ? flowPhases(spec.workflow.flow) : []) as SpecPhase[]
  requireEnoughPeople(policy, phases, people)
  const at = new Date(env.now())
  await tx.named('specs.approvals.policy')`
    update specs set approval_policy = ${basePolicyOf(policy)}::jsonb, approval_steps = ${stepRulesOf(policy)}::jsonb, updated_at = ${at}
    where id = ${specId} and org_id = ${tx.orgId}`
  const changed: SpecLocked = { ...spec, approvalPolicy: policy }
  const dropped: NonNullable<ApprovalPolicyResult['dropped']> = []
  const opened: Array<{ phase: SpecPhase; before: Standing; now: Standing }> = []
  for (const phase of phases) {
    if (isPhaseApproved(spec.workflow, phase)) continue
    const before = await standingOf(tx, spec, phase)
    if (before.rows.length === 0) continue
    dropped.push(...(await refitPhase(env, tx, changed, phase, before, people, at)))
    opened.push({ phase, before, now: await standingOf(tx, changed, phase) })
  }
  const withdrawn = dropped.length + (await withdrawStaleApprovals(tx, env.events, { specId }, at))
  const fields = POLICY_FIELDS.filter((f) => f in patch)
  await recordSpecsEvent(tx, env.events, {
    projectId: spec.projectId,
    verb: 'specs.approval_policy.changed',
    objectType: 'approval',
    objectId: specId,
    specId,
    eventType: 'approval.changed',
    ...eventActor(actor),
    data: { specId, fields: [...fields], approverRoles: [...policy.approverRoles], approvers: policy.approvers.length, required: policy.required, withdrawn, ...(policy.steps ? { steps: policy.steps.length } : {}) },
    meta: actor.meta,
  })
  for (const { phase, before, now } of opened) {
    const doc = now.stepped ? await phaseDocument(tx, specId, phase, false) : null
    if (doc) await tellOpenedSteps(env, tx, changed, phase, doc.id, actor, before.progress, now, `policy:${at.getTime()}`, spec.approvalPolicy)
  }
  return dropped.length > 0 ? { ...policy, dropped } : policy
}

/** The people a policy can name and count, for those who may change it: the Approval settings say who is missing before they save. */
export async function approvalCandidates(tx: OrgTx, actor: SpecsChangeActor, specId: string): Promise<ApprovalCandidates> {
  const spec = await lockSpec(tx, specId, { forUpdate: false })
  const role = await roleOn(tx, actor, spec.projectId)
  if (!runsProject(role)) throw new ApiError('forbidden', 'Only owners and admins of the project can change the approval policy.')
  const people = (await approversOf(tx, spec)).flatMap(({ userId, displayName, role: r, guest }): ApprovalCandidates['items'] => {
    if (guest) return [{ userId, displayName, role: 'guest', guest: { domain: guest.domain, phases: [...guest.phases] } }]
    return r !== 'guest' && ROLE_RANK[r] >= ROLE_RANK.editor ? [{ userId, displayName, role: r as ApproverRole }] : []
  })
  const byName = (a: { userId: string; displayName: string | null }, b: { userId: string; displayName: string | null }) =>
    compareNames(a.displayName, b.displayName) || (a.userId < b.userId ? -1 : 1)
  people.sort(byName)
  const may = new Set(people.map((p) => p.userId))
  const named = [...new Set(namedInPolicy(spec.approvalPolicy))].filter((userId) => !may.has(userId))
  const gone = named.length === 0 ? [] : await namesOfGone(tx, named.slice(0, 500))
  return { items: people.slice(0, 500), more: people.length > 500, ...(gone.length > 0 ? { gone: gone.sort(byName) } : {}) }
}

/** The names of people a policy still names though they may not approve now; `guestDomain` for who is or was a guest here. */
async function namesOfGone(tx: OrgTx, userIds: readonly string[]): Promise<NonNullable<ApprovalCandidates['gone']>> {
  const rows = await tx.named('specs.approvals.gone')<{ userId: string; displayName: string | null; guestDomain: string | null }>`
    select n.id::text as "userId", left(u.display_name, 200) as "displayName", g.email_domain as "guestDomain"
    from unnest(${uuidArray(userIds)}::uuid[]) as n(id)
      left join lateral (select gu.email_domain from org_guests gu where gu.org_id = ${tx.orgId} and gu.user_id = n.id order by gu.created_at desc limit 1) g on true
      left join memberships m on m.org_id = ${tx.orgId} and m.user_id = n.id
      left join users u on u.id = n.id and (g.email_domain is not null or m.user_id is not null)`
  return rows.map((r) => ({ userId: r.userId, displayName: r.displayName, ...(r.guestDomain ? { guestDomain: r.guestDomain } : {}) }))
}

/** 422 `not_enough_approvers` for a rule its people cannot fulfil. */
function requireEnoughPeople(policy: ApprovalPolicy, phases: readonly SpecPhase[], people: readonly Approver[]): void {
  // the policy's own list counts even where every phase has a rule of its own: the next reader may use it
  if (!policy.steps) {
    const approvers = peopleOfSteps(people.filter((p) => phases.every((phase) => !p.guest || p.guest.phases.has(phase))), [policy]).length
    if (policy.required > approvers) throw new ApiError('not_enough_approvers', undefined, { details: { approvers, required: policy.required } })
  }
  for (const phase of phases) {
    if (!policy.steps && !policy.phases?.[phase]) continue
    const short = shortSteps(stepsOfPhase(policy, phase), idsOf(forPhase(people, phase)), { allowSamePerson: policy.allowSamePerson })[0]
    if (!short) continue
    const enough = short.people >= short.required
    throw new ApiError(
      'not_enough_approvers',
      enough && short.name ? `${short.name} needs people who are not needed in another step too: one person counts in one step only.` : undefined,
      { details: { approvers: short.people, required: short.required, phase, ...(short.name ? { step: short.name, stepId: short.stepId } : {}), ...(enough ? { shared: true } : {}) } },
    )
  }
}

/** The open approvals of a phase under a changed policy (`refitApprovals`): moved to their step, or withdrawn and named. */
async function refitPhase(env: ApprovalsEnv, tx: OrgTx, spec: SpecLocked, phase: SpecPhase, before: Standing, people: readonly Approver[], at: Date): Promise<NonNullable<ApprovalPolicyResult['dropped']>> {
  const steps = stepsOfPhase(spec.approvalPolicy, phase)
  // an approval a guest gave is a guest's, whether or not they still have the access
  const roles = new Map<string, ApprovingRole>([...people.map((p) => [p.userId, p.role] as const), ...before.rows.flatMap((r) => (r.guestDomain && r.userId ? [[r.userId, 'guest'] as const] : []))])
  const mayStay = (userId: string, step: Who, forUserId: string | null) => {
    const role = roles.get(userId) ?? null
    const away = forUserId ? (roles.get(forUserId) ?? null) : null
    return forUserId ? deputyMayApprove(step, { userId: forUserId, role: away === 'guest' ? null : away }, role) : roleMayApprove(step, userId, role)
  }
  // SGN-11: a policy that asks for signatures counts no approval without one
  const unsigned = new Set(spec.approvalPolicy.signature ? before.rows.filter((r) => !r.signature).map((r) => r.id) : [])
  const { kept, dropped } = refitApprovals(steps, before.given.filter((a) => !unsigned.has(a.id)), mayStay, { allowSamePerson: spec.approvalPolicy.allowSamePerson })
  const gone = before.rows.filter((r) => unsigned.has(r.id) || dropped.includes(r.id))
  for (const r of gone) {
    const stillApprover = r.userId !== null && steps.some((step) => mayStay(r.userId!, step, r.forUserId))
    const reason: WithdrawReason = stillApprover || r.userId === null ? 'policy_changed' : 'approver_removed'
    await withdrawRows(tx, [r.id], null, reason, at)
  }
  for (const [id, stepId] of kept) {
    const row = before.rows.find((r) => r.id === id)!
    const step = steps.find((s) => s.id === stepId)!
    if (row.stepId === stepId && row.stepName === step.name) continue
    await tx.named('specs.approvals.move_step')`update spec_phase_approvals set step_id = ${stepId}, step_name = ${step.name} where id = ${id} and org_id = ${tx.orgId}`
  }
  const now = gone.length > 0 ? await standingOf(tx, spec, phase) : null
  for (const r of gone) {
    const [stored] = await tx.named('specs.approvals.withdraw_reason')<{ reason: WithdrawReason }>`select withdraw_reason as reason from spec_phase_approvals where id = ${r.id} and org_id = ${tx.orgId}`
    await recordSpecsEvent(tx, env.events, {
      projectId: spec.projectId,
      verb: 'specs.phase.approval_withdrawn',
      objectType: 'approval',
      objectId: spec.id,
      specId: spec.id,
      eventType: 'approval.changed',
      source: 'system',
      actorUserId: null,
      data: { specId: spec.id, phase, approvalId: r.id, reason: stored!.reason, count: now!.count, required: now!.required },
    })
  }
  return gone.map((r) => {
    const { userId, displayName, guest, standingInFor } = approvalJson(r)
    return { approvalId: r.id, phase, userId, displayName, ...(guest ? { guest } : {}), ...(standingInFor ? { standingInFor } : {}), stepName: r.stepName }
  })
}

// ---- send back ----

/**
 * SGN-1: a step sends the phase back while it is open. The reason becomes a comment on the whole document; the phase
 * stays open and nobody loses their turn. Approvals given before are withdrawn at once with `earlierApprovals:
 * 'withdraw'`; else they count while the text stays the same (`again_if_changed`) or go on counting (`keep`). 409
 * `step_not_open` for someone whose step is not open, and for a phase without steps.
 */
export async function sendBackPhaseOf(env: ApprovalsEnv, comments: CommentsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, reason: string, opts: { asGuest?: boolean } = {}): Promise<SpecPhaseSendBackResult> {
  try {
    const mentions = checkBody(comments, reason, { spec_id: specId })
    await checkCommentRate(comments, actor)
    return await env.db.withOrg(
      orgId,
      async (tx) => {
        const spec = await lockSpec(tx, specId)
        await requireReader(env, tx, actor, spec, phase, opts.asGuest)
        const acting = await requireApprover(env, tx, actor, spec, phase)
        requireCurrent(spec.workflow, phase, new Date(env.now()).toISOString())
        const doc = await phaseDocument(tx, specId, phase, true)
        if (!doc) throw new ApiError('not_found', 'The spec has no document for this phase.')
        const now = await standingOf(tx, spec, phase)
        if (!now.stepped) throw new ApiError('step_not_open', 'This phase has no approval steps: write a comment on the document instead.', { details: { waitingFor: [] } })
        // their own open step before one of somebody they stand in for
        const open = now.progress.steps.flatMap((s) => (s.state === 'open' && belongsTo(acting)(s.step) ? [{ step: s.step, forUserId: actsFor(acting, [s.step]) }] : []))
        const { step, forUserId } = open.find((o) => o.forUserId === null) ?? open[0] ?? { step: null, forUserId: null }
        if (!step) {
          const waitingFor = openStepNames(now.progress)
          throw new ApiError('step_not_open', waitingFor.length > 0 ? `${phase}.md waits for ${listed(waitingFor)}: only their people can send it back now.` : `${phase}.md has all its approvals.`, { details: { waitingFor } })
        }
        const thread = await insertThread(comments, tx, actor, doc.id, { anchor: { type: 'document' }, body: reason, mentions })
        const at = new Date(env.now())
        const withdrawn = spec.approvalPolicy.earlierApprovals === 'withdraw' ? now.rows : []
        await withdrawRows(tx, withdrawn.map((r) => r.id), actor.userId, 'sent_back', at)
        const id = Bun.randomUUIDv7()
        await tx.named('specs.approvals.send_back_insert')`
          insert into spec_phase_reopens (id, org_id, project_id, spec_id, phase, reopened_by, for_user_id, source, cause, step_name, thread_id, phases, created_at)
          values (${id}, ${tx.orgId}, ${spec.projectId}, ${specId}, ${phase}, ${actor.userId}, ${forUserId}, ${actor.source}, 'sent_back', ${step.name}, ${thread.id}, ${phaseArray([])}::text[], ${at})`
        await recordSpecsEvent(tx, env.events, {
          projectId: spec.projectId,
          verb: 'specs.phase.sent_back',
          objectType: 'approval',
          objectId: specId,
          specId,
          documentId: doc.id,
          eventType: 'approval.changed',
          ...eventActor(actor),
          data: { specId, phase, sendBackId: id, stepId: step.id, threadId: thread.id, withdrawn: withdrawn.length, ...(forUserId ? { forUserId } : {}) },
          meta: actor.meta,
        })
        const requesters = await tx.named('specs.approvals.open_requesters')<{ requestedBy: string | null }>`
          select requested_by::text as "requestedBy" from spec_review_requests where org_id = ${tx.orgId} and spec_id = ${specId} and phase = ${phase} and closed_at is null`
        const recipients = [spec.createdBy, ...now.rows.flatMap(peopleOfApproval), ...requesters.map((r) => r.requestedBy)].filter((x): x is string => !!x && x !== forUserId)
        await notifyPhase(env, tx, 'specs.phase.sent_back', spec, phase, doc.id, actor, recipients, `phase.sent_back:${id}`, { stepName: step.name ?? '' })
        await tellDoneFor(env, tx, 'sent_back', spec, phase, doc.id, actor, forUserId, step.name, id)
        env.metrics.reopens.inc({ cause: 'sent_back' })
        const [sendBack] = await readSendBacks(tx, specId, id)
        return { sendBack: sendBack!, withdrawn: withdrawn.length, workflow: spec.workflow as SpecPhaseSendBackResult['workflow'] }
      },
      { userId: actor.userId, name: 'specs.approvals.send_back' },
    )
  } catch (err) {
    if (err instanceof ApiError) throw refused(env, err, specId, phase)
    throw err
  }
}

/** The mail domain of somebody who was a guest at a time (SGN-2), or no row: they may be a member today. */
const stayAt = (tx: OrgTx, userId: SqlFragment, at: SqlFragment) => tx.fragment`
  select s.email_domain from org_guests s
  where s.org_id = ${tx.orgId} and s.user_id = ${userId} and s.created_at <= ${at} and (s.ended_at is null or s.ended_at >= ${at})
  order by s.created_at desc limit 1`

/** SGN-8: whom somebody stood in for as they sent a phase back or reopened it (`r`). */
const FOR_WHOM = (tx: OrgTx) => tx.fragment`r.for_user_id::text as "forUserId", ${deciderName(tx, tx.fragment`(select f.display_name from users f where f.id = r.for_user_id)`, tx.fragment`r.for_user_id`)} as "forName"`

async function readSendBacks(tx: OrgTx, specId: string, id: string | null = null): Promise<SpecPhaseSendBack[]> {
  const rows = await tx.named('specs.approvals.send_backs')<{ id: string; phase: SpecPhase; sentBy: string | null; sentByName: string | null; guestDomain: string | null; forUserId: string | null; forName: string | null; source: SpecPhaseSendBack['source']; stepName: string | null; threadId: string | null; createdAt: Date }>`
    select r.id, r.phase, r.reopened_by::text as "sentBy", ${deciderName(tx, tx.fragment`u.display_name`, tx.fragment`r.reopened_by`)} as "sentByName", g.email_domain as "guestDomain", ${FOR_WHOM(tx)}, r.source, r.step_name as "stepName", r.thread_id::text as "threadId", r.created_at as "createdAt"
    from spec_phase_reopens r left join users u on u.id = r.reopened_by
      left join lateral (${stayAt(tx, tx.fragment`r.reopened_by`, tx.fragment`r.created_at`)}) g on true
    where r.org_id = ${tx.orgId} and r.spec_id = ${specId} and r.cause = 'sent_back' and (${id}::uuid is null or r.id = ${id}::uuid)
    order by r.created_at desc, r.id desc limit ${APPROVAL_LIMITS.historyListed}`
  return rows.map(({ guestDomain, forUserId, forName, ...r }) => ({ ...r, ...(guestDomain ? { guest: { domain: guestDomain } } : {}), ...(forUserId ? { standingInFor: { userId: forUserId, displayName: forName } } : {}), createdAt: iso(r.createdAt) as string }))
}

/**
 * SGN-1: approvals of an open phase with steps whose text changed since: each approver is told once that theirs has to
 * be given again (after a new revision of the document commits). Returns how many were told.
 */
export async function tellOutdatedApprovers(env: ApprovalsEnv, e: Pick<DocumentMaterialized, 'orgId' | 'documentId' | 'specId'>): Promise<number> {
  if (!e.specId || !env.notifier) return 0
  const specId = e.specId
  return env.db.withOrg(
    e.orgId,
    async (tx) => {
      const [doc] = await tx.named('specs.approvals.outdated_document')<{ kind: string }>`
        select case when d.kind = 'contract' then 'design' else d.kind end as kind from spec_documents d
        where d.org_id = ${tx.orgId} and d.id = ${e.documentId} and d.deleted_at is null and exists (
          select 1 from spec_phase_approvals a
          where a.org_id = d.org_id and a.spec_id = ${specId} and a.phase = case when d.kind = 'contract' then 'design' else d.kind end and a.withdrawn_at is null and a.changed_told_at is null
            and (a.step_id <> ${DEFAULT_STEP_ID} or exists (select 1 from approval_signatures g where g.org_id = a.org_id and g.approval_id = a.id)))`
      if (!doc || !PHASE.test(doc.kind)) return 0
      const phase = doc.kind as SpecPhase
      const spec = await lockSpec(tx, specId)
      if (isPhaseApproved(spec.workflow, phase)) return 0
      const now = await standingOf(tx, spec, phase)
      const outdated = now.rows.filter((r) => r.userId && now.given.some((a) => a.id === r.id && a.outdated))
      // DSI-1: a changed API contract asks for the approval of the design again: the notice opens the design
      const documentId = (await phaseDocument(tx, specId, phase, false))?.id ?? e.documentId
      let told = 0
      let people: Approver[] | undefined
      for (const r of outdated) {
        const marked = await tx.named('specs.approvals.outdated_told')<{ id: string }>`
          update spec_phase_approvals set changed_told_at = ${new Date(env.now())} where id = ${r.id} and org_id = ${tx.orgId} and changed_told_at is null returning id`
        if (marked.length === 0) continue
        // SGN-8: whose turn it is again: the person a deputy gave it for, and who stands in for them now
        const step = now.steps.find((s) => s.id === r.stepId)
        people ??= await approversOf(tx, spec)
        await notifyPhase(env, tx, 'specs.phase.approval_outdated', spec, phase, documentId, null, [r.forUserId ?? r.userId!], `phase.outdated:${r.id}`, { stepName: r.stepName ?? '' }, { people, steps: step ? [step] : [] })
        told++
      }
      return told
    },
    { name: 'specs.approvals.outdated' },
  )
}

/**
 * SGN-1: when the steps that are open now opened: at the newest approval of the steps before them, or, for the first
 * ones, at the newest open review request (only the author knows when the text is ready). Null when nobody is waited
 * for yet: no request, or the phase was sent back since.
 */
function openedAt(now: Standing, requestedAt: Date | null, sentBackAt: Date | null): Date | null {
  const openOrder = now.progress.steps.find((s) => s.state === 'open')?.step.order
  if (openOrder === undefined) return null
  const before = new Set(now.steps.filter((s) => s.order < openOrder).map((s) => s.id))
  const counted = new Set(now.given.filter((a) => !a.outdated && before.has(a.stepId)).map((a) => a.id))
  const times = [...now.rows.filter((r) => counted.has(r.id)).map((r) => r.createdAt), ...(requestedAt ? [requestedAt] : [])].map((d) => new Date(d).getTime())
  if (times.length === 0) return null
  const at = Math.max(...times)
  return sentBackAt && new Date(sentBackAt).getTime() >= at ? null : new Date(at)
}

const DAY_MS = 86_400_000

/**
 * SGN-1: the people of a spec's open steps, reminded after each `remindAfterDays` days it stays their turn (never
 * someone who gave their approval). Returns how many people were asked to be told; the notifier's dedupe key makes a
 * second run of the same day tell nobody twice.
 */
export async function remindOpenSteps(env: ApprovalsEnv, orgId: string, specId: string): Promise<number> {
  if (!env.notifier || !(env.flagEnabled?.(APPROVAL_STEPS_FLAG, { orgId }) ?? true)) return 0
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const [live] = await tx.named('specs.approvals.remind_spec')<{ id: string }>`
        select s.id from specs s join spec_projects p on p.id = s.project_id and p.org_id = s.org_id
        where s.id = ${specId} and s.org_id = ${tx.orgId} and s.deleted_at is null and p.archived_at is null and not ${readOnlyRow(tx)}`
      if (!live) return 0
      const spec = await lockSpec(tx, specId)
      const days = spec.approvalPolicy.remindAfterDays
      const phase = isGatedFlow(spec.workflow.flow) ? (currentPhase(spec.workflow) as SpecPhase | null) : null
      if (!days || !phase || !hasSteps(spec.approvalPolicy, phase)) return 0
      const doc = await phaseDocument(tx, specId, phase, false)
      if (!doc) return 0
      const now = await standingOf(tx, spec, phase)
      const [last] = (await tx.named('specs.approvals.remind_since')<{ requestedAt: Date | null; sentBackAt: Date | null }>`
        select (select max(created_at) from spec_review_requests where org_id = ${tx.orgId} and spec_id = ${specId} and phase = ${phase} and closed_at is null) as "requestedAt",
          (select max(created_at) from spec_phase_reopens where org_id = ${tx.orgId} and spec_id = ${specId} and phase = ${phase} and cause = 'sent_back') as "sentBackAt"`) as [{ requestedAt: Date | null; sentBackAt: Date | null }]
      const since = openedAt(now, last.requestedAt, last.sentBackAt)
      if (!since) return 0
      const round = Math.floor((env.now() - since.getTime()) / (days * DAY_MS))
      if (round < 1) return 0
      const everyone = forPhase(await approversOf(tx, spec), phase)
      const people = idsOf(everyone)
      const anywhere = new Set(spec.approvalPolicy.allowSamePerson ? [] : now.given.filter((a) => !a.outdated).flatMap(peopleOfApproval))
      const told = new Set<string>()
      for (const { step, state } of now.progress.steps) {
        if (state !== 'open') continue
        const here = new Set(now.given.filter((a) => !a.outdated && a.stepId === step.id).flatMap(peopleOfApproval))
        const recipients = people(step).filter((id) => !anywhere.has(id) && !here.has(id) && !told.has(id))
        for (const id of recipients) told.add(id)
        await notifyPhase(env, tx, 'specs.phase.step_reminder', spec, phase, doc.id, null, recipients, `phase.remind:${spec.id}:${phase}:${step.id}:${since.getTime()}:${round}`, { stepName: step.name ?? '' }, { people: everyone, steps: [step], done: new Set([...anywhere, ...here]) })
      }
      return told.size
    },
    { name: 'specs.approvals.remind' },
  )
}

// ---- review requests ----

/** The steps whose people can be asked now: the open ones (a phase whose steps are all done waits for Finish approval: all). */
function askable(now: Standing): ApprovalStepRule[] {
  const open = now.stepped ? now.progress.steps.filter((s) => s.state === 'open').map((s) => s.step) : []
  return open.length > 0 ? open : now.steps
}

/**
 * Editors and up ask people who may approve the current phase to review it (step 7; with steps, the open ones). One request per phase in 10
 * minutes (429 `rate_limited` with `Retry-After`); 400 when a person named may not approve it.
 */
export async function requestReviewOf(env: ApprovalsEnv, actor: SpecsChangeActor, orgId: string, specId: string, phase: SpecPhase, userIds: readonly string[]): Promise<SpecReviewRequest> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const spec = await lockSpec(tx, specId)
      await (env.check ?? specsCheckOf())(tx, actor, 'document.read', { projectId: spec.projectId, specId })
      const role = await roleOn(tx, actor, spec.projectId)
      if (!role || ROLE_RANK[role] < ROLE_RANK.editor) throw new ApiError('forbidden', 'Editors, admins and owners can ask for review.')
      requireCurrent(spec.workflow, phase, new Date(env.now()).toISOString())
      const doc = await phaseDocument(tx, specId, phase, false)
      if (!doc) throw new ApiError('not_found', 'The spec has no document for this phase.')
      const people = forPhase(await approversOf(tx, spec), phase)
      const steps = askable(await standingOf(tx, spec, phase))
      const approvers = new Set(peopleOfSteps(people, steps).map((p) => p.userId))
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
      await notifyPhase(env, tx, 'specs.review.requested', spec, phase, doc.id, actor, userIds, `review:${specId}:${phase}:${window}`, undefined, { people, steps })
      return (await readRequests(tx, specId, { id }))[0] as SpecReviewRequest
    },
    { userId: actor.userId, name: 'specs.approvals.request_review' },
  )
}

async function readRequests(tx: OrgTx, specId: string, filter: { id?: string; open?: boolean } = {}, limit = 200): Promise<SpecReviewRequest[]> {
  const rows = await tx.named('specs.approvals.requests')<{ id: string; phase: SpecPhase; requestedBy: string | null; requestedByName: string | null; createdAt: Date; closedAt: Date | null }>`
    select r.id, r.phase, r.requested_by::text as "requestedBy", u.display_name as "requestedByName", r.created_at as "createdAt", r.closed_at as "closedAt"
    from spec_review_requests r left join users u on u.id = r.requested_by
    where r.org_id = ${tx.orgId} and r.spec_id = ${specId}
      and (${filter.id ?? null}::uuid is null or r.id = ${filter.id ?? null}::uuid)
      and (${filter.open ?? false} = false or r.closed_at is null)
    order by r.created_at desc, r.id desc limit ${limit}`
  // the names of the people asked, and who of them was a guest then
  const people =
    rows.length === 0
      ? []
      : await tx.named('specs.approvals.asked')<{ id: string; userId: string; displayName: string | null; guestDomain: string | null }>`
          select r.id::text as id, asked.user_id::text as "userId", left(u.display_name, 200) as "displayName", g.email_domain as "guestDomain"
          from spec_review_requests r cross join lateral unnest(r.requested_of) with ordinality asked(user_id, place)
            left join users u on u.id = asked.user_id left join lateral (${stayAt(tx, tx.fragment`asked.user_id`, tx.fragment`r.created_at`)}) g on true
          where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(rows.map((r) => r.id))}::uuid[]) order by r.id, asked.place`
  const askedOf = Map.groupBy(people, (p) => p.id)
  return rows.map((r) => ({
    id: r.id,
    phase: r.phase,
    requestedBy: r.requestedBy,
    requestedByName: r.requestedByName ? r.requestedByName.slice(0, 200) : null,
    requestedOf: (askedOf.get(r.id) ?? []).map(({ userId, displayName, guestDomain }) => ({ userId, displayName, ...(guestDomain ? { guest: { domain: guestDomain } } : {}) })),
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
type DeputyAct = NotificationPayload<'specs.phase.done_for_you'>['act']
type StepNotice = 'specs.phase.step_opened' | 'specs.phase.sent_back' | 'specs.phase.approval_outdated' | 'specs.phase.step_reminder'

/** What each notice about a phase says; null when the project is gone. */
async function phasePayload(tx: OrgTx, spec: SpecLocked, phase: SpecPhase, documentId: string, actor: Pick<SpecsActor, 'userId'> | null) {
  const [project] = await tx.named('specs.approvals.project_key')<{ key: string }>`select key from spec_projects where id = ${spec.projectId} and org_id = ${tx.orgId}`
  const [who] = actor ? await tx.named('specs.approvals.user_name')<{ displayName: string | null }>`select display_name as "displayName" from users where id = ${actor.userId}` : []
  return project ? { projectKey: project.key, specSlug: spec.slug, documentKind: phase, documentId, actorName: who?.displayName ? who.displayName.slice(0, 200) : null } : null
}

function notifyPhase(env: ApprovalsEnv, tx: OrgTx, type: PhaseNotice, spec: SpecLocked, phase: SpecPhase, documentId: string, actor: SpecsActor, recipients: readonly string[], dedupeKey: string, step?: undefined, also?: AlsoDeputies): Promise<void>
function notifyPhase(env: ApprovalsEnv, tx: OrgTx, type: StepNotice, spec: SpecLocked, phase: SpecPhase, documentId: string, actor: Pick<SpecsActor, 'userId'> | null, recipients: readonly string[], dedupeKey: string, step: { stepName: string }, also?: AlsoDeputies): Promise<void>
/**
 * Tells people about a phase, never the one who acted (`actor` null: nobody in particular did). `also`: it asks something
 * of them, so whoever stands in for them hears of it too, with a line that says for whom (SGN-8).
 */
async function notifyPhase(env: ApprovalsEnv, tx: OrgTx, type: PhaseNotice | StepNotice, spec: SpecLocked, phase: SpecPhase, documentId: string, actor: Pick<SpecsActor, 'userId'> | null, recipients: readonly string[], dedupeKey: string, step?: { stepName: string }, also?: AlsoDeputies): Promise<void> {
  const { notifier } = env
  if (!notifier) return
  const ids = [...new Set(recipients)].filter((id) => id !== actor?.userId)
  if (recipients.length === 0) return
  const payload = await phasePayload(tx, spec, phase, documentId, actor)
  if (!payload) return
  const tell = async (userIds: string[], why: { standsInFor?: string | null } = {}) => {
    const common = { orgId: tx.orgId, recipients: userIds, ...(actor ? { actorId: actor.userId } : {}), dedupeKey }
    if (step) await notifier.notify(tx, { ...common, type: type as StepNotice, payload: { ...payload, stepName: step.stepName, ...why } })
    else await notifier.notify(tx, { ...common, type: type as PhaseNotice, payload: { ...payload, ...why } })
  }
  if (ids.length > 0) await tell(ids)
  if (!also) return
  const roles = new Map(also.people.map((p) => [p.userId, p.role]))
  const mayAct = (deputyId: string, userId: string) => {
    const role = roles.get(userId) ?? null
    return role !== 'guest' && also.steps.some((s) => deputyMayApprove(s, { userId, role }, roles.get(deputyId) ?? null))
  }
  const deputies = await deputiesToTell(tx, recipients, spec.projectId, deputiesAt(env, tx.orgId), { except: [actor?.userId, ...(also.done ?? [])], mayAct })
  for (const d of deputies) await tell([d.userId], { standsInFor: d.forName })
}

/** Tells whoever was stood in for what was done in their name (SGN-8): an approval says it, and they are not there to read it. */
async function tellDoneFor(env: ApprovalsEnv, tx: OrgTx, act: DeputyAct, spec: SpecLocked, phase: SpecPhase, documentId: string, actor: SpecsActor, forUserId: string | null, stepName: string | null | undefined, id: string): Promise<void> {
  if (!env.notifier || !forUserId || forUserId === actor.userId) return
  const payload = await phasePayload(tx, spec, phase, documentId, actor)
  if (payload) await env.notifier.notify(tx, { orgId: tx.orgId, recipients: [forUserId], actorId: actor.userId, dedupeKey: `phase.done_for:${id}`, type: 'specs.phase.done_for_you', payload: { ...payload, act, stepName: stepName ?? '' } })
}

/** Whose deputies hear of a request: `people` with their roles, the steps it is about, and who gave their approval. */
interface AlsoDeputies {
  people: readonly Approver[]
  steps: readonly Who[]
  done?: ReadonlySet<string>
}

// ---- reads ----

/**
 * Whether the document of `phase` still holds what the spec was created with: never edited, and nothing in it but the
 * template's headings, hints and placeholders. Approving it would approve an empty document, so the page offers writing
 * it first.
 */
async function stillStarter(tx: OrgTx, specId: string, phase: string): Promise<boolean> {
  const [doc] = await tx.named('specs.approvals.starter')<FirstText>`
    select s.project_id as "projectId", s.title, s.type, left(d.markdown, 65536) as markdown
    from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.kind = ${phase} and d.deleted_at is null and d.revision = 1`
  return doc !== undefined && isStarterText(tx, phase as SpecDocKind, doc)
}

/** The documents of a spec in the order they are written, where no flow orders them (a Quick spec). */
const WRITING_ORDER: readonly SpecPhase[] = ['requirements', 'bugfix', 'design', 'tasks']

/** The first document of a Quick spec that nobody wrote. Null too while suggestions wait in it or in one before it: somebody reads those first. */
async function firstUnwritten(tx: OrgTx, specId: string, docs: ReadonlyArray<{ id: string; kind: string; revision: number }>, suggested: (documentId: string) => boolean): Promise<SpecPhase | null> {
  for (const phase of WRITING_ORDER) {
    const doc = docs.find((d) => d.kind === phase)
    if (!doc) continue
    if (suggested(doc.id)) return null
    // an edited document is a written one, so its text is not read
    if (doc.revision === 1 && (await stillStarter(tx, specId, phase))) return phase
  }
  return null
}

/** The spec's approvals for the workflow bar and the Approvals panel (the caller's transaction); `openPoints`: with the open points that concern it; `coverage`: with the requirements without a source; `deputies`: the moment at which who stands in for whom counts. */
export async function readApprovals(tx: OrgTx, actor: SpecsActor, specId: string, { sources = false, coverage = false, openPoints = false, deputies = null }: { sources?: boolean; coverage?: boolean; openPoints?: boolean; deputies?: DeputiesAt } = {}): Promise<SpecApprovals> {
  const spec = await lockSpec(tx, specId, { forUpdate: false })
  const workflow = spec.workflow
  const gated = isGatedFlow(workflow.flow)
  const cur = currentPhase(workflow)
  const role = await roleOn(tx, actor, spec.projectId)
  const may = sourceMayApprove(actor)
  const { allowSamePerson } = spec.approvalPolicy
  const people = await approversOf(tx, spec)
  const roles = new Map(people.flatMap((p) => (p.role === 'guest' ? [] : [[p.userId, p.role] as const])))
  const acting: Acting = { userId: actor.userId, role, standsInFor: role ? (await standsInFor(tx, actor.userId, spec.projectId, deputies)).map((p) => ({ ...p, role: roles.get(p.userId) ?? null })) : [] }
  const belongs = (step: Who) => may && belongsTo(acting)(step)
  const untilOf = (userId: string | null) => {
    const p = userId === null ? undefined : acting.standsInFor.find((x) => x.userId === userId)
    return p ? { standsInFor: { userId: p.userId, displayName: p.displayName, until: p.until } } : {}
  }
  const managesPolicy = actor.source === 'person' && runsProject(role)
  const open = await openApprovals(tx, specId)
  const openRequests = await readRequests(tx, specId, { open: true })
  const docs = await tx.named('specs.approvals.documents')<{ id: string; kind: string; name: string | null; revision: number }>`
    select id, kind, name, revision::float8 as revision from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and deleted_at is null order by ${nameOrder(tx, tx.fragment`name`)}`
  // what the Approve dialog shows of each document: its pending suggestions and open comment threads
  const counts = await tx.named('specs.approvals.blocking_counts')<{ documentId: string; suggestions: number; comments: number }>`
    select d.id::text as "documentId",
      (select count(*)::int from spec_suggestions s where s.org_id = d.org_id and s.document_id = d.id and s.status = 'pending') as suggestions,
      (select count(*)::int from spec_comment_threads c where c.org_id = d.org_id and c.document_id = d.id and c.status = 'open') as comments
    from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.deleted_at is null`
  const starter = gated && cur ? await stillStarter(tx, specId, cur) : false
  const nextToWrite = gated ? null : await firstUnwritten(tx, specId, docs, (id) => (counts.find((c) => c.documentId === id)?.suggestions ?? 0) > 0)
  // REG-3: what rests on a draft or a replaced file
  const restsOn = sources ? await draftSourcesOf(tx, actor, docs.map((d) => d.id)) : new Map<string, RestsOn>()
  // TRC-2: what changed since somebody looked
  const changed = sources ? await changedSourcesOf(tx, docs.map((d) => d.id)) : new Map<string, number>()
  // TRC-7: what has no source, where the project wants one for every requirement
  const missing = coverage ? await missingInSpec(tx, { id: specId, projectId: spec.projectId }) : 0
  const flow = (gated ? flowPhases(workflow.flow) : []) as SpecPhase[]
  const standings = new Map(flow.map((phase) => [phase, standingFrom(spec.approvalPolicy, phase, open.filter((a) => a.phase === phase))]))
  const phases = gated
    ? flow.map((phase) => {
        const approvedAt = workflow.approvals[phase]?.approvedAt ?? null
        const state = approvedAt ? ('approved' as const) : phase === cur ? ('current' as const) : ('waiting' as const)
        const now = standings.get(phase)!
        // an approved phase holds the text its approvals approved
        const outdated = new Set(approvedAt ? [] : now.given.filter((a) => a.outdated).map((a) => a.id))
        const approvals = now.rows.map((r) => approvalJson(r, { outdated: outdated.has(r.id), earlierText: !approvedAt && r.textChanged && !outdated.has(r.id) }))
        const mine = now.rows.filter(mayTakeBack(acting))
        const byDeputy = mine.find((a) => a.forUserId === actor.userId)
        const canApprove = now.steps.some(belongs)
        const progress = now.stepped ? now.progress : { ...now.progress, steps: now.progress.steps.map((s) => ({ ...s, state: 'open' as const })) }
        const turn = may && state === 'current' ? turnToApprove(progress, givenForTurn(now), approverOf(acting), { allowSamePerson }) : null
        /** What an approval of the caller in one step would be. */
        const turnIn = (step: ApprovalStepRule) => {
          const here = may && turn ? turnToApprove(progress, now.given, approverOf(acting), { allowSamePerson, stepId: step.id }) : null
          return { mayApprove: here !== null, ...(here ? untilOf(here.forUserId) : {}) }
        }
        const doc = docs.find((d) => d.kind === phase)
        const count = doc ? counts.find((c) => c.documentId === doc.id) : undefined
        const changedSources = sumOf([...(doc ? [doc.id] : []), ...(phase === 'design' ? docs.flatMap((d) => (d.kind === 'contract' ? [d.id] : [])) : [])].map((id) => changed.get(id) ?? 0))
        return {
          phase,
          state,
          approvedAt,
          documentId: doc?.id ?? null,
          approvals,
          reviewRequests: openRequests.filter((r) => r.phase === phase),
          mayApprove: turn !== null,
          mayReopen: may && (roleMayReopen(spec.approvalPolicy, actor.userId, role, phase) || canApprove) && (state === 'approved' || approvals.length > 0),
          approvedByMe: mine.length > 0,
          ...(turn ? untilOf(turn.forUserId) : {}),
          ...(byDeputy ? { approvedForMe: { userId: byDeputy.userId, displayName: byDeputy.displayName?.slice(0, 200) ?? null } } : {}),
          mayFinish: state === 'current' && canApprove && approvals.length > 0 && now.progress.complete && !lacksNewestText(now),
          revision: doc ? doc.revision : null,
          ...(state === 'current' ? { starter } : {}),
          pendingSuggestions: count?.suggestions ?? 0,
          openComments: count?.comments ?? 0,
          ...(doc && restsOn.has(doc.id) ? { restsOn: restsOn.get(doc.id)! } : {}),
          ...(changedSources > 0 ? { changedSources } : {}),
          ...(phase === 'requirements' && missing > 0 ? { withoutSource: missing } : {}),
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
          ...(now.stepped
            ? {
                progress: { count: now.count, required: now.required },
                steps: now.progress.steps.map((s) => ({
                  id: s.step.id,
                  name: s.step.name ?? '',
                  order: s.step.order,
                  // an approved phase is done, whatever its policy became since
                  state: approvedAt ? ('done' as const) : state === 'waiting' ? ('waiting' as const) : s.state,
                  count: s.count,
                  required: s.step.required,
                  people: idsOf(forPhase(people, phase))(s.step).length,
                  mine: belongsTo(acting)(s.step),
                  ...turnIn(s.step),
                })),
                maySendBack: state === 'current' && now.progress.steps.some((s) => s.state === 'open' && belongs(s.step)),
              }
            : {}),
        }
      })
    : []
  const historyApprovals = await tx.named('specs.approvals.history')<ApprovalRow>`
    select ${APPROVAL_COLUMNS(tx)} from spec_phase_approvals a left join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and a.spec_id = ${specId} order by a.created_at desc, a.id desc limit ${APPROVAL_LIMITS.historyListed}`
  // the people Request review offers: of the current phase, with steps of its open ones
  const current = cur ? standings.get(cur as SpecPhase) : undefined
  const approvers = peopleOfSteps(cur ? forPhase(people, cur as SpecPhase) : people.filter((p) => !p.guest), current ? askable(current) : [spec.approvalPolicy])
  const deputiesOfApprovers = await deputiesOf(tx, approvers.filter((p) => !p.guest).map((p) => p.userId), spec.projectId, deputies)
  // who may approve for them in one of the steps they are asked in
  const standInsFor = (p: Approver) => {
    const steps = current ? askable(current) : [spec.approvalPolicy]
    const found = p.role === 'guest' ? [] : (deputiesOfApprovers.get(p.userId) ?? []).filter((d) => steps.some((s) => deputyMayApprove(s, { userId: p.userId, role: p.role as SpecsRole }, roles.get(d.userId) ?? null)))
    return found.length > 0 ? { deputies: found.slice(0, 20) } : {}
  }
  const short = managesPolicy
    ? flow.flatMap((phase) => {
        const now = standings.get(phase)!
        if (workflow.approvals[phase]) return []
        return shortSteps(now.steps, idsOf(forPhase(people, phase)), { allowSamePerson, given: now.given }).map((s) => ({ phase, ...(s.stepId === DEFAULT_STEP_ID ? {} : { id: s.stepId }), name: s.name ?? '', people: s.people, required: s.required }))
      })
    : []
  const points = openPoints && gated ? await openPointsOfSpec(tx, specId, DECIDED_KINDS, APPROVAL_LIMITS.openPointsListed) : null
  const assumptions = openPoints && gated ? await openPointsOfSpec(tx, specId, ['assumption'], APPROVAL_LIMITS.openPointsListed) : null
  const proposed = openPoints && gated ? await openPointsOfSpec(tx, specId, [...DECIDED_KINDS, 'assumption'], APPROVAL_LIMITS.openPointsListed, 'proposed') : null
  const sendBacks = await readSendBacks(tx, specId)
  const reopens = await tx.named('specs.approvals.reopens')<{ id: string; phase: SpecPhase; reopenedBy: string | null; reopenedByName: string | null; forUserId: string | null; forName: string | null; source: SpecPhaseReopen['source']; cause: 'person' | 'suggestion'; reason: string | null; phases: string | string[]; changeRequest: SpecPhaseReopen['changeRequest'] | null; urgentFix: SpecPhaseReopen['urgentFix'] | null; createdAt: Date }>`
    select r.id, r.phase, r.reopened_by::text as "reopenedBy", ${deciderName(tx, tx.fragment`u.display_name`, tx.fragment`r.reopened_by`)} as "reopenedByName", ${FOR_WHOM(tx)}, r.source, r.cause, r.reason, r.phases::text as phases, r.created_at as "createdAt",
      case when c.id is not null then jsonb_build_object('number', c.number, 'key', 'CR-' || c.number, 'title', c.title) end as "changeRequest",
      case when f.id is not null then jsonb_build_object('id', f.id, 'text', f.body) end as "urgentFix"
    from spec_phase_reopens r left join users u on u.id = r.reopened_by
      left join change_requests c on c.org_id = r.org_id and c.id = r.change_request_id left join urgent_fixes f on f.org_id = r.org_id and f.id = r.urgent_fix_id
    where r.org_id = ${tx.orgId} and r.spec_id = ${specId} and r.cause <> 'sent_back' order by r.created_at desc, r.id desc limit ${APPROVAL_LIMITS.historyListed}`
  return {
    specId,
    gated,
    policy: spec.approvalPolicy,
    workflow: workflow as SpecApprovals['workflow'],
    currentPhase: (cur as SpecPhase | null) ?? null,
    rehearsal: gated ? await rehearsalState(tx, specId) : null,
    ...(points ? { openPoints: { count: points.n, items: points.items } } : {}),
    ...(assumptions ? { assumptions: { count: assumptions.n, items: assumptions.items } } : {}),
    ...(proposed ? { proposedPoints: { count: proposed.n, items: proposed.items } } : {}),
    phases,
    ...(nextToWrite ? { nextToWrite } : {}),
    mayManagePolicy: managesPolicy,
    mayRequestReview: !!role && ROLE_RANK[role] >= ROLE_RANK.editor,
    approverCount: approvers.length,
    approvers: approvers.map((p) => ({ userId: p.userId, displayName: p.displayName, ...(p.guest ? { guest: { domain: p.guest.domain } } : {}), ...standInsFor(p) })).sort((x, y) => compareNames(x.displayName, y.displayName) || x.userId.localeCompare(y.userId)).slice(0, 500),
    history: {
      approvals: historyApprovals.map((a) => approvalJson(a)),
      reopens: reopens.map((r) => ({
        id: r.id,
        phase: r.phase,
        reopenedBy: r.reopenedBy,
        reopenedByName: r.reopenedByName ? r.reopenedByName.slice(0, 200) : null,
        ...(r.forUserId ? { standingInFor: { userId: r.forUserId, displayName: r.forName } } : {}),
        source: r.source,
        cause: r.cause,
        reason: r.reason,
        phases: parseUuidArray(r.phases) as SpecPhase[],
        createdAt: iso(r.createdAt) as string,
        ...(r.changeRequest ? { changeRequest: r.changeRequest } : {}),
        ...(r.urgentFix ? { urgentFix: r.urgentFix } : {}),
      })),
      reviewRequests: await readRequests(tx, specId),
      ...(sendBacks.length > 0 ? { sendBacks } : {}),
    },
    ...(short.length > 0 ? { shortSteps: short } : {}),
  }
}

// ---- what a guest is shown (SGN-2) ----

/** What an approval is about for a guest who may give one: `GuestDocumentDetail.signing`, without how it is written. */
export interface GuestSigning {
  phase: SpecPhase
  state: GuestApprovalState
  revision: number
  contracts: Array<{ documentId: string; name: string; revision: number }>
  steps: Array<{ id: string; name: string }>
  waitingFor: string[]
  maySendBack: boolean
  earlierApprovals?: EarlierApprovals
  mayWithdraw: boolean
  /** SGN-1: sent back, and nobody has asked for a review or approved since. */
  sentBackAt?: string
  approvals: SpecPhaseApproval[]
  count: number
  required: number
  /** `membersOnly`: open comments that the guest does not see. */
  blockedBy: { comments: number; membersOnly?: number; suggestions: number; openPoints: number; sources?: number; impact?: true }
  /** SGN-11: every approval of the spec is signed, with one of these meanings. */
  signature?: SignatureRule
}

/**
 * Where the approval of each document stands for a guest, by document id: only of documents that are the text of a
 * phase they are asked to approve. In the organisation's transaction, after the check of the guest; `documents` are
 * what `guestDocuments()` answered for them. `openPoints`: with the number of the open points that keep them from
 * approving (each spec is a query of its own, so the page of one document asks for it and the list does not).
 */
export async function readGuestSigning(tx: OrgTx, actor: SpecsActor, documents: readonly GuestDocument[], { openPoints = false, impact = false, oddities = false }: { openPoints?: boolean; impact?: boolean; oddities?: boolean } = {}): Promise<Map<string, GuestSigning>> {
  const out = new Map<string, GuestSigning>()
  const asked = documents.filter((d) => d.role === 'approver' && d.specId !== null && PHASE.test(d.kind))
  if (asked.length === 0 || !sourceMayApprove(actor)) return out
  // a guest's page lists all of theirs: everything is read at once, not spec by spec
  const specIds = uuidArray([...new Set(asked.map((d) => d.specId!))])
  const specs = await tx.named('specs.approvals.guest_specs')<SpecRow>`select ${SPEC_COLUMNS(tx)} from specs where org_id = ${tx.orgId} and id = any(${specIds}::uuid[]) and deleted_at is null`
  const open = Map.groupBy(
    await tx.named('specs.approvals.guest_open')<ApprovalRow>`
      select ${APPROVAL_COLUMNS(tx)} from spec_phase_approvals a left join users u on u.id = a.user_id
      where a.org_id = ${tx.orgId} and a.spec_id = any(${specIds}::uuid[]) and a.withdrawn_at is null order by a.created_at, a.id`,
    (a) => a.specId,
  )
  const texts = await tx.named('specs.approvals.guest_texts')<{ documentId: string; specId: string; kind: string; name: string; revision: number; suggestions: number }>`
    select d.id::text as "documentId", d.spec_id::text as "specId", d.kind, coalesce(d.name, '') as name, d.revision::float8 as revision,
      (select count(*)::int from spec_suggestions g where g.org_id = d.org_id and g.document_id = d.id and g.status = 'pending') as suggestions
    from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id = any(${specIds}::uuid[]) and d.deleted_at is null order by ${nameOrder(tx, tx.fragment`d.name`)}, d.id`
  const sentBack = await tx.named('specs.approvals.guest_sent_back')<{ specId: string; phase: string; at: Date }>`
    select r.spec_id::text as "specId", r.phase, max(r.created_at) as at from spec_phase_reopens r
    where r.org_id = ${tx.orgId} and r.spec_id = any(${specIds}::uuid[]) and r.cause = 'sent_back'
      and not exists (select 1 from spec_review_requests q where q.org_id = r.org_id and q.spec_id = r.spec_id and q.phase = r.phase and q.created_at > r.created_at)
      and not exists (select 1 from spec_phase_approvals a where a.org_id = r.org_id and a.spec_id = r.spec_id and a.phase = r.phase and a.created_at > r.created_at)
    group by r.spec_id, r.phase`
  const contracts = Map.groupBy(texts.filter((d) => d.kind === 'contract'), (d) => d.specId)
  const blocks = specs.some((s) => policyOf(s.approvalPolicy, s.approvalSteps).blockOnChangedSources)
  const changed = blocks ? await changedSourcesOf(tx, texts.map((d) => d.documentId)) : new Map<string, number>()
  const comments = await openThreadsOf(tx, texts.map((d) => d.documentId))
  const phasesOfSpec = await guestPhases(tx, actor.userId, new Map([...contracts].map(([specId, list]) => [specId, list.length])))
  const bySpec = new Map(specs.map((row) => [row.id, specOf(row)]))
  const byDocument = new Map(texts.map((d) => [d.documentId, d]))
  for (const doc of asked) {
    const spec = bySpec.get(doc.specId!)
    const text = byDocument.get(doc.documentId)
    const phase = doc.kind as SpecPhase
    if (!spec || !text || !isGatedFlow(spec.workflow.flow) || !(flowPhases(spec.workflow.flow) as SpecPhase[]).includes(phase)) continue
    const may = phasesOfSpec.get(spec.id)?.has(phase) === true
    const now = standingFrom(spec.approvalPolicy, phase, (open.get(spec.id) ?? []).filter((a) => a.phase === phase))
    const belongs = (step: Who) => roleMayApprove(step, actor.userId, 'guest')
    const own = now.given.filter((a) => a.userId === actor.userId)
    if (!((may && now.steps.some(belongs)) || own.length > 0)) continue
    const approved = spec.workflow.approvals[phase] !== undefined
    const current = !approved && currentPhase(spec.workflow) === phase
    const turn = !current || !may ? false : now.stepped ? turnToApprove(now.progress, now.given, { userId: actor.userId, mayApprove: belongs }, { allowSamePerson: spec.approvalPolicy.allowSamePerson }) !== null : own.length === 0
    // a member may skip a document nobody wrote; from a guest that would be an agreement to an empty text
    const unwritten = turn && text.revision === 1 && (await stillStarter(tx, spec.id, phase))
    const state: GuestApprovalState = approved ? 'approved' : !current || unwritten ? 'later' : turn ? (own.some((a) => a.outdated) ? 'changed' : 'turn') : own.some((a) => !a.outdated) ? 'given' : 'waiting'
    const outdated = new Set(approved ? [] : now.given.filter((a) => a.outdated).map((a) => a.id))
    // somebody who may no longer approve the design (a contract they cannot read) is not told of its contracts either
    const seen = phase === 'design' && may ? (contracts.get(spec.id) ?? []) : []
    const suggestions = sumOf([text, ...seen].map((d) => d.suggestions))
    const threads = spec.approvalPolicy.blockOnOpenComments ? [text, ...seen].flatMap((d) => comments.get(d.documentId) ?? []) : []
    const membersOnly = sumOf(threads.map((d) => d.membersOnly))
    const sources = spec.approvalPolicy.blockOnChangedSources ? sumOf([text, ...seen].map((d) => changed.get(d.documentId) ?? 0)) : 0
    const back = current ? sentBack.find((r) => r.specId === spec.id && r.phase === phase) : undefined
    out.set(doc.documentId, {
      phase,
      state,
      revision: text.revision,
      contracts: seen.map(({ documentId, name, revision }) => ({ documentId, name, revision })),
      steps: now.stepped ? now.steps.filter(belongs).map((s) => ({ id: s.id, name: s.name ?? '' })) : [],
      waitingFor: state === 'waiting' ? openStepNames(now.progress) : [],
      maySendBack: current && now.stepped && may && now.progress.steps.some((s) => s.state === 'open' && belongs(s.step)),
      ...(spec.approvalPolicy.earlierApprovals ? { earlierApprovals: spec.approvalPolicy.earlierApprovals } : {}),
      mayWithdraw: !approved && may && own.length > 0,
      ...(back ? { sentBackAt: iso(back.at) as string } : {}),
      approvals: now.rows.map((r) => approvalJson(r, { outdated: outdated.has(r.id) })),
      count: now.count,
      required: now.required,
      ...(spec.approvalPolicy.signature ? { signature: spec.approvalPolicy.signature } : {}),
      blockedBy: {
        comments: sumOf(threads.map((d) => d.threads)) - membersOnly,
        ...(membersOnly > 0 ? { membersOnly } : {}),
        suggestions: spec.approvalPolicy.blockOnPendingSuggestions ? suggestions : 0,
        openPoints: openPoints ? (await blockingPoints(tx, spec)).count : 0,
        ...(sources > 0 ? { sources } : {}),
        ...(impact && current && impactMustBeLookedAt(spec, phase) && !isLookedAt(await readImpact(tx, spec, { userId: actor.userId, readsTests: false, readsOddities: openPoints && oddities, isGuest: true })) ? { impact: true as const } : {}),
      },
    })
  }
  return out
}

// ---- somebody leaves ----

/**
 * Somebody leaves the organisation, or this project: every spec that they approved or that asks them, held at once and in one order, before
 * anything of it and before the work items. Two who leave at the same moment, and whoever approves one of the specs meanwhile, come one after
 * the other and never wait for each other. Call it first; `withdrawStaleApprovals` and `forgetApprover` follow.
 */
export async function holdSpecsOfLeaver(tx: OrgTx, userId: string, projectId: string | null = null): Promise<void> {
  // whoever changes a project has it before its specs; who takes somebody out of one project has that one by now
  if (projectId === null) await lockProjectsOf(tx, userId)
  await tx.named('specs.approvals.leaver_specs')`
    select 1 from specs s where s.org_id = ${tx.orgId} and (${projectId}::uuid is null or s.project_id = ${projectId}::uuid) and (
      jsonb_exists(s.approval_policy -> 'approvers', ${userId}::text) or strpos(s.approval_steps::text, ${userId}) > 0
      or exists (select 1 from spec_review_requests q where q.org_id = s.org_id and q.spec_id = s.id and ${userId}::uuid = any(q.requested_of))
      or exists (select 1 from spec_phase_approvals a where a.org_id = s.org_id and a.spec_id = s.id and a.withdrawn_at is null and (a.user_id = ${userId}::uuid or a.for_user_id = ${userId}::uuid)))
    order by s.id for no key update`
}

/**
 * A person who left the organisation, or this project, is no longer named in its policies and its review requests (a request of only
 * them goes): nothing waits for somebody who cannot come. Call it after `withdrawStaleApprovals`, which reads the policies.
 */
export async function forgetApprover(tx: OrgTx, userId: string, projectId: string | null = null): Promise<void> {
  const here = projectId ? tx.fragment`and project_id = ${projectId}` : tx.fragment``
  await tx.named('specs.approvals.policy_forget')`
    update specs set approval_policy = jsonb_set(approval_policy, '{approvers}', (approval_policy -> 'approvers') - ${userId}::text)
    where org_id = ${tx.orgId} ${here} and jsonb_exists(approval_policy -> 'approvers', ${userId}::text)`
  const stepped = await tx.named('specs.approvals.steps_naming')<{ id: string; approvalSteps: unknown }>`
    select id, approval_steps as "approvalSteps" from specs
    where org_id = ${tx.orgId} ${here} and approval_steps is not null and strpos(approval_steps::text, ${userId}) > 0 for no key update`
  for (const row of stepped) {
    const rules = withoutPerson(row.approvalSteps, userId)
    if (rules) await tx.named('specs.approvals.steps_forget')`update specs set approval_steps = ${rules}::jsonb where id = ${row.id} and org_id = ${tx.orgId}`
  }
  await tx.named('specs.approvals.requests_forget')`
    update spec_review_requests set requested_of = array_remove(requested_of, ${userId}::uuid)
    where org_id = ${tx.orgId} ${here} and ${userId}::uuid = any(requested_of) and cardinality(requested_of) > 1`
  await tx.named('specs.approvals.requests_forget_only')`
    delete from spec_review_requests where org_id = ${tx.orgId} ${here} and requested_of = array[${userId}::uuid]`
}

// ---- start ----

/**
 * main.ts: registers SPC-04's check for decisions on an approved document and the organisation removal hook (an
 * approver who leaves the organisation loses their open approvals), and SGN-11's guard of releases with a signed approval.
 * Returns a function that removes them (tests).
 */
export function startApprovals(env: ApprovalsEnv): () => void {
  const offCheck = registerLockedDecisionCheck(lockedDecisionCheck(env))
  const eventsOf = (audit: SpecsEventContext['audit']): SpecsEventContext => ({ audit, ...(env.events.onActivityJob ? { onActivityJob: env.events.onActivityJob } : {}) })
  const offRemoved = registerOnMemberRemoved('specs.approvals', async (tx, e) => {
    await holdSpecsOfLeaver(tx, e.userId)
    await withdrawStaleApprovals(tx, eventsOf(e.audit), { userIds: [e.userId] }, e.at)
    await forgetApprover(tx, e.userId)
    await forgetPersonInTemplates(tx, e.userId)
    await endDeputiesOfLeaver(tx, env.notifier, e)
  })
  // an organisation admin demoted, or an owner: their effective role on projects without a role of their own drops
  const offRoleChanged = registerOnMemberRoleChanged('specs.approvals', async (tx, e) => {
    await withdrawStaleApprovals(tx, eventsOf(e.audit), { userIds: [e.userId] }, e.at)
  })
  const offRightsLost = registerOnRightsLost('specs.approvals', async (tx, e) => {
    await withdrawStaleApprovals(tx, env.events, { userIds: e.userIds }, e.at)
  })
  // SGN-11: what a signed approval stands on is not deleted
  const offReleases = registerReleaseGuard('specs.signatures', keepSignedRelease)
  onDocumentMaterialized('specs.approvals.outdated', async (e) => {
    await tellOutdatedApprovers(env, e)
  })
  return () => {
    offCheck()
    offRemoved()
    offRoleChanged()
    offRightsLost()
    offReleases()
    offDocumentMaterialized('specs.approvals.outdated')
  }
}

// ---- routes ----

type R = typeof SPECS_APPROVAL_ROUTES

export function approvalActorOf(ctx: RequestContext): SpecsChangeActor {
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
        const actor = approvalActorOf(ctx)
        return readApprovals(orgScope(ctx).tx, actor, params.specId, {
          sources: deps.flags.isEnabled('specs.requirement_sources', { orgId: params.orgId }),
          coverage: coverageOn(deps.flags, params.orgId, actor.userId),
          openPoints: deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId: params.orgId, userId: actor.userId }),
          deputies: deputiesAt(env(), params.orgId),
        })
      },
    },

    'specs.approvals.candidates': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return approvalCandidates(orgScope(ctx).tx, approvalActorOf(ctx), params.specId)
      },
    },

    'specs.approvals.updatePolicy': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body: { expected, ...body } }) {
        const patch = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) as PolicyPatch
        return updatePolicyOf(env(), orgScope(ctx).tx, approvalActorOf(ctx), params.specId, patch, expected as PolicyPatch | undefined)
      },
    },

    'specs.phases.approve': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return approvePhaseOf(env(), approvalActorOf(ctx), params.orgId, params.specId, params.phase, { revision: body.revision, note: body.note, stepId: body.stepId, contracts: body.contracts })
      },
    },

    'specs.phases.sendBack': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return sendBackPhaseOf(env(), commentsEnv(deps), approvalActorOf(ctx), params.orgId, params.specId, params.phase, body.reason.trim())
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
        return reopenPhaseOf(env(), approvalActorOf(ctx), params.orgId, params.specId, params.phase, body)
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
