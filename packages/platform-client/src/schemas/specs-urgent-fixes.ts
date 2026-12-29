/**
 * Urgent fixes (IMP-5): code that goes live before its spec, and the debt that says who writes the spec down until when.
 *
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/urgent-fixes              specs.urgentFixes.list      specs.project.view
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/urgent-fixes              specs.urgentFixes.create    specs.workItem.write
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/urgent-fixes/export.csv   specs.urgentFixes.export    specs.project.view (one quarter, as CSV)
 * PUT   /api/v1/orgs/:orgId/spec-projects/:projectId/urgent-fixes/settings     specs.urgentFixes.settings  specs.project.manage
 * GET   /api/v1/orgs/:orgId/urgent-fixes/:fixId                                specs.urgentFixes.get       specs.project.view
 * PATCH /api/v1/orgs/:orgId/urgent-fixes/:fixId                                specs.urgentFixes.update    specs.workItem.write (another date: specs.project.manage)
 * POST  /api/v1/orgs/:orgId/urgent-fixes/:fixId/draft                          specs.urgentFixes.draft     specs.workItem.write
 * POST  /api/v1/orgs/:orgId/urgent-fixes/:fixId/close                          specs.urgentFixes.close     specs.workItem.write
 * POST  /api/v1/orgs/:orgId/urgent-fixes/:fixId/reopen                         specs.urgentFixes.reopen    specs.workItem.write
 *
 * Recording one makes a work item of the type Bug with the label `urgent`, assigned to the owner of the debt, or marks
 * the work item it names; it dates the debt the project's number of working days ahead. A pull request that carries the
 * project's label records itself.
 * After its merge the agent writes from the difference what changed and suggests the edits of the feature documents.
 *
 * A debt is closed as `done` once those suggestions are decided (409 `conflict`, `details.reason` `suggestions_open` or
 * `draft_running` before) with a test case, a test file of the pull request or the reason why there is no test, and with
 * a note when the agent wrote no draft; or as `withdrawn`, with a note that says why it was no urgent fix. Every write
 * names the version it changes (409 `version_conflict`). A pull request or work item recorded already answers 409
 * `conflict` with `details.reason: 'already_recorded'` and its `fixId`; at the project's own limit of open debts a new
 * one answers 422 `limit_reached` (`open_urgent_fixes`). While the kill switch `specs.urgent_fixes` is off, every route
 * here answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, SpreadsheetQuery, Timestamp } from './common.ts'
import { PULL_REQUEST_HOSTS } from './git.ts'
import { FEATURE_RULE_LIMITS, FeatureRuleSectionSchema } from './specs-feature-rules.ts'

export const URGENT_FIX_LIMITS = {
  /** The one line of text. */
  textChars: 300,
  /** Why there is no test, and the note of a closed debt. */
  reasonChars: 1_000,
  urlChars: 1_000,
  /** Rows of one export (a quarter of a project). */
  exportRows: 5_000,
  labelChars: 50,
  workingDaysMax: 30,
  blockAtMax: 100,
} as const

export const URGENT_FIX_STATES = ['open', 'done', 'withdrawn'] as const
export const UrgentFixStateSchema = z.enum(URGENT_FIX_STATES)
export type UrgentFixState = z.infer<typeof UrgentFixStateSchema>

/** `YYYY-MM-DD`. */
export const PlainDate = z.iso.date()

export const UrgentFixSettings = z.strictObject({
  /** The label of a pull request or merge request that records it; compared without letter case. */
  label: z.string().trim().min(1).max(URGENT_FIX_LIMITS.labelChars),
  /** Working days (Monday to Friday) until the spec is owed. */
  workingDays: z.number().int().min(1).max(URGENT_FIX_LIMITS.workingDaysMax),
  /** No new urgent fix while this many debts are open; null: never stopped. */
  blockAt: z.number().int().min(1).max(URGENT_FIX_LIMITS.blockAtMax).nullable(),
})
export type UrgentFixSettings = z.infer<typeof UrgentFixSettings>
/** `expected`: what the change was made from. When somebody changed it since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
export const SetUrgentFixSettingsBody = UrgentFixSettings.extend({ expected: UrgentFixSettings.optional() })
export type SetUrgentFixSettingsBody = z.infer<typeof SetUrgentFixSettingsBody>
export const DEFAULT_URGENT_FIX_SETTINGS: UrgentFixSettings = { label: 'urgent-fix', workingDays: 3, blockAt: null }

export const UrgentFixPerson = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })
export type UrgentFixPerson = z.infer<typeof UrgentFixPerson>

export const UrgentFixPullRequest = z.strictObject({
  /** `owner/name`; null when its repository is no longer there. */
  repository: z.string().max(512).nullable(),
  provider: z.enum(PULL_REQUEST_HOSTS).nullable(),
  number: z.number().int().min(1),
  url: z.string().max(URGENT_FIX_LIMITS.urlChars),
  /** What its host said last; null until it was read. */
  state: z.enum(['open', 'closed', 'merged']).nullable(),
  mergedAt: Timestamp.nullable(),
  /** The author's login on the host. */
  author: z.string().max(200).nullable(),
})
export type UrgentFixPullRequest = z.infer<typeof UrgentFixPullRequest>

