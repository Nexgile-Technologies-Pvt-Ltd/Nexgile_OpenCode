/**
 * The routes of an organisation's own roles (CTL-3; schemas: `@nexgile/platform-client` schemas/own-roles.ts; rules: service.ts), behind `cloud.own_roles`.
 *
 * GET    /api/v1/orgs/:orgId/roles                            roles.list             role.manage
 * POST   /api/v1/orgs/:orgId/roles                            roles.create           role.manage
 * PATCH  /api/v1/orgs/:orgId/roles/:roleId                    roles.update           role.manage
 * DELETE /api/v1/orgs/:orgId/roles/:roleId                    roles.delete           role.manage
 * GET    /api/v1/orgs/:orgId/roles/:roleId/holders            roles.holders          role.manage
 * POST   /api/v1/orgs/:orgId/roles/:roleId/holders            roles.give             role.manage; for a service token api_token.service.manage too
 * DELETE /api/v1/orgs/:orgId/roles/:roleId/holders/:grantId   roles.take             role.manage
 * GET    /api/v1/orgs/:orgId/roles/:roleId/candidates         roles.candidates       role.manage
 * GET    /api/v1/orgs/:orgId/members/:userId/rights           orgs.members.rights    member.list for oneself; else role.manage or member.role.update
 */
import { memberAllows, rightsOfMember, type ROUTES } from '@nexgile/platform-client'
import { AuthzRefusal, orgScope } from '../../authz/authorize.ts'
import { mayHere, standingHere, standingIn } from '../../authz/own-roles.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { OrgStore } from '../orgs/store.ts'
import { createRole, deleteRole, giveRole, takeRole, updateRole, type OwnRolesEnv, type RoleActor } from './service.ts'
import { findCandidates, getRole, listHolders, listRoles, memberRights } from './store.ts'

type Routes = typeof ROUTES
type Ids = 'roles.list' | 'roles.create' | 'roles.update' | 'roles.delete' | 'roles.holders' | 'roles.give' | 'roles.take' | 'roles.candidates' | 'orgs.members.rights'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OWN_AUDIT = { none: 'the handler writes role.created, role.changed, role.deleted, role.given or role.taken in the transaction of the change' }
const MANAGE = { action: 'role.manage', orgFrom: 'params.orgId' } as const

const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

function actorOf(ctx: RequestContext): RoleActor {
  const p = ctx.principal
  if (p.kind !== 'user' && p.kind !== 'api_token') throw new ApiError('unauthenticated')
  const isService = p.kind === 'api_token' && p.tokenKind === 'service'
  return {
    userId: p.userId,
    personId: isService ? null : p.userId,
    standing: standingHere(orgScope(ctx)),
    requestId: ctx.requestId,
    ip: ctx.clientIp,
    userAgent: cut(ctx.headers.get('user-agent'), 512),
    ...(p.kind === 'api_token' && { tokenId: p.tokenId }),
  }
}

export function ownRoleHandlers(deps: AppDeps): Pick<{ [K in keyof Routes]: HandlerDef<Routes[K]> }, Ids> {
  const env: OwnRolesEnv = { audit: deps.auditSink, now: deps.now, orgs: new OrgStore(deps.db, deps.now, deps.config.orgs, deps.auditSink) }
  return {
    'roles.list': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      handle(ctx) {
        noStore(ctx)
        return listRoles(orgScope(ctx).tx, rightsOfMember(standingHere(orgScope(ctx))))
      },
    },
    'roles.create': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { body }) {
        noStore(ctx)
        return createRole(env, orgScope(ctx).tx, actorOf(ctx), body)
      },
    },
    'roles.update': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        return updateRole(env, orgScope(ctx).tx, actorOf(ctx), params.roleId, body)
      },
    },
    'roles.delete': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params, query }) {
        await deleteRole(env, orgScope(ctx).tx, actorOf(ctx), params.roleId, query)
        return undefined
      },
    },
    'roles.holders': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      handle(ctx, { params, query }) {
        noStore(ctx)
        return listHolders(orgScope(ctx).tx, params.roleId, query)
      },
    },
    'roles.give': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params, body }) {
        noStore(ctx)
        return { given: await giveRole(env, orgScope(ctx).tx, actorOf(ctx), params.roleId, body) }
      },
    },
    'roles.take': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params }) {
        await takeRole(env, orgScope(ctx).tx, actorOf(ctx), params.roleId, params.grantId)
        return undefined
      },
    },
    'roles.candidates': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        if (!(await getRole(tx, params.roleId))) throw new ApiError('not_found', 'There is no such role.')
        return findCandidates(tx, params.roleId, query.q, mayHere(orgScope(ctx), 'api_token.service.manage'))
      },
    },
    'orgs.members.rights': {
      authz: { action: 'member.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        noStore(ctx)
        const scope = orgScope(ctx)
        const caller = standingHere(scope)
        const isOwn = ctx.principal.kind === 'user' && ctx.principal.userId === params.userId
        if (!isOwn && !memberAllows(caller, 'role.manage') && !memberAllows(caller, 'member.role.update')) throw new AuthzRefusal('role.manage', 'role', 'forbidden')
        const standing = await standingIn(scope.tx, params.userId)
        if (!standing) throw new ApiError('not_found')
        return memberRights(scope.tx, params.userId, standing)
      },
    },
  }
}
