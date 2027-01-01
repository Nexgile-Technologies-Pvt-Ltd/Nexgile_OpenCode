/**
 * Approvals of a spec's phases (SPC-07): the approval policy, approve, withdraw, Finish approval, reopen and review
 * requests. A spec's `workflow` stays the desktop's `SpecWorkflowState` (only `approvedAt` per phase); who approved,
 * which version and why it was withdrawn are here.
 *
 * GET   /api/v1/orgs/:orgId/specs/:specId/approvals                            specs.approvals.get              specs.document.read
 * GET   /api/v1/orgs/:orgId/specs/:specId/approval-candidates                  specs.approvals.candidates       owners and admins of the project
 * PATCH /api/v1/orgs/:orgId/specs/:specId/approval-policy                      specs.approvals.updatePolicy     owners and admins of the project
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/approve                specs.phases.approve             the policy (30 a minute)
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/approvals/withdraw     specs.phases.withdrawApproval    the approver (30 a minute)
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/finish                 specs.phases.finish              the policy (30 a minute)
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/reopen                 specs.phases.reopen              owners, admins and the policy (30 a minute)
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/review-requests        specs.phases.requestReview       editors and up (one a phase per 10 minutes)
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/send-back              specs.phases.sendBack            who may approve in an open step (30 a minute)
 *
 * A person may approve a phase when their effective project role is in `approverRoles`, or their id is in `approvers`
 * and their role is at least `editor`. A phase is approved when its open approvals reach `required`; its document is
 * then read-only for everyone until the phase is reopened. An agent or an automation never approves; an API token or
 * an MCP client only with the scope `specs:approve` (PLT-14), for a person who may.
 *
 * DSI-1: a spec's API contracts belong to its Design phase. They are approved, locked and reopened with it, and the
 * approval says how many breaking changes each has against its last approved version. With
 * `requireBreakingChangeReasons` the approver gives a reason for each of them (409 `conflict`, reason
 * `breaking_change_reasons_missing`).
 *
 * TRC-2: with `blockOnChangedSources` a phase is not approved while the file or the lines of code that a source of its
 * document names changed and nobody looked at it (409 `changed_sources`); `changedSources` says how many there are.
 *
 * IMP-1: with `requireImpactLookedAt` the Design phase is not approved while nobody looked at what the spec touches, or
 * entries of its impact report have no mark (409 `impact_not_looked_at`, with their number).
 *
 * IMP-4: with `requireBreakingChangePlans` the Design phase is not approved while a contract breaks those who call its API
 * and has no plan for it: a version, a day and who is told (409 `conflict`, reason `breaking_change_plan_missing`).
 *
 * SGN-1: a policy may have `steps`, for every phase or for one (`phases`): ordered groups with a number of approvals
 * each (the rules are @nexgile/spec-model's `approval-steps`). Every field of it is optional, in the policy and in the
 * answers, so a spec without steps reads as it did before; `required` and `count` are then the totals of all steps.
 *
 * SGN-11: with `signature` every approval is signed (`specs-signatures.ts`): `approve` then answers 409 `signature_required`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { ApprovalSignature, SignatureRule } from './specs-signature-parts.ts'
import { ApiChangePlan } from './specs-api-callers.ts'
import { SpecWorkflow } from './specs.ts'

/** The phases a flow can have (`flowPhases` of @nexgile/spec-model). */
export const SPEC_PHASES = ['requirements', 'bugfix', 'design', 'tasks'] as const
export type SpecPhase = (typeof SPEC_PHASES)[number]
export const SpecPhaseSchema = z.enum(SPEC_PHASES)
/** Whether a document of this kind is the text of a phase, which is what somebody approves. */
export const isSpecPhase = (kind: string): kind is SpecPhase => (SPEC_PHASES as readonly string[]).includes(kind)

/** The roles a policy may name: approving locks a document, so only roles that may edit it. */
export const APPROVER_ROLES = ['owner', 'admin', 'editor'] as const
export type ApproverRole = (typeof APPROVER_ROLES)[number]

/** The scope an API token or MCP client needs to approve, withdraw, finish or reopen (PLT-14). */
export const SPECS_APPROVE_SCOPE = 'specs:approve'

