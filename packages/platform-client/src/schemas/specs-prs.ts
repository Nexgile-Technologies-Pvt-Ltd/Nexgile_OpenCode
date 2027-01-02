/**
 * Pull requests that follow work items (SPC-12 step 8): an item's linked pull requests, a project's settings (the
 * pull request switches), and a repository's re-scan.
 *
 * GET    /api/v1/orgs/:orgId/work-items/:key/pull-requests                                  specs.workItems.pullRequests  specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/settings                              specs.projects.settings       specs.project.view
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/settings                              specs.projects.updateSettings specs.project.manage
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/rescan     specs.repositories.rescan     specs.repositories.manage
 *
 * A pull request that names an item key (`NEX-12`) in its title, description or head branch is linked to that item
 * when its repository is connected to the item's project, and the item's status follows it (docs/specs/pull-requests.md).
 * `:repositoryId` is the connected repository (`SpecProjectRepository.id`). A re-scan reads the repository's open pull
 * requests and those merged in the last 30 days again, at most once per 10 minutes per repository (429
 * `rescan_too_soon` with `Retry-After` and `details.retryAfterSeconds`). GitHub, GitLab (its merge requests), Azure DevOps
 * and Bitbucket are alike; an imported repository has no pull requests and is not listed.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { RunVideoSettings } from './cloud-run-film.ts'
import { GIT_PROVIDERS } from './git.ts'
import { PROJECT_REPOSITORIES_MAX } from './specs.ts'
import { PullRequestRef, WORK_ITEM_LIMITS, WORK_ITEM_LINK_ORIGINS, WorkItemRef } from './specs-work-items.ts'

/** Minutes between two re-scans of one repository. */
export const PR_RESCAN_MINUTES = 10

/** The pull request switches of a project, with their defaults. */
export const PR_SYNC_SETTING_DEFAULTS = { moveItems: true, doneOnMerge: true, commentOnPr: false } as const

export const PrSyncSettings = z.strictObject({
  /** Items move with their pull requests (draft: In progress; open: In review; closed without merge: back to In progress). */
  moveItems: z.boolean(),
  /** Every linked pull request merged (at least one) sets the item Done; off, the item stays In review. */
  doneOnMerge: z.boolean(),
  /** One comment on each pull request listing its linked items (keys and titles go to its host). */
  commentOnPr: z.boolean(),
})
export type PrSyncSettings = z.infer<typeof PrSyncSettings>

/** A connected repository as the settings' "Pull requests" section shows it. */
export const PrSyncRepository = z.strictObject({
  /** The connected repository (`SpecProjectRepository.id`): the re-scan's `:repositoryId`. */
  id: Id,
  fullName: z.string().max(512),
  /** The repository's Git host. Absent from an older server. */
  provider: z.enum(GIT_PROVIDERS).optional(),
  /** The repository left the GitHub App's installation or its connection: nothing is read from it. */
  removed: z.boolean(),
  /** The PR comment can be posted: the GitHub App may write to pull requests, or the connection's token to the repository. */
  canComment: z.boolean(),
  /** The last re-scan, and the backfill when the repository was connected. */
  rescannedAt: Timestamp.nullable(),
  backfilledAt: Timestamp.nullable(),
  /** When the next re-scan is allowed (null: now). */
  rescanAvailableAt: Timestamp.nullable(),
})
export type PrSyncRepository = z.infer<typeof PrSyncRepository>

/** USE-5: the company map in a project (docs/specs/guests.md#words-of-the-company-map). */
export const MapInProjectSettings = z.strictObject({
  /** Guests of the project read what a word of the map means, where it stands in a document that they may read. Never a source, a formula or a value. */
  guests: z.boolean(),
})
export type MapInProjectSettings = z.infer<typeof MapInProjectSettings>
export const MAP_IN_PROJECT_DEFAULTS: MapInProjectSettings = { guests: false }

export const ProjectSettings = z.strictObject({
  prSync: PrSyncSettings,
  /** CWK-5: the videos of its cloud runs. Absent from an older server. */
  runVideos: RunVideoSettings.optional(),
  /** USE-5: what the project does with the company map. Absent while `cloud.company_map` is off. */
  companyMap: MapInProjectSettings.optional(),
  pullRequests: z.strictObject({
    /** The last webhook delivery applied for one of the project's repositories (kept 7 days). */
    lastDeliveryAt: Timestamp.nullable(),
    repositories: z.array(PrSyncRepository).max(PROJECT_REPOSITORIES_MAX),
  }),
})
export type ProjectSettings = z.infer<typeof ProjectSettings>

const oneAtLeast = (s: object) => Object.keys(s).length > 0
const ONE_AT_LEAST = { message: 'must name at least one setting' }

/** The settings to change; the others keep their value. */
export const UpdateProjectSettingsBody = z
  .strictObject({
    prSync: PrSyncSettings.partial().refine(oneAtLeast, ONE_AT_LEAST).optional(),
    runVideos: RunVideoSettings.partial().refine(oneAtLeast, ONE_AT_LEAST).optional(),
    companyMap: MapInProjectSettings.partial().refine(oneAtLeast, ONE_AT_LEAST).optional(),
  })
  .refine((s) => s.prSync !== undefined || s.runVideos !== undefined || s.companyMap !== undefined, ONE_AT_LEAST)
export type UpdateProjectSettingsBody = z.infer<typeof UpdateProjectSettingsBody>

export const RescanResult = z.strictObject({
  /** The connected repository. */
  repositoryId: Id,
  rescannedAt: Timestamp,
  /** The next re-scan is allowed from then. */
  rescanAvailableAt: Timestamp,
})
export type RescanResult = z.infer<typeof RescanResult>

/** An item's pull request link (SPC-10's link of kind `pull_request`, filled by SPC-12's reads). */
export const PullRequestLink = z.strictObject({
  id: Id,
  ref: PullRequestRef,
  origin: z.enum(WORK_ITEM_LINK_ORIGINS),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
})
export type PullRequestLink = z.infer<typeof PullRequestLink>

export const PullRequestLinks = z.strictObject({
  items: z.array(PullRequestLink).max(WORK_ITEM_LIMITS.linksPerItem),
})

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_PRS_ROUTES = {
  'specs.workItems.pullRequests': defineRoute({
    id: 'specs.workItems.pullRequests',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/pull-requests',
    params: z.strictObject({ orgId: Id, key: WorkItemRef }),
    response: PullRequestLinks,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.settings': defineRoute({
    id: 'specs.projects.settings',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/settings',
    params: ProjectParams,
    response: ProjectSettings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.updateSettings': defineRoute({
    id: 'specs.projects.updateSettings',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/settings',
    params: ProjectParams,
    body: UpdateProjectSettingsBody,
    response: ProjectSettings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.repositories.rescan': defineRoute({
    id: 'specs.repositories.rescan',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/rescan',
    params: z.strictObject({ orgId: Id, projectId: Id, repositoryId: Id }),
    response: RescanResult,
    status: 202,
    auth: 'session',
    scope: 'org',
    // a retry with the same key gets the stored 202, not the 429 of a second re-scan
    idempotency: 'supported',
  }),
} as const