/**
 * Where the agent's draft stands: `waiting` for a place in the queue, `started`, `ready`, or `failed` with the reason. A
 * fix whose pull request is not merged, or that names none, has no draft yet.
 */
export const URGENT_FIX_DRAFT_STATES = ['waiting', 'started', 'ready', 'failed'] as const
export const UrgentFixDraftState = z.strictObject({
  state: z.enum(URGENT_FIX_DRAFT_STATES),
  /** A code: `turned_off`, `no_person`, `cost_limit` (of a day), `job_cost_limit`, `pull_request_gone` …; null unless it failed. */
  reason: z.string().max(80).nullable(),
  at: Timestamp.nullable(),
  /** Its suggestions on feature documents: still to decide, accepted, and rejected. */
  pending: z.number().int().min(0),
  accepted: z.number().int().min(0),
  rejected: z.number().int().min(0),
})
export type UrgentFixDraftState = z.infer<typeof UrgentFixDraftState>

/** One rule the agent says the fix changed. */
export const UrgentFixRuleChange = z.strictObject({
  action: z.enum(['change', 'remove', 'add']),
  /** The feature document; its id is null once the document is deleted. */
  feature: z.strictObject({ documentId: Id.nullable(), name: z.string().max(64), title: z.string().max(200) }),
  section: FeatureRuleSectionSchema,
  /** The rule's id in the text (`REQ-PAY-001`). */
  ref: z.string().max(80).nullable(),
  /** The words before the fix; null for a new rule. */
  before: z.string().max(FEATURE_RULE_LIMITS.ruleChars).nullable(),
  /** The words now; null for a rule that is gone. */
  after: z.string().max(FEATURE_RULE_LIMITS.ruleChars).nullable(),
  why: z.string().max(500),
  /** Whether it became a suggestion (an approved feature takes none). */
  suggested: z.boolean(),
})
export type UrgentFixRuleChange = z.infer<typeof UrgentFixRuleChange>

/** What the agent wrote from the difference of the merged pull request. */
export const UrgentFixReport = z.strictObject({
  /** What is different for the people who use the product. */
  behaviour: z.array(z.string().max(500)).max(10),
  changes: z.array(UrgentFixRuleChange).max(30),
  /** Test files of the pull request. */
  tests: z.array(z.string().max(300)).max(20),
})
export type UrgentFixReport = z.infer<typeof UrgentFixReport>

export const UrgentFixSummary = z.strictObject({
  id: Id,
  projectId: Id,
  text: z.string().max(URGENT_FIX_LIMITS.textChars),
  /** `person`: recorded in Nexgile; `label`: the pull request's label did it. */
  origin: z.enum(['person', 'label']),
  recordedBy: UrgentFixPerson.nullable(),
  recordedAt: Timestamp,
  /** The bug made for it; null once it is deleted. */
  workItem: z.strictObject({ id: Id, key: z.string().max(40), title: z.string().max(300), status: z.string().max(40) }).nullable(),
  pullRequest: UrgentFixPullRequest.nullable(),
  /** Who owes the spec; null once their account is gone. */
  owner: UrgentFixPerson.nullable(),
  dueOn: PlainDate,
  /** Open, and past its date. */
  overdue: z.boolean(),
  state: UrgentFixStateSchema,
  draft: UrgentFixDraftState.nullable(),
  closedAt: Timestamp.nullable(),
  version: z.number().int().min(1),
})
export type UrgentFixSummary = z.infer<typeof UrgentFixSummary>

export const UrgentFix = UrgentFixSummary.extend({
  report: UrgentFixReport.nullable(),
  closedBy: UrgentFixPerson.nullable(),
  /** What a debt that is done names: one of the three. */
  test: z.strictObject({
    case: z.strictObject({ id: Id, key: z.string().max(40), title: z.string().max(300) }).nullable(),
    path: z.string().max(300).nullable(),
    noTestReason: z.string().max(URGENT_FIX_LIMITS.reasonChars).nullable(),
  }),
  note: z.string().max(URGENT_FIX_LIMITS.reasonChars).nullable(),
  /** What the caller may do with it now. */
  allowed: z.array(z.enum(['edit', 'date', 'close', 'draft', 'reopen'])).max(5),
})
export type UrgentFix = z.infer<typeof UrgentFix>

export const UrgentFixList = Page(UrgentFixSummary).extend({
  counts: z.strictObject({ open: z.number().int().min(0), overdue: z.number().int().min(0) }),
  settings: UrgentFixSettings,
  /** Whether the caller may record one, and whether the project's own limit stops it now. */
  mayRecord: z.boolean(),
  blocked: z.boolean(),
  mayChangeSettings: z.boolean(),
})
export type UrgentFixList = z.infer<typeof UrgentFixList>