/** Limits of SPC-07 step 10. */
export const APPROVAL_LIMITS = {
  /** Approvals, reopenings and returns of a spec that its history names, the newest of each: a page that has so many says that there may be more. */
  historyListed: 200,
  noteChars: 2000,
  reasonChars: 500,
  /** Approve, withdraw, Finish and reopen, per person and minute (each route counts its own). */
  perMinute: 30,
  /** One review request per phase in this many minutes. */
  reviewRequestMinutes: 10,
  reviewRequestPeople: 20,
  approvers: 50,
  /** DSI-1: the different reasons for breaking changes one approval gives, and the changes a stored one names. */
  contractReasons: 100,
  contractReasonChanges: 10,
  requiredMin: 1,
  requiredMax: 5,
  /** SGN-1: the steps of a phase, the characters of a step's name, and the days between two reminders. */
  steps: 10,
  stepNameChars: 60,
  reminderDaysMax: 30,
  /** The approvals of all steps of a phase together (`steps` × `requiredMax`). */
  requiredInAll: 50,
  /** REG-1.3: the open points of a spec that its approvals name (`openPoints.count` counts them all). */
  openPointsListed: 20,
} as const

const MULTI_LINE = /^(?:[^\p{Cc}]|[\t\n\r])*$/u
const text = (max: number) => z.string().max(max).regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })

/** RPL-2: see `SpecApprovals.rehearsal`, and `details.reason` of 409 `rehearsal_missing`. */
export const REHEARSAL_STATES = ['held', 'failed', 'none', 'no_checks'] as const
export type RehearsalState = (typeof REHEARSAL_STATES)[number]

const WHO = {
  approverRoles: z.array(z.enum(APPROVER_ROLES)).max(APPROVER_ROLES.length).refine((r) => new Set(r).size === r.length, { message: 'must not repeat a role' }),
  approvers: z.array(Id).max(APPROVAL_LIMITS.approvers).refine((a) => new Set(a).size === a.length, { message: 'must not repeat a person' }),
  required: z.number().int().min(APPROVAL_LIMITS.requiredMin).max(APPROVAL_LIMITS.requiredMax),
} as const

/** The id of a step, kept while the step is changed: the approvals given in it name it. `default` is the step of a rule without steps. */
export const ApprovalStepId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, { message: 'must be 1 to 40 of a-z, 0-9 and -, not starting with -' }).refine((id) => id !== 'default', { message: 'is reserved' })
const StepName = z.string().trim().min(1).max(APPROVAL_LIMITS.stepNameChars).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' })

/** SGN-1: one group of a phase: who, how many of them, and when (steps with the same `order` run side by side). */
export const ApprovalStep = z.strictObject({ id: ApprovalStepId, name: StepName, order: z.number().int().min(1).max(APPROVAL_LIMITS.steps), ...WHO })
export type ApprovalStep = z.infer<typeof ApprovalStep>

const Steps = z
  .array(ApprovalStep)
  .min(1)
  .max(APPROVAL_LIMITS.steps)
  .refine((s) => new Set(s.map((x) => x.id)).size === s.length, { message: 'must not repeat a step id' })
  .refine((s) => new Set(s.map((x) => x.name.toLowerCase())).size === s.length, { message: 'must not repeat a step name' })

/** SGN-1: the rule of one phase, where it differs from the policy's. */
export const PhaseApprovalRule = z.strictObject({ ...WHO, steps: Steps.optional() })
export type PhaseApprovalRule = z.infer<typeof PhaseApprovalRule>
const PhaseRules = z.strictObject({ requirements: PhaseApprovalRule.optional(), bugfix: PhaseApprovalRule.optional(), design: PhaseApprovalRule.optional(), tasks: PhaseApprovalRule.optional() })

/**
 * SGN-1, for phases with steps: what happens to approvals given before the text changes. `again_if_changed` (the
 * default): they do not count until they are given again; `withdraw`: a step that sends the phase back withdraws them
 * at once (and a changed text asks for them again); `keep`: they go on counting.
 */
export const EARLIER_APPROVALS = ['again_if_changed', 'withdraw', 'keep'] as const
export type EarlierApprovals = (typeof EARLIER_APPROVALS)[number]

/** SGN-1: the parts of a policy that are about steps. All optional: a policy without them is one list and one number. */
const STEP_RULES = {
  /** The steps of every phase without a rule of its own. The policy's own roles, people and number are then their totals. */
  steps: Steps.optional(),
  phases: PhaseRules.optional(),
  /** One person may give an approval in each step they belong to (off: they count in one step of a phase). */
  allowSamePerson: z.boolean().optional(),
  earlierApprovals: z.enum(EARLIER_APPROVALS).optional(),
  /** Days until the people of an open step are reminded, again and again; absent: no reminder. */
  remindAfterDays: z.number().int().min(1).max(APPROVAL_LIMITS.reminderDaysMax).optional(),
} as const

/** SGN-11: every approval is signed, with one of these meanings; absent: an approval is what it was before. */
const signature = SignatureRule.optional()

