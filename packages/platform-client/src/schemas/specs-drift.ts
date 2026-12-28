/**
 * Drift checks on pull requests (SAG-06): a project's drift settings, its "Drift checks" list, and Retry of a check
 * whose GitHub writes failed.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/drift/settings    specs.drift.settings        specs.project.view
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/drift/settings    specs.drift.updateSettings  specs.project.manage
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/drift/checks      specs.drift.checks          specs.project.view
 * POST   /api/v1/orgs/:orgId/drift-checks/:driftCheckId/retry           specs.drift.retry           specs.project.manage
 *
 * When a pull request on a repository connected to the project names one of its work items (SPC-12's mentions and
 * links), platform-api creates the GitHub check run "Nexgile drift check" on its head commit, an agent reads the pull
 * request against the items and their spec, and the check run completes with a summary; proposed spec changes become
 * suggestions a person accepts (docs/specs/drift-checks.md). The person who last changed the settings is the one drift
 * jobs and suggestions are attributed to (the project's creator until then).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { PULL_REQUEST_HOSTS } from './git.ts'
import { TimeZone } from './workspaces.ts'

export const DRIFT_CHECKS_SETTINGS = ['off', 'linked_prs'] as const
export const DRIFT_CONCLUSIONS_ON_DIFFERENCE = ['neutral', 'failure'] as const
export const DRIFT_CHECK_STATUSES = ['queued', 'running', 'completed', 'canceled', 'skipped', 'stale'] as const
export const DRIFT_CHECK_CONCLUSIONS = ['success', 'neutral', 'failure', 'cancelled', 'skipped'] as const

/** The settings of a new project. */
export const DRIFT_SETTING_DEFAULTS = { checks: 'linked_prs', conclusionOnDifference: 'neutral', comment: false, forkPullRequests: false, secondAfterDays: 3, adminsAfterDays: 7, timeZone: 'UTC' } as const

/** DFT-5: the most working days that a difference waits before others are asked too. */
export const DRIFT_DAYS = { second: 30, admins: 60 } as const

/** A project's drift switches. */
export const DriftSettingValues = z.strictObject({
  /** `off`, or `linked_prs`: pull requests that name the project's work items get a check run. */
  checks: z.enum(DRIFT_CHECKS_SETTINGS),
  /** The conclusion when the code and the spec differ; a check that could not run is always `neutral`. */
  conclusionOnDifference: z.enum(DRIFT_CONCLUSIONS_ON_DIFFERENCE),
  /** One pull request comment with the summary, updated in place (never on a public repository). */
  comment: z.boolean(),
  /** Pull requests from forks are checked too. */
  forkPullRequests: z.boolean(),
  /** DFT-5: after so many working days without an answer a second person is asked too, and after so many the project's Owners and Admins; null: never. */
  secondAfterDays: z.number().int().min(1).max(DRIFT_DAYS.second).nullable(),
  adminsAfterDays: z.number().int().min(1).max(DRIFT_DAYS.admins).nullable(),
  /** The zone in which its working days are counted. */
  timeZone: z.string().min(1).max(64),
})
export type DriftSettingValues = z.infer<typeof DriftSettingValues>

export const DriftSettings = DriftSettingValues.extend({
  /**
   * The person drift jobs and suggestions are attributed to: who last changed these settings, else the project's
   * creator. `canSuggest` false: the person is no longer a project member who may suggest, and checks complete
   * `neutral` without running until someone saves the settings.
   */
  responsible: z
    .strictObject({
      userId: Id,
      displayName: z.string().max(200).nullable(),
      canSuggest: z.boolean(),
    })
    .nullable(),
})
export type DriftSettings = z.infer<typeof DriftSettings>

/** The settings to change (the others keep their value). Saving one of the switches makes the caller the responsible person. */
export const UpdateDriftSettingsBody = DriftSettingValues.extend({ timeZone: TimeZone }).partial().refine((s) => Object.keys(s).length > 0, { message: 'must name at least one setting' })
export type UpdateDriftSettingsBody = z.infer<typeof UpdateDriftSettingsBody>

