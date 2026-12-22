/**
 * Approvals of a spec's phases (SPC-07): the approval policy, approve, withdraw, Finish approval, reopen and review
 * requests. A spec's `workflow` stays the desktop's `SpecWorkflowState` (only `approvedAt` per phase); who approved,
 * which version and why it was withdrawn are here.
 *
 * GET   /api/v1/orgs/:orgId/specs/:specId/approvals                            specs.approvals.get              specs.document.read
 * PATCH /api/v1/orgs/:orgId/specs/:specId/approval-policy                      specs.approvals.updatePolicy     owners and admins of the project
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/approve                specs.phases.approve             the policy (30 a minute)
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/approvals/withdraw     specs.phases.withdrawApproval    the approver (30 a minute)
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/finish                 specs.phases.finish              the policy (30 a minute)
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/reopen                 specs.phases.reopen              owners, admins and the policy (30 a minute)
 * POST  /api/v1/orgs/:orgId/specs/:specId/phases/:phase/review-requests        specs.phases.requestReview       editors and up (one a phase per 10 minutes)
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
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SpecWorkflow } from './specs.ts'

/** The phases a flow can have (`flowPhases` of @nexgile/spec-model). */
export const SPEC_PHASES = ['requirements', 'bugfix', 'design', 'tasks'] as const
export type SpecPhase = (typeof SPEC_PHASES)[number]
export const SpecPhaseSchema = z.enum(SPEC_PHASES)

/** The roles a policy may name: approving locks a document, so only roles that may edit it. */
export const APPROVER_ROLES = ['owner', 'admin', 'editor'] as const
export type ApproverRole = (typeof APPROVER_ROLES)[number]

/** The scope an API token or MCP client needs to approve, withdraw, finish or reopen (PLT-14). */
export const SPECS_APPROVE_SCOPE = 'specs:approve'

/** Limits of SPC-07 step 10. */
export const APPROVAL_LIMITS = {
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
} as const

const MULTI_LINE = /^(?:[^\p{Cc}]|[\t\n\r])*$/u
const text = (max: number) => z.string().max(max).regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })

/** Who may approve a spec's phases and how many approvals a phase needs. */
export const ApprovalPolicy = z.strictObject({
  approverRoles: z.array(z.enum(APPROVER_ROLES)).max(APPROVER_ROLES.length).refine((r) => new Set(r).size === r.length, { message: 'must not repeat a role' }),
  approvers: z.array(Id).max(APPROVAL_LIMITS.approvers).refine((a) => new Set(a).size === a.length, { message: 'must not repeat a person' }),
  required: z.number().int().min(APPROVAL_LIMITS.requiredMin).max(APPROVAL_LIMITS.requiredMax),
  blockOnOpenComments: z.boolean(),
  blockOnPendingSuggestions: z.boolean(),
  /** DSI-1: who approves the Design phase gives a reason for each breaking change of an API contract; absent is false. */
  requireBreakingChangeReasons: z.boolean().optional(),
})
export type ApprovalPolicy = z.infer<typeof ApprovalPolicy>

export const DEFAULT_APPROVAL_POLICY: ApprovalPolicy = Object.freeze({
  approverRoles: ['owner', 'admin'],
  approvers: [],
  required: 1,
  blockOnOpenComments: false,
  blockOnPendingSuggestions: true,
}) as ApprovalPolicy

/** PATCH: the fields to change (at least one). */
export const UpdateApprovalPolicyBody = ApprovalPolicy.partial().refine((b) => Object.keys(b).length > 0, { message: 'must change at least one field' })
export type UpdateApprovalPolicyBody = z.infer<typeof UpdateApprovalPolicyBody>

/** `import`: read from the repository's `workflow.json` by an import (SPC-13), as the person who imported it. */
// `import` in backticks: the browser-safety guard reads a quoted import word followed by a quote as an import statement
export const APPROVAL_SOURCES = ['person', 'agent', 'automation', 'mcp', 'api', `import`] as const
export const WITHDRAW_REASONS = ['withdrawn', 'reopened', 'approver_removed'] as const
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
})
export type ApprovedContract = z.infer<typeof ApprovedContract>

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
})
export type SpecPhaseApproval = z.infer<typeof SpecPhaseApproval>

export const SpecReviewRequest = z.strictObject({
  id: Id,
  phase: SpecPhaseSchema,
  requestedBy: Id.nullable(),
  requestedByName: z.string().max(200).nullable(),
  requestedOf: z.array(z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })).max(APPROVAL_LIMITS.reviewRequestPeople),
  createdAt: Timestamp,
  closedAt: Timestamp.nullable(),
})
export type SpecReviewRequest = z.infer<typeof SpecReviewRequest>

export const SpecPhaseReopen = z.strictObject({
  id: Id,
  phase: SpecPhaseSchema,
  reopenedBy: Id.nullable(),
  reopenedByName: z.string().max(200).nullable(),
  source: z.enum(APPROVAL_SOURCES),
  cause: z.enum(['person', 'suggestion']),
  reason: z.string().max(APPROVAL_LIMITS.reasonChars).nullable(),
  /** The phases whose approval it withdrew. */
  phases: z.array(SpecPhaseSchema).max(4),
  createdAt: Timestamp,
})
export type SpecPhaseReopen = z.infer<typeof SpecPhaseReopen>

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
  /** The caller may Finish approval: `required` was lowered to (or below) the open approvals. */
  mayFinish: z.boolean(),
  /** The phase document's revision (what Approve sends), its pending suggestions and open comment threads. */
  revision: z.number().int().min(0).nullable(),
  pendingSuggestions: z.number().int().min(0),
  openComments: z.number().int().min(0),
  /** DSI-1: the spec's API contracts, on its Design phase; absent without one. The two counts above are the document's own. */
  contracts: z
    .array(z.strictObject({ documentId: Id, name: z.string().max(100), revision: z.number().int().min(1), pendingSuggestions: z.number().int().min(0), openComments: z.number().int().min(0) }))
    .max(10)
    .optional(),
})
export type SpecPhaseStatus = z.infer<typeof SpecPhaseStatus>

/** A spec's approvals: the policy, each phase of its flow, and the history (newest first, at most 200 of each). */
export const SpecApprovals = z.strictObject({
  specId: Id,
  /** false for a Quick spec: no approvals, documents never lock. */
  gated: z.boolean(),
  policy: ApprovalPolicy,
  workflow: SpecWorkflow,
  currentPhase: SpecPhaseSchema.nullable(),
  phases: z.array(SpecPhaseStatus).max(4),
  /** The caller may change the policy (owners and admins of the project). */
  mayManagePolicy: z.boolean(),
  /** The caller may ask for review (editors and up). */
  mayRequestReview: z.boolean(),
  /** People who may approve with this policy (their count bounds `required`). */
  approverCount: z.number().int().min(0),
  /** Those people by name, sorted by name (Request review offers them); at most 500. */
  approvers: z.array(z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })).max(500),
  history: z.strictObject({
    approvals: z.array(SpecPhaseApproval).max(200),
    reopens: z.array(SpecPhaseReopen).max(200),
    reviewRequests: z.array(SpecReviewRequest).max(200),
  }),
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
})
export type ApprovePhaseBody = z.infer<typeof ApprovePhaseBody>

export const ReopenPhaseBody = z.strictObject({
  reason: text(APPROVAL_LIMITS.reasonChars).refine((r) => r.trim().length > 0, { message: 'must not be empty' }),
})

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
    response: ApprovalPolicy,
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
