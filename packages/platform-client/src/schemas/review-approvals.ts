/**
 * Approving small pull requests by a rule, with a record of each (PRQ-9, docs/cloud/approval-rules.md).
 *
 * GET    /api/v1/orgs/:orgId/review/approvals                      reviews.approvals.overview   repo.list; the rules, the lock, and what came of them
 * PUT    /api/v1/orgs/:orgId/review/approvals/lock                 reviews.approvals.lock       review.approvals.unlock to open it (owners, signed in within 5 minutes); git.installation.manage closes it
 * POST   /api/v1/orgs/:orgId/review/approvals/rules                reviews.approvals.rules.create   git.installation.manage, signed in within 5 minutes
 * PATCH  /api/v1/orgs/:orgId/review/approvals/rules/:ruleId        reviews.approvals.rules.update   the same; off and back to watching without the fresh sign-in
 * DELETE /api/v1/orgs/:orgId/review/approvals/rules/:ruleId        reviews.approvals.rules.delete   git.installation.manage
 * GET    /api/v1/orgs/:orgId/review/approvals/records              reviews.approvals.records    repo.list; of the repositories that the person may read
 * POST   /api/v1/orgs/:orgId/review/approvals/records/:approvalId/take-back   reviews.approvals.takeBack   workspace.create (editors and up)
 *
 * The gate is the switch `cloud.auto_approve`, together with `cloud.auto_review`: only what the automatic review looked at can be approved. An organisation's lock
 * "Agents never approve" is closed until an owner opens it, and a rule approves after 14 days of watching at the earliest, by the clock of the service.
 * Everything that changes something takes a session: a token approves nothing and changes no rule.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { REVIEW_AUTHORS_MAX, REVIEW_PATTERN_MAX_CHARS } from './reviews.ts'

const Org = z.strictObject({ orgId: Id })

export const APPROVAL_WATCH_DAYS = 14
export const APPROVAL_PATHS_MAX = 50
export const APPROVAL_CHECKS_MAX = 50
export const APPROVAL_LINES_MAX = 500
export const APPROVAL_LINES_DEFAULT = 50
export const APPROVAL_PER_DAY_MAX = 100
export const APPROVAL_PER_DAY_DEFAULT = 10
/** A pull request with more changed files is no small one. */
export const APPROVAL_FILES_MAX = 50
export const APPROVAL_RULES_MAX = 100

export const APPROVAL_RULE_STATES = ['watch', 'approve', 'off'] as const
export type ApprovalRuleState = (typeof APPROVAL_RULE_STATES)[number]

export const APPROVAL_STATES = ['waits', 'no', 'would', 'approving', 'approved', 'refused', 'taking', 'withdrawn'] as const
export type ApprovalState = (typeof APPROVAL_STATES)[number]

/** Why a pull request does not fit, or what it waits for; and why an approval was not given or was taken back. */
export const APPROVAL_WHYS = [
  // the pull request
  'draft', 'fork', 'own', 'commits_unknown', 'author', 'author_program', 'author_unknown', 'author_left', 'pusher', 'pushers_unknown', 'changes_requested',
  // its files
  'no_files', 'many_files', 'files_unknown', 'path', 'guarded', 'owner', 'owners_unreadable', 'link', 'submodule', 'mode', 'binary', 'no_difference', 'lines',
  // the review
  'review_waits', 'not_reviewed', 'not_read', 'finding', 'finding_closed',
  // its checks
  'no_checks', 'checks_unknown', 'check_missing', 'check_waits', 'check_failed',
  // the rule and the organisation
  'day_full', 'other_rule', 'locked', 'rule_off', 'rule_changed', 'switched_off', 'taken_back', 'not_by_rule', 'us_unknown', 'us_person',
  // the code host
  'host_refused', 'right_missing', 'host_lost', 'new_commit', 'closed',
] as const
export type ApprovalWhy = (typeof APPROVAL_WHYS)[number]

/** What people did with a pull request that fitted. */
export const APPROVAL_DECIDED = ['merged', 'closed', 'changes_requested', 'taken_back'] as const