/**
 * REG-1.3: nobody approves while an open point concerns the spec (409 `open_points`). On for every new spec; absent in a
 * spec from before it, which is false.
 */
const blockOnOpenPoints = z.boolean().optional()

/** REG-4: an assumption nobody confirmed blocks like an open point. Off for every new spec: working with assumptions is allowed. */
const blockOnAssumptions = z.boolean().optional()

/** IMP-1: the design is approved only once every entry of the spec's impact report that the approver may see is marked. Off for every new spec. */
const requireImpactLookedAt = z.boolean().optional()

/** IMP-4: the design is approved only once each contract that breaks a caller of its API has a plan. Off for every new spec. */
const requireBreakingChangePlans = z.boolean().optional()

/** Who may approve a spec's phases and how many approvals a phase needs. */
export const ApprovalPolicy = z.strictObject({
  ...WHO,
  blockOnOpenComments: z.boolean(),
  blockOnPendingSuggestions: z.boolean(),
  /** DSI-1: who approves the Design phase gives a reason for each breaking change of an API contract; absent is false. */
  requireBreakingChangeReasons: z.boolean().optional(),
  /** TRC-2: no approval while a source of the document changed and nobody looked at it; absent is false. */
  blockOnChangedSources: z.boolean().optional(),
  /**
   * RPL-2: the spec's last phase is approved only while its latest rehearsal held every check (409
   * `rehearsal_missing`). Only for a spec that moves data; a policy stored before it has none.
   */
  requireRehearsal: z.boolean().default(false),
  blockOnOpenPoints,
  blockOnAssumptions,
  requireImpactLookedAt,
  signature,
  requireBreakingChangePlans,
  ...STEP_RULES,
})
export type ApprovalPolicy = z.infer<typeof ApprovalPolicy>

/** The fields of a policy that are stored beside it, those of its steps above all (unknown fields of a later release are left out). */
export const ApprovalStepRules = z.object({ blockOnOpenPoints, blockOnAssumptions, requireImpactLookedAt, signature, requireBreakingChangePlans, ...STEP_RULES })
export type ApprovalStepRules = z.infer<typeof ApprovalStepRules>

/** Standard: the policy of a new spec whose project chose no template. */
export const DEFAULT_APPROVAL_POLICY: ApprovalPolicy = Object.freeze({
  approverRoles: ['owner', 'admin'],
  approvers: [],
  required: 1,
  blockOnOpenComments: false,
  blockOnPendingSuggestions: true,
  requireRehearsal: false,
  blockOnOpenPoints: true,
}) as ApprovalPolicy

/**
 * PATCH: the fields to change (at least one). `null` takes the steps, the rules by phase, the reminder or the signature away.
 * `requireRehearsal` without its default: a field that is not sent stays as it is. `expected`: the policy the change was made from.
 * When somebody changed one of the same fields since, nothing changes: 409 `conflict`,
 * `details: { reason: 'settings_changed', current }`.
 */
const PolicyChange = ApprovalPolicy.partial().extend({
  requireRehearsal: z.boolean().optional(),
  steps: Steps.nullable().optional(),
  phases: PhaseRules.nullable().optional(),
  remindAfterDays: STEP_RULES.remindAfterDays.nullable(),
  signature: SignatureRule.nullable().optional(),
})
export const UpdateApprovalPolicyBody = PolicyChange.extend({ expected: PolicyChange.optional() })
  .refine((b) => Object.keys(b).some((field) => field !== 'expected'), { message: 'must change at least one field' })
export type UpdateApprovalPolicyBody = z.infer<typeof UpdateApprovalPolicyBody>

/** `import`: read from the repository's `workflow.json` by an import (SPC-13), as the person who imported it. */
// `import` in backticks: the browser-safety guard reads a quoted import word followed by a quote as an import statement
export const APPROVAL_SOURCES = ['person', 'agent', 'automation', 'mcp', 'api', `import`] as const
/**
 * `policy_changed`: the approval fits no open step of the changed policy; `sent_back`: a step sent the phase back and
 * the policy withdraws earlier approvals; `text_changed`: it was for an earlier text, and was given again or the phase
 * was approved without it (SGN-1).
 */
export const WITHDRAW_REASONS = ['withdrawn', 'reopened', 'approver_removed', 'policy_changed', 'sent_back', 'text_changed'] as const
export type WithdrawReason = (typeof WITHDRAW_REASONS)[number]

/** What `ApprovePhaseBody.contracts` gives a reason under when the changes themselves could not be found out, or not all of them. */
export const CONTRACT_NOT_COMPARED = 'not-compared'