/** What a check found, in numbers (never the evidence, which stays in the check run and the agent job). */
export const DriftCounts = z.strictObject({
  items: z.number().int().min(0),
  matches: z.number().int().min(0),
  partial: z.number().int().min(0),
  differs: z.number().int().min(0),
  notAddressed: z.number().int().min(0),
  specUpdates: z.number().int().min(0),
  unexpected: z.number().int().min(0),
  suggestions: z.number().int().min(0),
  /** SYNC-6: changed files that no document's code link covers (information only); absent on checks made before. */
  uncovered: z.number().int().min(0).optional(),
  /** DSI-1: breaking differences between the project's API contracts and the repository's API files; absent when no contract names a file of the repository, and on checks made before. */
  contractChanges: z.number().int().min(0).optional(),
  /**
   * IMP-2: files that a pull request should not change because tests hold how the code behaves today: product code in one
   * that only writes such tests, and tests of rules the spec does not change. Absent when no such test is about it.
   */
  heldChanges: z.number().int().min(0).optional(),
  /** MAP-5: what is not to be touched in the files that the pull request changes (information only); absent without one. */
  doNotTouch: z.number().int().min(0).optional(),
  /**
   * DFT-2: the differences between code and documents that the check found (specs-differences.ts), and how many more than it writes
   * down. Absent on checks made before, and while differences are switched off.
   */
  differences: z.number().int().min(0).optional(),
  differencesLeft: z.number().int().min(0).optional(),
})
export type DriftCounts = z.infer<typeof DriftCounts>

export const DriftCheck = z.strictObject({
  id: Id,
  /** SYNC-6: `provider` says whether `pullRequest` is a GitHub pull request, a GitLab merge request (`number` is its `iid`) or an Azure DevOps pull request. */
  repository: z.strictObject({ id: Id, fullName: z.string().max(512), provider: z.enum(PULL_REQUEST_HOSTS).optional() }),
  pullRequest: z.strictObject({ number: z.number().int().min(1), url: z.string().max(2048) }),
  headSha: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
  status: z.enum(DRIFT_CHECK_STATUSES),
  conclusion: z.enum(DRIFT_CHECK_CONCLUSIONS).nullable(),
  /** Why nothing was compared, or why the row is stale (`hourly_limit`, `github_access_lost`, `could_not_run:timeout` …). */
  reason: z.string().max(80).nullable(),
  counts: DriftCounts.nullable(),
  /** Its suggestions that nobody has decided yet, and the first document that has one; null when none waits. */
  toReview: z.strictObject({ count: z.number().int().min(1), specSlug: z.string().max(200), document: z.string().max(40) }).nullable().optional(),
  /** The check run on GitHub, once GitHub answered its creation. */
  checkRunUrl: z.string().max(2048).nullable(),
  /** The agent job that read the pull request. */
  jobId: Id.nullable(),
  /** `stale` rows can be retried: their GitHub writes are enqueued again. */
  retryable: z.boolean(),
  createdAt: Timestamp,
  completedAt: Timestamp.nullable(),
})
export type DriftCheck = z.infer<typeof DriftCheck>

export const DriftChecksPage = Page(DriftCheck)
export type DriftChecksPage = z.infer<typeof DriftChecksPage>

export const DriftCheckAnswer = z.strictObject({ check: DriftCheck })

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_DRIFT_ROUTES = {
  'specs.drift.settings': defineRoute({
    id: 'specs.drift.settings',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/drift/settings',
    params: ProjectParams,
    response: DriftSettings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.drift.updateSettings': defineRoute({
    id: 'specs.drift.updateSettings',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/drift/settings',
    params: ProjectParams,
    body: UpdateDriftSettingsBody,
    response: DriftSettings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.drift.checks': defineRoute({
    id: 'specs.drift.checks',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/drift/checks',
    params: ProjectParams,
    query: PageQuery,
    response: DriftChecksPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.drift.retry': defineRoute({
    id: 'specs.drift.retry',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/drift-checks/:driftCheckId/retry',
    params: z.strictObject({ orgId: Id, driftCheckId: Id }),
    response: DriftCheckAnswer,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
