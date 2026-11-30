/**
 * GitLab and other Git hosts through access tokens (PLT-06, docs/cloud/git-hosts.md), for owners and admins
 * (`git.installation.manage`):
 *
 * POST   /api/v1/orgs/:orgId/git/connections                                              git.connections.create
 * PUT    /api/v1/orgs/:orgId/git/connections/:installationId/token                        git.connections.rotate
 * POST   /api/v1/orgs/:orgId/git/connections/:installationId/repositories                 git.connections.repositories.add
 * DELETE /api/v1/orgs/:orgId/git/connections/:installationId/repositories/:repositoryId   git.connections.repositories.remove
 *
 * A connection is validated before anything is stored: a refused token, a missing scope or a host that may not be
 * called answers 400 `validation_failed` with the path (`baseUrl`, `token`, `username`, `cloneUrls`) and a message. The
 * token is never in an answer. Removal is `git.installations.detach`; the list is `repositories.list`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { GitInstallation } from './git.ts'
import { Repository } from './repositories.ts'

const Token = z.string().min(8).max(512).regex(/^[\x21-\x7e]+$/, 'printable characters without spaces')
const CloneUrls = z.array(z.string().min(1).max(2048)).min(1).max(50)

/** Warnings a create or a sync may answer with. */
export const GIT_CONNECTION_WARNINGS = ['project_limit_reached', 'cannot_push', 'clone_url_skipped'] as const

export const CreateConnectionBody = z.strictObject({
  provider: z.enum(['gitlab', 'generic']),
  /** `https://gitlab.com`, a self-managed GitLab (a sub-path is kept), or the generic server. */
  baseUrl: z.string().min(1).max(2048),
  token: Token,
  /** Generic only (GitLab uses `nexgile`). */
  username: z.string().min(1).max(100).regex(/^[^\s:]+$/, 'no spaces or colons').optional(),
  label: z.string().min(1).max(80),
  /** Generic: the repositories, on the base URL's host. */
  cloneUrls: CloneUrls.optional(),
})
export const RotateTokenBody = z.strictObject({ token: Token, username: z.string().min(1).max(100).regex(/^[^\s:]+$/, 'no spaces or colons').optional() })
export const AddRepositoriesBody = z.strictObject({ cloneUrls: CloneUrls })

export const ConnectionParams = z.strictObject({ orgId: Id, installationId: Id })
export const ConnectionRepositoryParams = z.strictObject({ orgId: Id, installationId: Id, repositoryId: Id })

export const ConnectionAnswer = z.strictObject({
  installation: GitInstallation,
  repositories: z.array(Repository).max(2000),
  warnings: z.array(z.enum(GIT_CONNECTION_WARNINGS)).max(10),
})

export const GIT_CONNECTION_ROUTES = {
  'git.connections.create': defineRoute({
    id: 'git.connections.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/git/connections',
    params: z.strictObject({ orgId: Id }),
    body: CreateConnectionBody,
    response: ConnectionAnswer,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'git.connections.rotate': defineRoute({
    id: 'git.connections.rotate',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/git/connections/:installationId/token',
    params: ConnectionParams,
    body: RotateTokenBody,
    response: ConnectionAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'git.connections.repositories.add': defineRoute({
    id: 'git.connections.repositories.add',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/git/connections/:installationId/repositories',
    params: ConnectionParams,
    body: AddRepositoriesBody,
    response: ConnectionAnswer,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'git.connections.repositories.remove': defineRoute({
    id: 'git.connections.repositories.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/git/connections/:installationId/repositories/:repositoryId',
    params: ConnectionRepositoryParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