/** An API contract as an approval of the Design phase took it (DSI-1). */
export const ApprovedContract = z.strictObject({
  documentId: Id,
  name: z.string().max(100),
  versionId: Id,
  revision: z.number().int().min(1),
  /** The approved version it was compared with; null at the first approval. */
  baseVersionId: Id.nullable(),
  /** `not_compared`: the comparison took too long. */
  state: z.enum(['compared', 'never_approved', 'base_unreadable', 'unreadable', 'other_format', 'not_compared']),
  breaking: z.number().int().min(0),
  notes: z.number().int().min(0),
  /** The reasons given for the breaking changes: each with how many changes it is for, and the first of them in words. */
  reasons: z.array(z.strictObject({ reason: z.string().max(APPROVAL_LIMITS.reasonChars), count: z.number().int().min(1), changes: z.array(z.string().max(200)).max(APPROVAL_LIMITS.contractReasonChanges) })).max(APPROVAL_LIMITS.contractReasons),
  /** IMP-4: the plan for what breaks a caller, as it was then; absent without one. */
  plan: ApiChangePlan.pick({ version: true, due: true, told: true }).optional(),
})
export type ApprovedContract = z.infer<typeof ApprovedContract>

/** SGN-8: whom somebody stood in for as they acted (`userId` null when that account is gone). */
export const StandingInFor = z.strictObject({ userId: Id.nullable(), displayName: z.string().max(200).nullable() })
export type StandingInFor = z.infer<typeof StandingInFor>

/** One approval of a phase: open, or withdrawn (approvals are never deleted). */
export const SpecPhaseApproval = z.strictObject({
  id: Id,
  phase: SpecPhaseSchema,
  /** null when the person deleted their account. */
  userId: Id.nullable(),
  displayName: z.string().max(200).nullable(),
  source: z.enum(APPROVAL_SOURCES),
  /** The `approval` version of the document (SPC-06 lists it) and the revision it holds. */
  versionId: Id,
  revision: z.number().int().min(1),
  note: z.string().max(APPROVAL_LIMITS.noteChars).nullable(),
  createdAt: Timestamp,
  withdrawnAt: Timestamp.nullable(),
  withdrawnBy: Id.nullable(),
  withdrawReason: z.enum(WITHDRAW_REASONS).nullable(),
  /** DSI-1: the API contracts approved with the Design phase; absent for a phase or spec without one. */
  contracts: z.array(ApprovedContract).max(10).optional(),
  /** SGN-1: the step it was given in, with its name then (absent for a phase without steps). */
  step: z.strictObject({ id: ApprovalStepId, name: z.string().max(APPROVAL_LIMITS.stepNameChars) }).optional(),
  /** SGN-1: true while the text differs from the one approved (`versionId`): it was given for an earlier text. */
  outdated: z.literal(true).optional(),
  /** The same, where it counts all the same: a phase without steps, or a policy that keeps earlier approvals. */
  earlierText: z.literal(true).optional(),
  /** SGN-2: a guest gave it, with the mail domain of their account then; `displayName` is the name they signed with. */
  guest: z.strictObject({ domain: z.string().max(255) }).optional(),
  /** SGN-8: a deputy gave it, for this person: "Dana for Kim". */
  standingInFor: StandingInFor.optional(),
  /** IMP-1: what the spec touched as it was known then is kept with it (`specs.impact.get` with `approval`); `open`: entries nobody had marked, `isOld`: the report was old. */
  impact: z.strictObject({ open: z.number().int().min(0), isOld: z.boolean() }).optional(),
  /** SGN-11: it was signed; `displayName` is then the printed name. */
  signature: ApprovalSignature.optional(),
})
export type SpecPhaseApproval = z.infer<typeof SpecPhaseApproval>

/** Somebody who may approve, or was asked to; `guest` (SGN-2): as a guest of the organisation, from this mail domain. */
const ApprovalPerson = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable(), guest: z.strictObject({ domain: z.string().max(255) }).optional() })

/** SGN-8: a person, and the last day (`2027-01-05`) somebody stands in for them, or they for somebody. */
export const UntilPerson = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable(), until: z.iso.date() })
export type UntilPerson = z.infer<typeof UntilPerson>

export const SpecReviewRequest = z.strictObject({
  id: Id,
  phase: SpecPhaseSchema,
  requestedBy: Id.nullable(),
  requestedByName: z.string().max(200).nullable(),
  requestedOf: z.array(ApprovalPerson).max(APPROVAL_LIMITS.reviewRequestPeople),
  createdAt: Timestamp,
  closedAt: Timestamp.nullable(),
})
export type SpecReviewRequest = z.infer<typeof SpecReviewRequest>