/** One name, as somebody types it. */
const Name = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[\p{Cc}\u2028\u2029]/u.test(v) && v.isWellFormed(), { message: 'One name, without a line break.' })
const once = (list: string[]) => new Set(list).size === list.length

const Conditions = z.strictObject({
  /** Every changed file has to be one of these, also under the name that it had before. */
  paths: z.array(Name(REVIEW_PATTERN_MAX_CHARS)).min(1).max(APPROVAL_PATHS_MAX).refine(once, { message: 'Each one once.' }),
  /** Lines that came and lines that went, together. */
  maxLines: z.int().min(1).max(APPROVAL_LINES_MAX),
  /** Accounts of the code host. Empty: every person who may write to the repository. A program fits only by its whole name. */
  authors: z.array(Name(REVIEW_PATTERN_MAX_CHARS)).max(REVIEW_AUTHORS_MAX).refine(once, { message: 'Each one once.' }),
  /** Checks that must have passed, by their whole names. Whatever stands here, no check may have failed, and one other than our own must have passed. */
  checks: z.array(Name(300)).max(APPROVAL_CHECKS_MAX).refine(once, { message: 'Each one once.' }),
  /** Approvals in a day, in UTC. */
  maxPerDay: z.int().min(1).max(APPROVAL_PER_DAY_MAX),
})
export type ApprovalConditions = z.infer<typeof Conditions>

const Person = z.strictObject({ name: z.string() }).nullable()
const Count = z.int().min(0)

export const ApprovalRule = z.strictObject({
  ...Conditions.shape,
  id: Id,
  repository: z.strictObject({ id: Id, fullName: z.string(), provider: z.string(), /** Whether its pull requests are reviewed: without a review nothing is approved. */ isReviewed: z.boolean() }),
  state: z.enum(APPROVAL_RULE_STATES),
  version: z.int().min(1),
  watchSince: Timestamp,
  /** The day of watching that it is, from 1. */
  watchDay: z.int().min(1),
  /** The first moment at which it may approve. */
  approvesFrom: Timestamp,
  approvesSince: Timestamp.nullable(),
  /** Whether somebody may let it approve now; else what is in the way. */
  waitsFor: z.enum(['days', 'lock']).nullable(),
  /** Of pull requests that fitted since it watches with these conditions. */
  counts: z.strictObject({ would: Count, approved: Count, agreed: Count, differed: Count, open: Count }),
  /** Pull requests that it left out because our own account, or an agent with it, wrote them: no rule can approve these. */
  ownPullRequests: Count,
  createdBy: Person,
  changedBy: Person,
  changedAt: Timestamp,
})
export type ApprovalRule = z.infer<typeof ApprovalRule>

export const ApprovalsOverview = z.strictObject({
  lock: z.strictObject({ isOpen: z.boolean(), changedBy: Person, changedAt: Timestamp.nullable() }),
  may: z.strictObject({ openLock: z.boolean(), closeLock: z.boolean(), changeRules: z.boolean(), takeBack: z.boolean() }),
  rules: z.array(ApprovalRule).max(APPROVAL_RULES_MAX),
  /** Records that this person may read. */
  records: Count,
})
export type ApprovalsOverview = z.infer<typeof ApprovalsOverview>