const Text = z.string().trim().min(1).max(URGENT_FIX_LIMITS.textChars).refine((s) => !/[\r\n]/.test(s), { message: 'must be one line' })
const PullRequestUrl = z.string().trim().min(1).max(URGENT_FIX_LIMITS.urlChars)
const Reason = z.string().trim().min(1).max(URGENT_FIX_LIMITS.reasonChars)
const Version = z.number().int().min(1)

export const CreateUrgentFixBody = z.strictObject({
  text: Text,
  /** The address of a pull request or merge request of a repository of the project. */
  pullRequestUrl: PullRequestUrl.optional(),
  /** A work item of the project that is this fix already; without one, a new Bug is made. */
  workItemId: Id.optional(),
  /** Who owes the spec: someone who may edit work items; the caller when absent. */
  ownerId: Id.optional(),
})
export type CreateUrgentFixBody = z.infer<typeof CreateUrgentFixBody>

export const UpdateUrgentFixBody = z
  .strictObject({ version: Version, text: Text.optional(), ownerId: Id.optional(), dueOn: PlainDate.optional(), pullRequestUrl: PullRequestUrl.nullable().optional() })
  .refine((b) => b.text !== undefined || b.ownerId !== undefined || b.dueOn !== undefined || b.pullRequestUrl !== undefined, { message: 'names nothing to change' })
export type UpdateUrgentFixBody = z.infer<typeof UpdateUrgentFixBody>

export const CloseUrgentFixBody = z.discriminatedUnion('as', [
  z
    .strictObject({ as: z.literal('done'), version: Version, testCaseId: Id.optional(), testPath: z.string().min(1).max(300).optional(), noTestReason: Reason.optional(), note: Reason.optional() })
    .refine((b) => [b.testCaseId, b.testPath, b.noTestReason].filter((v) => v !== undefined).length === 1, { message: 'names a test case, a test file of the pull request, or why there is no test', path: ['noTestReason'] }),
  z.strictObject({ as: z.literal('withdrawn'), version: Version, note: Reason }),
])
export type CloseUrgentFixBody = z.infer<typeof CloseUrgentFixBody>

export const UrgentFixVersionBody = z.strictObject({ version: Version })

/** `2026-Q4`. */
export const Quarter = z.string().regex(/^20\d{2}-Q[1-4]$/)

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const FixParams = z.strictObject({ orgId: Id, fixId: Id })

export const SPECS_URGENT_FIX_ROUTES = {
  'specs.urgentFixes.list': defineRoute({
    id: 'specs.urgentFixes.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/urgent-fixes',
    params: ProjectParams,
    /** `overdue`: the open ones past their date. */
    query: PageQuery.extend({ show: z.enum([...URGENT_FIX_STATES, 'overdue']).optional() }),
    response: UrgentFixList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.urgentFixes.create': defineRoute({
    id: 'specs.urgentFixes.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/urgent-fixes',
    params: ProjectParams,
    body: CreateUrgentFixBody,
    response: UrgentFix,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.urgentFixes.export': defineRoute({
    id: 'specs.urgentFixes.export',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/urgent-fixes/export.csv',
    params: ProjectParams,
    query: SpreadsheetQuery.extend({ quarter: Quarter }),
    response: { kind: 'stream', contentTypes: ['text/csv'] },
    auth: 'session',
    scope: 'org',
  }),
  'specs.urgentFixes.settings': defineRoute({
    id: 'specs.urgentFixes.settings',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/urgent-fixes/settings',
    params: ProjectParams,
    body: SetUrgentFixSettingsBody,
    response: UrgentFixSettings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.urgentFixes.get': defineRoute({
    id: 'specs.urgentFixes.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/urgent-fixes/:fixId',
    params: FixParams,
    response: UrgentFix,
    auth: 'session',
    scope: 'org',
  }),
  'specs.urgentFixes.update': defineRoute({
    id: 'specs.urgentFixes.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/urgent-fixes/:fixId',
    params: FixParams,
    body: UpdateUrgentFixBody,
    response: UrgentFix,
    auth: 'session',
    scope: 'org',
  }),
  'specs.urgentFixes.draft': defineRoute({
    id: 'specs.urgentFixes.draft',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/urgent-fixes/:fixId/draft',
    params: FixParams,
    body: UrgentFixVersionBody,
    response: UrgentFix,
    auth: 'session',
    scope: 'org',
  }),
  'specs.urgentFixes.close': defineRoute({
    id: 'specs.urgentFixes.close',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/urgent-fixes/:fixId/close',
    params: FixParams,
    body: CloseUrgentFixBody,
    response: UrgentFix,
    auth: 'session',
    scope: 'org',
  }),
  'specs.urgentFixes.reopen': defineRoute({
    id: 'specs.urgentFixes.reopen',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/urgent-fixes/:fixId/reopen',
    params: FixParams,
    body: UrgentFixVersionBody,
    response: UrgentFix,
    auth: 'session',
    scope: 'org',
  }),
} as const