export const SpecPhaseReopen = z.strictObject({
  id: Id,
  phase: SpecPhaseSchema,
  reopenedBy: Id.nullable(),
  reopenedByName: z.string().max(200).nullable(),
  standingInFor: StandingInFor.optional(),
  source: z.enum(APPROVAL_SOURCES),
  cause: z.enum(['person', 'suggestion']),
  reason: z.string().max(APPROVAL_LIMITS.reasonChars).nullable(),
  /** The phases whose approval it withdrew. */
  phases: z.array(SpecPhaseSchema).max(4),
  /** SCP-3: the accepted change request it was reopened for. */
  changeRequest: z.strictObject({ number: z.number().int().min(1), key: z.string().max(20), title: z.string().max(800) }).optional(),
  /** The urgent fix (IMP-5) it was reopened for. */
  urgentFix: z.strictObject({ id: Id, text: z.string().max(1200) }).optional(),
  createdAt: Timestamp,
})
export type SpecPhaseReopen = z.infer<typeof SpecPhaseReopen>

/** SGN-1: a step sent the phase back: who, from which step, and the comment thread that holds the reason. */
export const SpecPhaseSendBack = z.strictObject({
  id: Id,
  phase: SpecPhaseSchema,
  sentBy: Id.nullable(),
  sentByName: z.string().max(200).nullable(),
  standingInFor: StandingInFor.optional(),
  /** SGN-2: they were a guest of the organisation then, from this mail domain. */
  guest: z.strictObject({ domain: z.string().max(255) }).optional(),
  source: z.enum(APPROVAL_SOURCES),
  stepName: z.string().max(APPROVAL_LIMITS.stepNameChars).nullable(),
  /** null once the thread is gone. */
  threadId: Id.nullable(),
  createdAt: Timestamp,
})
export type SpecPhaseSendBack = z.infer<typeof SpecPhaseSendBack>

/** SGN-1: one step of a phase now. `waiting`: an earlier step does not have its approvals yet. */
export const SpecApprovalStepStatus = z.strictObject({
  id: ApprovalStepId,
  name: z.string().max(APPROVAL_LIMITS.stepNameChars),
  order: z.number().int().min(1).max(APPROVAL_LIMITS.steps),
  state: z.enum(['done', 'open', 'waiting']),
  /** The approvals that count in it, of `required`. */
  count: z.number().int().min(0),
  required: z.number().int().min(1),
  /** The people who may approve in it. */
  people: z.number().int().min(0),
  /** The caller belongs to the step (whether or not it is their turn). */
  mine: z.boolean(),
  /** The caller may approve in it now. */
  mayApprove: z.boolean(),
  /** SGN-8: their approval in this step would be for this person (absent when it is their own). */
  standsInFor: UntilPerson.optional(),
})
export type SpecApprovalStepStatus = z.infer<typeof SpecApprovalStepStatus>