export const ApprovalRecord = z.strictObject({
  id: Id,
  ruleId: Id.nullable(),
  /** The conditions as they were then. Null: an approval by our own account that no rule gave; it was taken back. */
  rule: Conditions.nullable(),
  repository: z.strictObject({ id: Id, fullName: z.string(), provider: z.string() }),
  number: z.int().min(1),
  /** Null: nobody read the pull request's title since. */
  title: z.string().nullable(),
  url: z.string().nullable(),
  commit: z.string(),
  state: z.enum(APPROVAL_STATES),
  why: z.enum(APPROVAL_WHYS).nullable(),
  /** The file, the check, the account or the finding that it is about. */
  about: z.string().nullable(),
  files: Count.nullable(),
  lines: Count.nullable(),
  findings: z.strictObject({ must: Count, should: Count, note: Count, solved: Count, closed: Count }).nullable(),
  checks: z.array(z.strictObject({ name: z.string(), state: z.enum(['passed', 'failed', 'pending', 'skipped']) })).max(100).nullable(),
  /** What the code host said when it refused. */
  hostSays: z.string().nullable(),
  givenAt: Timestamp.nullable(),
  takenAt: Timestamp.nullable(),
  takenBy: Person,
  decided: z.enum(['agreed', 'differed']).nullable(),
  decidedHow: z.enum(APPROVAL_DECIDED).nullable(),
  /** A newer commit came before people decided. */
  isOld: z.boolean(),
  createdAt: Timestamp,
  mayTakeBack: z.boolean(),
})
export type ApprovalRecord = z.infer<typeof ApprovalRecord>

export const APPROVAL_VIEWS = ['fits', 'approved', 'withdrawn', 'left_out'] as const
export type ApprovalView = (typeof APPROVAL_VIEWS)[number]
export const APPROVAL_RECORDS_PAGE = 50

const RuleParams = z.strictObject({ orgId: Id, ruleId: Id })

export const REVIEW_APPROVAL_ROUTES = {
  'reviews.approvals.overview': defineRoute({
    id: 'reviews.approvals.overview',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/review/approvals',
    params: Org,
    response: ApprovalsOverview,
    auth: 'session_or_token',
    scopes: ['repos:read'],
    scope: 'org',
  }),
  'reviews.approvals.lock': defineRoute({
    id: 'reviews.approvals.lock',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/review/approvals/lock',
    params: Org,
    body: z.strictObject({ isOpen: z.boolean() }),
    response: z.strictObject({ isOpen: z.boolean() }),
    auth: 'session',
    scope: 'org',
  }),
  'reviews.approvals.rules.create': defineRoute({
    id: 'reviews.approvals.rules.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/review/approvals/rules',
    params: Org,
    body: z.strictObject({ ...Conditions.shape, repositoryId: Id }),
    response: ApprovalRule,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'reviews.approvals.rules.update': defineRoute({
    id: 'reviews.approvals.rules.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/review/approvals/rules/:ruleId',
    params: RuleParams,
    /** `version`: the one that the person saw. A rule whose conditions change watches again for 14 days, whatever `state` says. */
    body: z
      .strictObject({ ...Conditions.partial().shape, state: z.enum(APPROVAL_RULE_STATES).optional(), version: z.int().min(1) })
      .refine((b) => Object.keys(b).length > 1, { message: 'Say what changes.' }),
    response: ApprovalRule,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'reviews.approvals.rules.delete': defineRoute({
    id: 'reviews.approvals.rules.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/review/approvals/rules/:ruleId',
    params: RuleParams,
    query: z.strictObject({ version: z.coerce.number().int().min(1) }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'reviews.approvals.records': defineRoute({
    id: 'reviews.approvals.records',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/review/approvals/records',
    params: Org,
    query: z.strictObject({
      view: z.enum(APPROVAL_VIEWS).default('fits'),
      ruleId: Id.optional(),
      /** With `number`: the entries of one pull request, as the approval at the code host links to them. */
      repositoryId: Id.optional(),
      number: z.coerce.number().int().min(1).max(999_999_999).optional(),
      /** Part of a title or of a repository's name, or the number of a pull request. */
      query: z.string().trim().min(1).max(200).optional(),
      cursor: z.string().min(1).max(200).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(APPROVAL_RECORDS_PAGE),
    }),
    response: z.strictObject({ records: z.array(ApprovalRecord).max(100), nextCursor: z.string().nullable(), total: Count }),
    auth: 'session_or_token',
    scopes: ['repos:read'],
    scope: 'org',
  }),
  'reviews.approvals.takeBack': defineRoute({
    id: 'reviews.approvals.takeBack',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/review/approvals/records/:approvalId/take-back',
    params: z.strictObject({ orgId: Id, approvalId: Id }),
    response: ApprovalRecord,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
