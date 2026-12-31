/**
 * The requests of people who ask to be let in, for whoever may invite people (docs/cloud/organisations-and-roles.md
 * #asking-to-be-let-in). Asking itself is `me.company.ask` (modules/company/handlers.ts).
 */
import { mayGiveRole, type ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { standingHere } from '../../authz/own-roles.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { notifyJoinAccepted } from '../../notifications/producers.ts'
import { cut } from '../identity/store.ts'
import { notTheirsToGive, OrgStore, type Actor } from '../orgs/store.ts'
import { JoinRequestStore } from './store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the module writes its own audit rows in the same transaction as the change'
const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

function actorOf(ctx: RequestContext): Actor {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { userId: ctx.principal.userId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

export function joinRequestHandlers(deps: AppDeps): {
  'orgs.joinRequests.list': HandlerDef<Routes['orgs.joinRequests.list']>
  'orgs.joinRequests.accept': HandlerDef<Routes['orgs.joinRequests.accept']>
  'orgs.joinRequests.decline': HandlerDef<Routes['orgs.joinRequests.decline']>
} {
  const store = new JoinRequestStore(deps.now, deps.auditSink, new OrgStore(deps.db, deps.now, deps.config.orgs, deps.auditSink))
  return {
    'orgs.joinRequests.list': {
      authz: { action: 'member.invite', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return store.list(orgScope(ctx).tx, query)
      },
    },

    'orgs.joinRequests.accept': {
      authz: { action: 'member.invite', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        if (!mayGiveRole(standingHere(orgScope(ctx)), body.role)) throw notTheirsToGive('member.invite', body.role)
        const { userId } = await store.accept(tx, actor, params.requestId, body.role)
        await notifyJoinAccepted(deps.notifier, tx, { requestId: params.requestId, userId, role: body.role, acceptedBy: actor.userId })
        return undefined
      },
    },

    'orgs.joinRequests.decline': {
      authz: { action: 'member.invite', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await store.decline(orgScope(ctx).tx, actorOf(ctx), params.requestId)
        return undefined
      },
    },
  }
}