/** One phase of the flow, as the workflow bar shows it. */
export const SpecPhaseStatus = z.strictObject({
  phase: SpecPhaseSchema,
  /** `waiting`: not the current phase yet (an earlier one is not approved). */
  state: z.enum(['waiting', 'current', 'approved']),
  approvedAt: Timestamp.nullable(),
  documentId: Id.nullable(),
  /** The open approvals (of the current phase they count towards `required`; of an approved phase, who approved it). */
  approvals: z.array(SpecPhaseApproval).max(50),
  /** Open review requests of the phase. */
  reviewRequests: z.array(SpecReviewRequest).max(50),
  /** What the caller may do on this phase now. */
  mayApprove: z.boolean(),
  mayReopen: z.boolean(),
  /** The caller has an open approval of this phase. */
  approvedByMe: z.boolean(),
  /** The caller may Finish approval: `required` was lowered to (or below) the open approvals, and the text did not change after the newest. */
  mayFinish: z.boolean(),
  /** The phase document's revision (what Approve sends), its pending suggestions and open comment threads. */
  revision: z.number().int().min(0).nullable(),
  /** Current phase only: nobody wrote the document yet, it still holds the template the spec was created with. */
  starter: z.boolean().optional(),
  pendingSuggestions: z.number().int().min(0),
  openComments: z.number().int().min(0),
  /**
   * REG-3: how many places of the document (requirements, criteria, sections) rest on a knowledge file that is a draft,
   * on one that is replaced, and on one that only looks like either of them. Files the caller may not read do not
   * count; absent when there are none.
   */
  restsOn: z.strictObject({ draft: z.number().int().min(0), replaced: z.number().int().min(0), likely: z.number().int().min(0) }).optional(),
  /** TRC-2: how many sources of the document (of the contracts too) changed since somebody looked, also those the caller may not open; absent when there are none. */
  changedSources: z.number().int().min(1).optional(),
  /** TRC-7: how many requirements have no source, where the project wants one for each; absent when there are none. It stops nothing. */
  withoutSource: z.number().int().min(1).optional(),
  /** DSI-1: the spec's API contracts, on its Design phase; absent without one. The two counts above are the document's own. */
  contracts: z
    .array(z.strictObject({ documentId: Id, name: z.string().max(100), revision: z.number().int().min(1), pendingSuggestions: z.number().int().min(0), openComments: z.number().int().min(0) }))
    .max(10)
    .optional(),
  /** SGN-1: the approvals that count now and the number the phase needs, over all its steps (absent without steps). */
  progress: z.strictObject({ count: z.number().int().min(0), required: z.number().int().min(1) }).optional(),
  /** SGN-1: the steps by order (absent for a phase without steps). */
  steps: z.array(SpecApprovalStepStatus).min(1).max(APPROVAL_LIMITS.steps).optional(),
  /** SGN-1: the caller may send the phase back: they may approve in an open step (absent without steps). */
  maySendBack: z.boolean().optional(),
  /** SGN-8: an approval of the caller would be for this person, whom they stand in for (absent when it is their own). */
  standsInFor: UntilPerson.optional(),
  /** SGN-8: who approved for the caller while they were away; the caller may withdraw it (absent when nobody did). */
  approvedForMe: StandingInFor.optional(),
})
export type SpecPhaseStatus = z.infer<typeof SpecPhaseStatus>

/** The first open points of a kind that concern a spec, and how many there are. */
const PointsOfSpec = z.strictObject({ count: z.number().int().min(0), items: z.array(z.strictObject({ number: z.number().int().min(1), title: z.string().max(1200) })).max(APPROVAL_LIMITS.openPointsListed) })

/** A spec's approvals: the policy, each phase of its flow, and the history (newest first, at most 200 of each). */
export const SpecApprovals = z.strictObject({
  specId: Id,
  /** false for a Quick spec: no approvals, documents never lock. */
  gated: z.boolean(),
  policy: ApprovalPolicy,
  workflow: SpecWorkflow,
  currentPhase: SpecPhaseSchema.nullable(),
  phases: z.array(SpecPhaseStatus).max(4),
  /**
   * A Quick spec only, which has no current phase: the first of its documents that nobody wrote yet, as `starter` says it
   * of a phase. Absent when they are all written, and while suggestions wait in that document or in one before it.
   */
  nextToWrite: SpecPhaseSchema.optional(),
  /**
   * RPL-2: how the spec's latest rehearsal stands against the checks its requirements name now, which the policy may ask
   * for before the last approval: `none` entered, `failed`, `held`, or `no_checks` named. Null for a spec that moves no data.
   */
  rehearsal: z.enum(REHEARSAL_STATES).nullable(),
  /** REG-1.3: the open points that concern the spec, the next due date first (absent while open points are switched off, and for a Quick spec). */
  openPoints: PointsOfSpec.optional(),
  /** REG-4: the open assumptions the spec rests on, as `openPoints` holds its contradictions. */
  assumptions: PointsOfSpec.optional(),
  /** What an agent proposed to decide about the spec, of every kind, and nobody accepted or dismissed yet. It keeps nobody from approving. */
  proposedPoints: PointsOfSpec.optional(),
  /** The caller may change the policy (owners and admins of the project). */
  mayManagePolicy: z.boolean(),
  /** The caller may ask for review (editors and up). */
  mayRequestReview: z.boolean(),
  /** People who may approve with this policy (their count bounds `required`). */
  approverCount: z.number().int().min(0),
  /** Those people by name, sorted by name (Request review offers them); at most 500. */
  approvers: z.array(ApprovalPerson.extend({ /** SGN-8: who stands in for them now, and hears of a request too. */ deputies: z.array(UntilPerson).max(20).optional() })).max(500),
  history: z.strictObject({
    approvals: z.array(SpecPhaseApproval).max(APPROVAL_LIMITS.historyListed),
    reopens: z.array(SpecPhaseReopen).max(APPROVAL_LIMITS.historyListed),
    reviewRequests: z.array(SpecReviewRequest).max(200),
    /** SGN-1 (absent when no step ever sent a phase back). */
    sendBacks: z.array(SpecPhaseSendBack).max(APPROVAL_LIMITS.historyListed).optional(),
  }),
  /** SGN-1, for people who may change the policy: steps that cannot get their approvals from the people there are. A phase without steps has one list, with no `id` and an empty name. */
  shortSteps: z
    .array(z.strictObject({ phase: SpecPhaseSchema, id: ApprovalStepId.optional(), name: z.string().max(APPROVAL_LIMITS.stepNameChars), people: z.number().int().min(0), required: z.number().int().min(1) }))
    .max(4 * APPROVAL_LIMITS.steps)
    .optional(),
})
export type SpecApprovals = z.infer<typeof SpecApprovals>

