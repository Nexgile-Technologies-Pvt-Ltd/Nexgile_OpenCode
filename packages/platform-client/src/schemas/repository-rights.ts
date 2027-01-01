/**
 * CTL-5: which repositories a person sees and takes in an organisation (docs/cloud/repository-rights.md): those that the organisation chose, the same for
 * everybody (`list`), or what their own account may read at the Git host (`person`, `OrgGitSettings.repositories`). A person who may not read a repository of a
 * workspace has their place there closed, until they may, or until an owner of the organisation allows them this repository by name.
 *
 * GET  /api/v1/orgs/:orgId/git/my-rights          repositoryRights.mine    repo.list: what the signed-in person misses, and why
 * POST /api/v1/orgs/:orgId/git/my-rights/look     repositoryRights.look    repo.list: the same, after the Git hosts were asked again
 * GET  /api/v1/orgs/:orgId/git/closed-places      repositoryRights.closed  git.installation.manage (owners, admins)
 * PUT  /api/v1/orgs/:orgId/workspaces/:workspaceId/access/:userId/repositories   workspaces.access.allow   workspace.repository.allow (owners)
 *
 * Without the switch `cloud.repository_rights`: 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { GIT_PROVIDERS } from './git.ts'

export const REPOSITORIES_BY = ['list', 'person'] as const
export type RepositoriesBy = (typeof REPOSITORIES_BY)[number]

/**
 * Why somebody may not read a repository: the host says so (`no_access`); they linked no account there, or it works no more (`ended`), or its organisation wants
 * its own sign-in first (`sso`); nobody can sign in at this server from here (`no_sign_in`); or it did not answer for an hour (`away`).
 */
export const REPOSITORY_RIGHTS_PROBLEMS = ['no_access', 'not_linked', 'ended', 'sso', 'no_sign_in', 'away'] as const
export type RepositoryRightsProblem = (typeof REPOSITORY_RIGHTS_PROBLEMS)[number]

/** Repositories of one workspace that an owner allows one person at once: as many as a workspace holds. */
export const ALLOWED_REPOSITORIES_MAX = 200

/** A repository that is in the way, for who may know of it; `fullName` null: whoever asks may not read it either. */
export const RepositoryInTheWay = z.strictObject({ id: Id, fullName: z.string().max(512).nullable() })
export type RepositoryInTheWay = z.infer<typeof RepositoryInTheWay>

const Server = {
  provider: z.enum(GIT_PROVIDERS),
  baseUrl: z.string().max(500),
  /** Its name as people know it: `github.com`. */
  host: z.string().max(500),
}

/** A place that is closed: why, and at which Git server. */
export const ClosedPlace = z.strictObject({ why: z.enum(REPOSITORY_RIGHTS_PROBLEMS), ...Server })
export type ClosedPlace = z.infer<typeof ClosedPlace>

export const MyRepositoryRights = z.strictObject({
  by: z.enum(REPOSITORIES_BY),
  /** The Git servers that did not say what the person may read, and why. What the host refused is not told. */
  places: z.array(ClosedPlace).max(100),
  /** The person's workspaces that are closed for them. Which repository it is, is not told. */
  workspaces: z.array(z.strictObject({ id: Id, name: z.string().max(200), closed: ClosedPlace })).max(1000),
})
export type MyRepositoryRights = z.infer<typeof MyRepositoryRights>

export const ClosedPlaceOfPerson = z.strictObject({
  workspace: z.strictObject({ id: Id, name: z.string().max(200) }),
  person: z.strictObject({ userId: Id, displayName: z.string().max(200).nullable(), email: z.string().max(320).nullable() }),
  role: z.enum(['owner', 'editor', 'viewer']),
  closed: ClosedPlace,
  since: Timestamp,
  repositories: z.array(RepositoryInTheWay).max(ALLOWED_REPOSITORIES_MAX),
  /** Others that an owner allowed them there already: they are in the next list of `workspaces.access.allow` too. */
  allowed: z.array(RepositoryInTheWay).max(ALLOWED_REPOSITORIES_MAX),
})
export type ClosedPlaceOfPerson = z.infer<typeof ClosedPlaceOfPerson>

export const ClosedPlacesQuery = PageQuery.extend({
  /** Part of the name of the workspace, of the person or of the repository, without case. */
  q: z.string().trim().min(1).max(100).optional(),
})
export const ClosedPlacesPage = Page(ClosedPlaceOfPerson)

/** The repositories of the workspace that the person may use there although they may not read them at the host; the whole list, so an empty one takes it back. */
export const AllowRepositoriesBody = z.strictObject({ repositoryIds: z.array(Id).max(ALLOWED_REPOSITORIES_MAX) })

export const AllowedRepositories = z.strictObject({
  allowed: z.array(RepositoryInTheWay).max(ALLOWED_REPOSITORIES_MAX),
  /** Null: the workspace is open for the person now. */
  closed: ClosedPlace.nullable(),
  repositories: z.array(RepositoryInTheWay).max(ALLOWED_REPOSITORIES_MAX),
})
export type AllowedRepositories = z.infer<typeof AllowedRepositories>

const Org = z.strictObject({ orgId: Id })

export const REPOSITORY_RIGHTS_ROUTES = {
  'repositoryRights.mine': defineRoute({
    id: 'repositoryRights.mine', method: 'GET', path: '/api/v1/orgs/:orgId/git/my-rights', params: Org, response: MyRepositoryRights, auth: 'session', scope: 'org',
  }),
  'repositoryRights.look': defineRoute({
    id: 'repositoryRights.look', method: 'POST', path: '/api/v1/orgs/:orgId/git/my-rights/look', params: Org, response: MyRepositoryRights, auth: 'session', scope: 'org',
  }),
  'repositoryRights.closed': defineRoute({
    id: 'repositoryRights.closed', method: 'GET', path: '/api/v1/orgs/:orgId/git/closed-places', params: Org, query: ClosedPlacesQuery, response: ClosedPlacesPage, auth: 'session', scope: 'org',
  }),
  'workspaces.access.allow': defineRoute({
    id: 'workspaces.access.allow', method: 'PUT', path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/access/:userId/repositories',
    params: z.strictObject({ orgId: Id, workspaceId: Id, userId: Id }), body: AllowRepositoriesBody, response: AllowedRepositories, auth: 'session', scope: 'org',
  }),
} as const
