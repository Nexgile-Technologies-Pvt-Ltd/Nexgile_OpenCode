/**
 * A viewer asks for the role Editor, and whoever may change roles decides (docs/cloud/organisations-and-roles.md
 * #asking-for-the-role-editor).
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { standingHere } from '../../authz/own-roles.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { notifyRoleGiven, notifyRoleRequested } from '../../notifications/producers.ts'
import { cut } from '../identity/store.ts'
import { OrgStore, type Actor } from '../orgs/store.ts'
import { RoleRequestStore } from './store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the module writes its own audit rows in the same transaction as the change'
const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const ASKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3600 }
const DECIDES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

function actorOf(ctx: RequestContext): Actor {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { userId: ctx.principal.userId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

export function roleRequestHandlers(deps: AppDeps): {
  'orgs.roleRequest.get': HandlerDef<Routes['orgs.roleRequest.get']>
  'orgs.roleRequest.make': HandlerDef<Routes['orgs.roleRequest.make']>
  'orgs.roleRequests.list': HandlerDef<Routes['orgs.roleRequests.list']>
  'orgs.roleRequests.accept': HandlerDef<Routes['orgs.roleRequests.accept']>
  'orgs.roleRequests.decline': HandlerDef<Routes['orgs.roleRequests.decline']>
} {
  const store = new RoleRequestStore(deps.now, deps.auditSink, new OrgStore(deps.db, deps.now, deps.config.orgs, deps.auditSink))
  return {
    'orgs.roleRequest.get': {
      authz: { action: 'member.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return store.get(orgScope(ctx).tx, actorOf(ctx).userId)
      },
    },

    'orgs.roleRequest.make': {
      authz: { action: 'member.list', orgFrom: 'params.orgId' },
      rateLimit: ASKS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const made = await store.make(tx, actor, body.note ?? null)
        if (made) await notifyRoleRequested(deps.notifier, tx, { requestId: made.id, userId: actor.userId })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return store.get(tx, actor.userId)
      },
    },

    'orgs.roleRequests.list': {
      authz: { action: 'member.role.update', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return store.list(orgScope(ctx).tx, query)
      },
    },

    'orgs.roleRequests.accept': {
      authz: { action: 'member.role.update', orgFrom: 'params.orgId' },
      rateLimit: DECIDES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const { userId } = await store.accept(tx, actor, standingHere(orgScope(ctx)), params.requestId)
        await notifyRoleGiven(deps.notifier, tx, { requestId: params.requestId, userId, role: 'editor', acceptedBy: actor.userId })
        return undefined
      },
    },

    'orgs.roleRequests.decline': {
      authz: { action: 'member.role.update', orgFrom: 'params.orgId' },
      rateLimit: DECIDES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await store.decline(orgScope(ctx).tx, actorOf(ctx), params.requestId)
        return undefined
      },
    },
  }
}