/** An API contract as the approver looked at it, and the reasons for its breaking changes. */
export const ApproveContract = z.strictObject({
  documentId: Id,
  revision: z.number().int().min(1),
  /** One reason for one or more changes (`ContractChange.id`, or `CONTRACT_NOT_COMPARED`). */
  reasons: z
    .array(
      z.strictObject({
        changeIds: z.array(z.string().min(1).max(64)).min(1).max(501),
        reason: text(APPROVAL_LIMITS.reasonChars).refine((r) => r.trim().length > 0, { message: 'must not be empty' }),
      }),
    )
    .max(APPROVAL_LIMITS.contractReasons)
    .optional(),
})
export type ApproveContract = z.infer<typeof ApproveContract>

export const ApprovePhaseBody = z.strictObject({
  note: text(APPROVAL_LIMITS.noteChars).optional(),
  /** The document's revision the person looked at (409 `stale_revision` when it is not the current one). */
  revision: z.number().int().min(1),
  /** DSI-1, the Design phase: every API contract of the spec as the person looked at it (409 `stale_revision` when one changed, came or went). */
  contracts: z
    .array(ApproveContract)
    .max(10)
    .refine((c) => new Set(c.map((x) => x.documentId)).size === c.length, { message: 'must not repeat a contract' })
    .refine((c) => c.reduce((n, x) => n + (x.reasons?.length ?? 0), 0) <= APPROVAL_LIMITS.contractReasons, { message: `must give at most ${APPROVAL_LIMITS.contractReasons} reasons together` })
    .optional(),
  /** SGN-1: the step to approve in, for someone who belongs to more than one open step (default: the first that needs them). */
  stepId: ApprovalStepId.optional(),
})
export type ApprovePhaseBody = z.infer<typeof ApprovePhaseBody>

/** SGN-1: why a step sends the phase back; it becomes a comment on the document. */
export const SendBackPhaseBody = z.strictObject({ reason: text(APPROVAL_LIMITS.noteChars).refine((r) => r.trim().length > 0, { message: 'must not be empty' }) })
export type SendBackPhaseBody = z.infer<typeof SendBackPhaseBody>

/** The changed policy, with the open approvals it no longer counts (absent when there are none). */
export const ApprovalPolicyResult = ApprovalPolicy.extend({
  dropped: z
    .array(z.strictObject({ approvalId: Id, phase: SpecPhaseSchema, userId: Id.nullable(), displayName: z.string().max(200).nullable(), guest: z.strictObject({ domain: z.string().max(255) }).optional(), standingInFor: StandingInFor.optional(), stepName: z.string().max(APPROVAL_LIMITS.stepNameChars).nullable() }))
    .max(200)
    .optional(),
})
export type ApprovalPolicyResult = z.infer<typeof ApprovalPolicyResult>

/**
 * SGN-1: the people a policy can name and count, by name: everyone with at least the editor role on the project, and
 * (SGN-2) the guests invited to approve a document of this spec, with the phases they may approve.
 */
export const ApprovalCandidates = z.strictObject({
  items: z
    .array(
      z.strictObject({
        userId: Id,
        displayName: z.string().max(200).nullable(),
        role: z.enum([...APPROVER_ROLES, 'guest']),
        guest: z.strictObject({ domain: z.string().max(255), phases: z.array(SpecPhaseSchema).max(4) }).optional(),
      }),
    )
    .max(500),
  /** More people than `items` holds. */
  more: z.boolean(),
  /**
   * People the spec's policy names who may not approve now, such as a guest whose access is over or paused, by name: the
   * dialog shows them so that they can be taken out. `guestDomain`: they are or were a guest.
   */
  gone: z.array(z.strictObject({ userId: Id, displayName: z.string().max(200).nullable(), guestDomain: z.string().max(255).optional() })).max(500).optional(),
})
export type ApprovalCandidates = z.infer<typeof ApprovalCandidates>

