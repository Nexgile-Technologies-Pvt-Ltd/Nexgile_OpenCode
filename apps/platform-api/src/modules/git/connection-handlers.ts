/**
 * The routes of GitLab and generic connections (PLT-06 step 7; schemas in `@nexgile/platform-client`'s
 * `git-connections.ts`), for owners and admins (`git.installation.manage`):
 *
 * POST   /api/v1/orgs/:orgId/git/connections                                              git.connections.create
 * PUT    /api/v1/orgs/:orgId/git/connections/:installationId/token                        git.connections.rotate
 * POST   /api/v1/orgs/:orgId/git/connections/:installationId/repositories                 git.connections.repositories.add
 * DELETE /api/v1/orgs/:orgId/git/connections/:installationId/repositories/:repositoryId   git.connections.repositories.remove
 *
 * Create, rotate and add call the host, so they authorize in a transaction of their own and do the rest in
 * `connections.ts`, which validates before it stores anything. Create and rotate are counted per organisation (10 an
 * hour each) once authorized, refused tokens included, so the routes cannot be used to try tokens or probe hosts.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { addRepositories, createConnection, removeRepository, rotateToken, type Caller, type ConnectionResult } from './connections.ts'
import { getInstallation, repositoriesByIds } from './github/store.ts'
import { enqueueRepositoriesRemoved } from './github/sync.ts'
import { installationJson, repositoryContext, repositoryJson } from './handlers.ts'
import { credentialOf } from './token-store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the git module writes its own audit rows (git.connection.*) in the transaction of each change'

/** Creates and token rotations per organisation and hour (step 7), each counted after authorization. */
export const CONNECTION_CREATES_PER_ORG_HOUR = 10
export const TOKEN_ROTATIONS_PER_ORG_HOUR = 10
/** Additions of clone URLs per organisation and hour (each probes up to 50 repositories on the host). */
export const REPOSITORY_ADDS_PER_ORG_HOUR = 30

const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

function callerOf(ctx: RequestContext, orgId: string): Caller {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { orgId, userId: ctx.principal.userId, ip: ctx.clientIp, requestId: ctx.requestId }
}

export function gitConnectionHandlers(deps: AppDeps): {
  'git.connections.create': HandlerDef<Routes['git.connections.create']>
  'git.connections.rotate': HandlerDef<Routes['git.connections.rotate']>
  'git.connections.repositories.add': HandlerDef<Routes['git.connections.repositories.add']>
  'git.connections.repositories.remove': HandlerDef<Routes['git.connections.repositories.remove']>
} {
  const quota = async (route: string, orgId: string, limit: number) => {
    const hit = await deps.rateLimitStore.hit(`${route}:${orgId}`, limit, 3600)
    if (hit.allowed) return
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  /** The connection, the repositories of the result and the warnings, as the routes answer them. */
  const answer = (orgId: string, result: ConnectionResult) =>
    deps.db.withOrg(
      orgId,
      async (tx) => {
        const installation = await getInstallation(tx, result.installationId)
        const credential = await credentialOf(tx, result.installationId)
        if (!installation || !credential) throw new ApiError('not_found')
        const context = await repositoryContext(tx, deps.git.github.webUrl)
        const repositories = (await repositoriesByIds(tx, result.repositoryIds)).filter((r) => !r.removedAt).sort((a, b) => (a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0))
        return { installation: installationJson(installation, credential), repositories: repositories.map((r) => repositoryJson(r, context)), warnings: result.warnings }
      },
      { name: 'git_tokens.answer' },
    )

  return {
    'git.connections.create': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const caller = callerOf(ctx, params.orgId)
        await quota('git.connections.create', params.orgId, CONNECTION_CREATES_PER_ORG_HOUR)
        const result = await createConnection(deps.gitTokens, caller, {
          provider: body.provider,
          baseUrl: body.baseUrl,
          token: body.token,
          label: body.label,
          ...(body.username !== undefined ? { username: body.username } : {}),
          ...(body.cloneUrls ? { cloneUrls: body.cloneUrls } : {}),
        })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return answer(params.orgId, result)
      },
    },

    'git.connections.rotate': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const caller = callerOf(ctx, params.orgId)
        await quota('git.connections.rotate', params.orgId, TOKEN_ROTATIONS_PER_ORG_HOUR)
        const result = await rotateToken(deps.gitTokens, caller, params.installationId, { token: body.token, ...(body.username !== undefined ? { username: body.username } : {}) })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return answer(params.orgId, result)
      },
    },

    'git.connections.repositories.add': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const caller = callerOf(ctx, params.orgId)
        await quota('git.connections.repositories.add', params.orgId, REPOSITORY_ADDS_PER_ORG_HOUR)
        const result = await addRepositories(deps.gitTokens, caller, params.installationId, body.cloneUrls)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return answer(params.orgId, result)
      },
    },

    'git.connections.repositories.remove': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const caller = callerOf(ctx, params.orgId)
        const at = new Date(deps.now())
        const removed = await removeRepository(tx, { ...deps.gitTokens, now: () => at.getTime() }, caller, params.installationId, params.repositoryId)
        // PLT-05's hook takes the repository out of the workspaces that use it
        if (removed.length > 0) await enqueueRepositoriesRemoved(deps.git, tx, params.installationId, at, 'removed_from_installation')
        return undefined
      },
    },
  }
}
