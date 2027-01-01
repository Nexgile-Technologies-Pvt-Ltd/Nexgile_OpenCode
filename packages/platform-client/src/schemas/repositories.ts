/**
 * The repositories of an organisation's Git installations (PLT-05 step 8), as last synced from GitHub.
 *
 * GET  /api/v1/orgs/:orgId/repositories                                 repositories.list           repo.list (CTL-5: only those that the person may read, where the organisation says so)
 * GET  /api/v1/orgs/:orgId/repositories/:repositoryId/branches          repositories.branches.list  repo.list
 * POST /api/v1/orgs/:orgId/repositories/sync                            repositories.sync           git.installation.manage
 *
 * The list is served from the database, so it keeps answering while GitHub is down. Branches are read live from
 * GitHub with an installation token (cached 60 s per repository); without GitHub they answer 503 `unavailable` with
 * `retryAfterSeconds`. A sync is queued (202) at most once per 5 minutes per installation (429 otherwise).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, Timestamp } from './common.ts'
import { GIT_CREDENTIAL_STATES, GIT_PROVIDERS, GitRelayState } from './git.ts'

/** Shortest time between two syncs of one installation asked for through the API. */
export const REPOSITORY_SYNC_MIN_SECONDS = 300

export const Repository = z.strictObject({
  id: Id,
  installationId: Id,
  provider: z.enum(GIT_PROVIDERS),
  /** `owner/name`. */
  fullName: z.string().max(512),
  defaultBranch: z.string().max(255).nullable(),
  private: z.boolean(),
  archived: z.boolean(),
  htmlUrl: z.string().max(2048),
  cloneUrl: z.string().max(2048),
  pushedAt: Timestamp.nullable(),
  syncedAt: Timestamp,
  /** The Git host (`github.com`, a GitLab, a generic server; `host:port` when the port is not 443; PLT-06). */
  host: z.string().max(261),
  /** The connection's credentials may push (a token without `write_repository` clones only). */
  canPush: z.boolean(),
  credentialState: z.enum(GIT_CREDENTIAL_STATES),
  /** RPO-9: its server is behind a relay. */
  relay: GitRelayState.optional(),
})

export const RepositoriesQuery = z.strictObject({
  /** Part of `owner/name`, without case. */
  query: z.string().min(1).max(100).optional(),
  installationId: Id.optional(),
  /** CTL-5: also those that the person may not read at the Git host, for the pages where the organisation chooses them; for whoever has `git.installation.manage`, and without a meaning for the others. */
  whole: z.literal('true').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(512).optional(),
})

export const RepositoriesPage = Page(Repository)

export const Branch = z.strictObject({
  name: z.string().max(255),
  /** The commit the branch points at. */
  sha: z.string().max(64),
  protected: z.boolean(),
})

export const BranchesQuery = z.strictObject({
  /** The start of the branch name, without case. */
  query: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
  cursor: z.string().min(1).max(512).optional(),
})

export const BranchesPage = Page(Branch)

export const SyncRepositoriesBody = z.strictObject({
  /** One installation; every installation of the organisation when left out. */
  installationId: Id.optional(),
})

export const SyncRepositoriesAnswer = z.strictObject({
  /** The installations whose sync was queued. */
  installations: z.array(Id).max(1000),
})

export type Repository = z.infer<typeof Repository>
export type Branch = z.infer<typeof Branch>

export const REPOSITORY_ROUTES = {
  'repositories.list': defineRoute({
    id: 'repositories.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/repositories',
    params: z.strictObject({ orgId: Id }),
    query: RepositoriesQuery,
    response: RepositoriesPage,
    auth: 'session_or_token',
    scopes: ['repos:read'],
    scope: 'org',
  }),
  'repositories.branches.list': defineRoute({
    id: 'repositories.branches.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/repositories/:repositoryId/branches',
    params: z.strictObject({ orgId: Id, repositoryId: Id }),
    query: BranchesQuery,
    response: BranchesPage,
    auth: 'session',
    scope: 'org',
  }),
  'repositories.sync': defineRoute({
    id: 'repositories.sync',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/repositories/sync',
    params: z.strictObject({ orgId: Id }),
    body: SyncRepositoriesBody,
    response: SyncRepositoriesAnswer,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
} as const