/** Why the phase is reopened: in words, for an accepted change request (its number, SCP-3), or for an open urgent fix (IMP-5). */
export const ReopenPhaseBody = z
  .strictObject({
    reason: text(APPROVAL_LIMITS.reasonChars).refine((r) => r.trim().length > 0, { message: 'must not be empty' }).transform((r) => r.trim()).optional(),
    changeRequest: z.number().int().min(1).max(999_999_999).optional(),
    urgentFixId: Id.optional(),
  })
  .refine((b) => b.changeRequest === undefined || b.urgentFixId === undefined, { message: 'a request or an urgent fix, not both', path: ['urgentFixId'] })
  .refine((b) => b.reason !== undefined || b.changeRequest !== undefined || b.urgentFixId !== undefined, { message: 'must not be empty', path: ['reason'] })
export type ReopenPhaseBody = z.infer<typeof ReopenPhaseBody>

export const RequestReviewBody = z.strictObject({
  userIds: z.array(Id).min(1).max(APPROVAL_LIMITS.reviewRequestPeople).refine((a) => new Set(a).size === a.length, { message: 'must not repeat a person' }),
})

/** What approve, withdraw and Finish answer: the approval and where the phase stands. */
export const SpecPhaseApprovalResult = z.strictObject({
  approval: SpecPhaseApproval.nullable(),
  phase: SpecPhaseSchema,
  /** Open approvals of the phase after the call, and how many it needs. */
  count: z.number().int().min(0),
  required: z.number().int().min(1),
  /** The phase is approved (by this call, for approve and Finish). */
  approved: z.boolean(),
  workflow: SpecWorkflow,
})
export type SpecPhaseApprovalResult = z.infer<typeof SpecPhaseApprovalResult>

export const SpecPhaseReopenResult = z.strictObject({
  reopen: SpecPhaseReopen,
  /** Approvals withdrawn (reason `reopened`). */
  withdrawn: z.number().int().min(0),
  workflow: SpecWorkflow,
})

export const SpecPhaseSendBackResult = z.strictObject({
  sendBack: SpecPhaseSendBack,
  /** Approvals withdrawn (reason `sent_back`), by the policy's `earlierApprovals`. */
  withdrawn: z.number().int().min(0),
  workflow: SpecWorkflow,
})
export type SpecPhaseSendBackResult = z.infer<typeof SpecPhaseSendBackResult>

const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const PhaseParams = z.strictObject({ orgId: Id, specId: Id, phase: SpecPhaseSchema })

export const SPECS_APPROVAL_ROUTES = {
  'specs.approvals.get': defineRoute({
    id: 'specs.approvals.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/approvals',
    params: SpecParams,
    response: SpecApprovals,
    auth: 'session',
    scope: 'org',
  }),
  'specs.approvals.updatePolicy': defineRoute({
    id: 'specs.approvals.updatePolicy',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/specs/:specId/approval-policy',
    params: SpecParams,
    body: UpdateApprovalPolicyBody,
    response: ApprovalPolicyResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.approvals.candidates': defineRoute({
    id: 'specs.approvals.candidates',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/approval-candidates',
    params: SpecParams,
    response: ApprovalCandidates,
    auth: 'session',
    scope: 'org',
  }),
  'specs.phases.approve': defineRoute({
    id: 'specs.phases.approve',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/phases/:phase/approve',
    params: PhaseParams,
    body: ApprovePhaseBody,
    response: SpecPhaseApprovalResult,
    // 501 change ids of each of 10 contracts, and their reasons
    maxBodyBytes: 1024 * 1024,
    auth: 'session',
    scope: 'org',
  }),
  'specs.phases.withdrawApproval': defineRoute({
    id: 'specs.phases.withdrawApproval',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/phases/:phase/approvals/withdraw',
    params: PhaseParams,
    response: SpecPhaseApprovalResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.phases.finish': defineRoute({
    id: 'specs.phases.finish',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/phases/:phase/finish',
    params: PhaseParams,
    response: SpecPhaseApprovalResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.phases.reopen': defineRoute({
    id: 'specs.phases.reopen',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/phases/:phase/reopen',
    params: PhaseParams,
    body: ReopenPhaseBody,
    response: SpecPhaseReopenResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.phases.sendBack': defineRoute({
    id: 'specs.phases.sendBack',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/phases/:phase/send-back',
    params: PhaseParams,
    body: SendBackPhaseBody,
    response: SpecPhaseSendBackResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.phases.requestReview': defineRoute({
    id: 'specs.phases.requestReview',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/phases/:phase/review-requests',
    params: PhaseParams,
    body: RequestReviewBody,
    response: SpecReviewRequest,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
