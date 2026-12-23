/**
 * RPO-5.1: the repositories an agent reads for one person, and how far each is (docs/cloud/code-index.md "Repositories
 * opened on demand").
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/code-repositories   specs.codeRepositories.get   specs.project.view
 *
 * A project's agent keeps its first five repositories checked out (`main`); it opens the others when a question needs
 * one (`on_demand`). Some it cannot read: ones removed from the Git host's app, ones the person who asks may not open
 * (BRN-4), and with the kill switch `specs.open_repository` off every one after the main ones (`not_read`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { REPOSITORY_NOT_READ_REASONS } from './git-identities.ts'

/** Why a repository could not be opened (the runner's codes, protocol/code-reading.ts; a test there keeps the two equal). */
export const CODE_REPOSITORY_ERRORS = ['not_connected', 'invalid_repository', 'auth_failed', 'clone_timeout', 'platform_unavailable', 'git_error', 'low_disk', 'too_large', 'cache_full'] as const
export type CodeRepositoryError = (typeof CODE_REPOSITORY_ERRORS)[number]

/** Where an opening is: behind other clones, cloning, indexing. */
export const CODE_REPOSITORY_STEPS = ['waiting', 'cloning', 'indexing'] as const
export type CodeRepositoryStep = (typeof CODE_REPOSITORY_STEPS)[number]

/** Repositories an answer lists as opened for it. */
export const CODE_REPOSITORIES_OPENED_MAX = 20

/** A repository the agent opened for an answer. */
export const AgentChatOpenedRepository = z.strictObject({
  id: Id,
  fullName: z.string().max(512),
  /** `opening`: still being cloned or indexed (or it was when the answer ended). */
  state: z.enum(['opening', 'open', 'failed']),
  step: z.enum(CODE_REPOSITORY_STEPS).nullable(),
  /** While cloning: the share of the clone that arrived (0 to 100). */
  percent: z.number().int().min(0).max(100).nullable(),
  error: z.enum(CODE_REPOSITORY_ERRORS).nullable(),
})
export type AgentChatOpenedRepository = z.infer<typeof AgentChatOpenedRepository>

/** Repositories an answer names as not searched. */
export const CODE_SEARCH_NAMED_MAX = 20

/**
 * RPO-5.2: the search over all the project's repositories that an answer made (the widest one, when it made several):
 * how many there are, how many were searched, and how many were still being read for the first time or could not be.
 */
export const AgentChatCodeSearch = z.strictObject({
  /** `running` until the runner answered. */
  state: z.enum(['running', 'done']),
  repositories: z.number().int().min(0).max(1000),
  searched: z.number().int().min(0).max(1000),
  /** Being read for the first time when the search ended: a later search has them. */
  reading: z.number().int().min(0).max(1000),
  /** Could not be searched: how many, and their names. */
  failed: z.number().int().min(0).max(1000),
  failedNames: z.array(z.string().max(512)).max(CODE_SEARCH_NAMED_MAX),
})
export type AgentChatCodeSearch = z.infer<typeof AgentChatCodeSearch>

/** What an answer read of the project's code: how many repositories were in its folder, how many it could open, and which it opened. */
export const AgentChatCodeRead = z.strictObject({
  main: z.number().int().min(0).max(100),
  onDemand: z.number().int().min(0).max(1000),
  opened: z.array(AgentChatOpenedRepository).max(CODE_REPOSITORIES_OPENED_MAX),
  /** RPO-5.2: absent while the answer searched nothing. */
  search: AgentChatCodeSearch.optional(),
})
export type AgentChatCodeRead = z.infer<typeof AgentChatCodeRead>

export const CODE_REPOSITORY_PLACES = ['main', 'on_demand', 'not_read'] as const
export type CodeRepositoryPlace = (typeof CODE_REPOSITORY_PLACES)[number]

/**
 * - `ready`: indexed (a main one); `indexing`: being indexed; `not_indexed`: waits for the agent's workspace to run;
 * - `on_demand`: opened when it is needed; `kept`: the same, and its clone from last time is still there; `opening`;
 *   `open`: a chat or a job reads it now;
 * - `failed`: the last try failed (`error`), the next question that needs it tries again;
 * - `not_read`: `reason` says why.
 */
export const CODE_REPOSITORY_VIEW_STATES = ['ready', 'indexing', 'not_indexed', 'on_demand', 'kept', 'opening', 'open', 'failed', 'not_read'] as const
export type CodeRepositoryViewState = (typeof CODE_REPOSITORY_VIEW_STATES)[number]

/** `removed`: gone from the Git host's app; `turned_off`: more than the main ones, and opening on demand is switched off; the rest: BRN-4's. */
export const CODE_REPOSITORY_NOT_READ_REASONS = ['removed', 'turned_off', ...REPOSITORY_NOT_READ_REASONS] as const
export type CodeRepositoryNotReadReason = (typeof CODE_REPOSITORY_NOT_READ_REASONS)[number]

export const CodeRepositoryView = z.strictObject({
  repositoryId: Id,
  fullName: z.string().max(512),
  place: z.enum(CODE_REPOSITORY_PLACES),
  state: z.enum(CODE_REPOSITORY_VIEW_STATES),
  reason: z.enum(CODE_REPOSITORY_NOT_READ_REASONS).nullable(),
  step: z.enum(CODE_REPOSITORY_STEPS).nullable(),
  percent: z.number().int().min(0).max(100).nullable(),
  /** Why the last opening, or the last update of a main one's index, failed: one of `CODE_REPOSITORY_ERRORS` for an opening. */
  error: z.string().max(40).nullable(),
  files: z.number().int().min(0).nullable(),
  commit: z.string().max(64).nullable(),
  /** One opened on demand: what its clone takes on the workspace's disk, and how long the last opening took. */
  bytes: z.number().int().min(0).nullable(),
  openMs: z.number().int().min(0).nullable(),
})
export type CodeRepositoryView = z.infer<typeof CodeRepositoryView>

export const CodeRepositories = z.strictObject({
  repositories: z.array(CodeRepositoryView).max(1000),
  /** The states are the last ones kept: the agent's workspace is not running, or its runner did not answer. */
  cached: z.boolean(),
})
export type CodeRepositories = z.infer<typeof CodeRepositories>

export const CODE_REPOSITORIES_ROUTES = {
  'specs.codeRepositories.get': defineRoute({
    id: 'specs.codeRepositories.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-repositories',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: CodeRepositories,
    auth: 'session',
    scope: 'org',
  }),
}
