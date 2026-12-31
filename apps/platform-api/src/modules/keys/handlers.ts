/**
 * The secrets routes and the JWKS (PLT-09 steps 4 and 7).
 *
 * GET    /api/v1/orgs/:orgId/secrets                                    secrets.org.list         secret.org.read
 * PUT    /api/v1/orgs/:orgId/secrets/:name                              secrets.org.put          secret.org.manage
 * DELETE /api/v1/orgs/:orgId/secrets/:name                              secrets.org.delete       secret.org.manage
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets            secrets.workspace.list   workspace.secret.manage (resource grant)
 * PUT    /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name      secrets.workspace.put    workspace.secret.manage (resource grant)
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name      secrets.workspace.delete workspace.secret.manage (resource grant)
 * GET    /internal/v1/jwks.json (internal listener)                     keys.jwks                public
 *
 * `workspace.secret.manage` comes only from the `workspace` resource grant resolver (PLT-07 gives it to the workspace's
 * owner); until one is registered every workspace secret route refuses (404 for non-members, 403 for members).
 *
 * Limits (step 10): writes 60 a minute per person over every secret write route (PUT and DELETE, organisation and
 * workspace) and 600 an hour per organisation, both counted after authorization, so people outside cannot use up an
 * organisation's writes; lists 120 a minute per person. Each route also has its own binder limit (the same 60 a
 * minute per person), which turns floods away before authorization.
 */
import { JWKS_MAX_AGE_SECONDS, memberAllows, secretNameProblem, type ROUTES, type SecretKind } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import type { SecretActor, SecretScope } from './secrets-service.ts'

type Routes = typeof ROUTES

/** Secret writes of one organisation in an hour, counted after authorization (step 10). */
export const SECRET_WRITES_PER_ORG_HOUR = 600
/** Secret writes of one person in a minute, over all secret write routes together (step 10). */
export const SECRET_WRITES_PER_USER_MINUTE = 60

const LISTS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: SECRET_WRITES_PER_USER_MINUTE, windowSeconds: 60 }
const OWN_AUDIT = 'the secrets module writes its own audit rows (secret.created, secret.updated, secret.deleted) in the transaction of the change'

function actorOf(ctx: RequestContext): SecretActor {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { userId: ctx.principal.userId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

/** 400 naming `params.name` when the name breaks the rule of its kind or is reserved. */
export function checkSecretName(name: string, kind: SecretKind): void {
  const problem = secretNameProblem(name, kind)
  if (problem) throw new ApiError('validation_failed', undefined, { details: [{ path: 'params.name', message: problem }] })
}

/** `If-None-Match: *` makes a PUT create-only; any other value is refused (no ETags here). */
function createOnly(ctx: RequestContext): boolean {
  const value = ctx.headers.get('if-none-match')
  if (value === null) return false
  if (value.trim() === '*') return true
  throw new ApiError('bad_request', 'If-None-Match accepts only "*" here.', { details: { header: 'If-None-Match' } })
}

const workspaceResource = (input: { params: { orgId: string; workspaceId: string } }) => ({ type: 'workspace', id: input.params.workspaceId, orgId: input.params.orgId })

export function keyHandlers(deps: AppDeps): {
  'secrets.org.list': HandlerDef<Routes['secrets.org.list']>
  'secrets.org.put': HandlerDef<Routes['secrets.org.put']>
  'secrets.org.delete': HandlerDef<Routes['secrets.org.delete']>
  'secrets.workspace.list': HandlerDef<Routes['secrets.workspace.list']>
  'secrets.workspace.put': HandlerDef<Routes['secrets.workspace.put']>
  'secrets.workspace.delete': HandlerDef<Routes['secrets.workspace.delete']>
  'keys.jwks': HandlerDef<Routes['keys.jwks']>
} {
  const secrets = () => deps.keys.secrets

  const limit = async (bucket: string, key: string, max: number, windowSeconds: number) => {
    const result = await deps.rateLimitStore.hit(key, max, windowSeconds)
    if (result.allowed) return
    const retryAfter = Math.max(1, Math.ceil((result.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: bucket })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  /**
   * 429 after `SECRET_WRITES_PER_USER_MINUTE` writes of the caller in a minute, or `SECRET_WRITES_PER_ORG_HOUR` writes
   * of the organisation in an hour (only members reach this). A refusal of the first does not count against the second.
   */
  const writeQuota = async (ctx: RequestContext, orgId: string) => {
    await limit('secrets.writes.user', `secrets.writes.user:${actorOf(ctx).userId}`, SECRET_WRITES_PER_USER_MINUTE, 60)
    await limit('secrets.writes', `secrets.writes:${orgId}`, SECRET_WRITES_PER_ORG_HOUR, 3600)
  }

  const list = async (ctx: RequestContext, scope: SecretScope) => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return { items: await secrets().list(orgScope(ctx).tx, scope) }
  }

  const put = async (ctx: RequestContext, scope: SecretScope, name: string, body: Parameters<ReturnType<typeof secrets>['put']>[4]) => {
    checkSecretName(name, body.kind)
    const only = createOnly(ctx)
    const { tx } = orgScope(ctx)
    await writeQuota(ctx, tx.orgId)
    const { created, secret } = await secrets().put(tx, actorOf(ctx), scope, name, body, { createOnly: only })
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return created ? new WithStatus(201, { secret }) : { secret }
  }

  const remove = async (ctx: RequestContext, scope: SecretScope, name: string) => {
    const { tx } = orgScope(ctx)
    await writeQuota(ctx, tx.orgId)
    if (!(await secrets().remove(tx, actorOf(ctx), scope, name))) throw new ApiError('not_found')
    return undefined
  }

  return {
    'secrets.org.list': {
      authz: { action: 'secret.org.read', orgFrom: 'params.orgId' },
      rateLimit: LISTS,
      audit: null,
      handle: async (ctx) => {
        const { items } = await list(ctx, { scope: 'org' })
        // The last signs of a value are for whoever may replace it; who may only see which secrets there are gets none
        return { items: memberAllows(orgScope(ctx).standing, 'secret.org.manage') ? items : items.map((item) => ({ ...item, valueHint: null })) }
      },
    },
    'secrets.org.put': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => put(ctx, { scope: 'org' }, params.name, body),
    },
    'secrets.org.delete': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params }) => remove(ctx, { scope: 'org' }, params.name),
    },
    'secrets.workspace.list': {
      authz: { action: 'workspace.secret.manage', orgFrom: 'params.orgId', resource: workspaceResource },
      rateLimit: LISTS,
      audit: null,
      handle: (ctx, { params }) => list(ctx, { scope: 'workspace', workspaceId: params.workspaceId }),
    },
    'secrets.workspace.put': {
      authz: { action: 'workspace.secret.manage', orgFrom: 'params.orgId', resource: workspaceResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => put(ctx, { scope: 'workspace', workspaceId: params.workspaceId }, params.name, body),
    },
    'secrets.workspace.delete': {
      authz: { action: 'workspace.secret.manage', orgFrom: 'params.orgId', resource: workspaceResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params }) => remove(ctx, { scope: 'workspace', workspaceId: params.workspaceId }, params.name),
    },
    'keys.jwks': {
      authz: { public: 'the public keys runners verify platform tokens with; served on the internal listener only' },
      rateLimit: { key: 'ip', limit: 600, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', `public, max-age=${JWKS_MAX_AGE_SECONDS}`)
        return deps.keys.signing.jwks()
      },
    },
  }
}
