/**
 * SRC-2 (#893): the routes of the connections to document systems (`knowledge.connect`: Owners and Admins; another
 * member gets 403, someone outside the organisation 404). The rules are in service.ts.
 *
 * Creating, checking, resuming, changing the credential and choosing places call the document system, so these routes
 * authorize in a transaction of their own and do the rest in the service's. How often an organisation may try a
 * credential or an address is counted once the person is authorized, refused tries included, so the routes cannot be
 * used to guess a secret or to look around in a network.
 */
import type { KNOWLEDGE_CONNECTION_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf } from '../../specs/http.ts'
import type { KnowledgeContext } from '../files.ts'
import {
  changeCredential,
  checkNow,
  CONNECTION_CHECKS_PER_ORG_HOUR,
  CONNECTION_TRIES_PER_ORG_HOUR,
  createConnection,
  getConnection,
  getConnections,
  pauseConnection,
  removeConnection,
  resumeConnection,
  updateConnection,
  type ConnectionCaller,
} from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const OWN_ROWS = 'connections/service.ts writes its own audit rows (specs.knowledge.connection_*) in the transaction of each change'

export function knowledgeConnectionHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_CONNECTION_ROUTES> {
  const connections = deps.knowledgeConnections
  const context = (ctx: RequestContext): KnowledgeContext => ({
    audit: deps.auditSink,
    config: deps.config.knowledge,
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Knowledge limit reached', { event: 'specs.limit_reached', limit })
    },
  })
  const callerOf = (ctx: RequestContext, orgId: string): ConnectionCaller => {
    const { userId, meta } = actorOf(ctx)
    return { orgId, userId, meta }
  }
  const quota = async (of: 'checks' | 'tries', orgId: string) => {
    const key = `specs.knowledge_connections.${of}`
    const hit = await deps.rateLimitStore.hit(`${key}:${orgId}`, of === 'checks' ? CONNECTION_CHECKS_PER_ORG_HOUR : CONNECTION_TRIES_PER_ORG_HOUR, 3600)
    if (hit.allowed) return
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: key })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
  const authz = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  const calls = { ...authz, transaction: 'authz-only' } as const

  return {
    'specs.knowledgeConnections.list': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { connections: await getConnections(orgScope(ctx).tx, deps.now()) }
      },
    },

    'specs.knowledgeConnections.create': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        await quota('tries', params.orgId)
        return { connection: await createConnection(connections, context(ctx), callerOf(ctx, params.orgId), body) }
      },
    },

    'specs.knowledgeConnections.get': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { connection: await getConnection(orgScope(ctx).tx, params.connectionId, deps.now()) }
      },
    },

    'specs.knowledgeConnections.update': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        if (body.places !== undefined) await quota('checks', params.orgId)
        return { connection: await updateConnection(connections, callerOf(ctx, params.orgId), params.connectionId, body) }
      },
    },

    'specs.knowledgeConnections.delete': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, query }) {
        const removed = await removeConnection(orgScope(ctx).tx, connections, context(ctx), callerOf(ctx, params.orgId), params.connectionId, query.copies)
        ctx.log.info('Knowledge connection removed', { event: 'knowledge.connection_removed', connection_id: params.connectionId, copies: query.copies, ...removed })
        return undefined
      },
    },

    'specs.knowledgeConnections.check': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await quota('checks', params.orgId)
        return { connection: await checkNow(connections, callerOf(ctx, params.orgId), params.connectionId) }
      },
    },

    'specs.knowledgeConnections.setCredential': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        await quota('tries', params.orgId)
        return { connection: await changeCredential(connections, callerOf(ctx, params.orgId), params.connectionId, body) }
      },
    },

    'specs.knowledgeConnections.pause': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        return { connection: await pauseConnection(orgScope(ctx).tx, connections, callerOf(ctx, params.orgId), params.connectionId) }
      },
    },

    'specs.knowledgeConnections.resume': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await quota('checks', params.orgId)
        return { connection: await resumeConnection(connections, callerOf(ctx, params.orgId), params.connectionId) }
      },
    },
  }
}
