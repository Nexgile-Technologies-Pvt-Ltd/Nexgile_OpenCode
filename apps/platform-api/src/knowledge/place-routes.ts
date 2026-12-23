/**
 * SRC-3.2 (#899): the routes that choose what is copied from a connected document system (`knowledge.connect`: Owners and
 * Admins of the organisation; another member gets 403, someone outside it 404). The rules are in places.ts.
 *
 * Listing, looking up and connecting call the document system, so these routes authorize in a transaction of their own. How
 * often an organisation may look up an address, and count a place, is limited: each count lists a whole library.
 *
 * The switch `specs.knowledge_places` is checked by the binder for all of them but `leave`, so that an Admin can always end a
 * copy.
 */
import type { KNOWLEDGE_PLACE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { quotaExceeded } from '../modules/storage/quota.ts'
import { OBJECT_CLASSES } from '../modules/storage/classes.ts'
import { actorOf } from '../specs/http.ts'
import type { ConnectionCaller } from './connections/service.ts'
import type { KnowledgeContext } from './files.ts'
import { cancelChoice, changeChoice, confirmChoice, connectPlace, getChoice, leavePlace, listPlaces, lookUpPlace, type PlaceDeps } from './places.ts'

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each asks the document system. */
const PLACES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Addresses an organisation looks up, and counts it starts, in an hour. */
export const PLACE_LOOKUPS_PER_ORG_HOUR = 60
export const PLACE_COUNTS_PER_ORG_HOUR = 60
const OWN_ROWS = 'places.ts and connections/service.ts write their own audit rows (specs.knowledge.source_*, connection_*) in the transaction of each change'

export function knowledgePlaceHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_PLACE_ROUTES> {
  const storage = deps.usage.quotas.storagePolicy(OBJECT_CLASSES)
  const places: PlaceDeps = {
    db: deps.db,
    connections: deps.knowledgeConnections,
    connectors: deps.knowledgeConnectors,
    config: deps.config.knowledge,
    now: deps.now,
    async requireStorage(tx, bytes) {
      const room = await storage.check(tx, tx.orgId, bytes)
      if (!room.allowed) throw quotaExceeded(room)
    },
  }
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
  const quota = async (of: 'lookups' | 'counts', orgId: string) => {
    const key = `specs.knowledge_places.${of}`
    const hit = await deps.rateLimitStore.hit(`${key}:${orgId}`, of === 'lookups' ? PLACE_LOOKUPS_PER_ORG_HOUR : PLACE_COUNTS_PER_ORG_HOUR, 3600)
    if (hit.allowed) return
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: key })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
  const authz = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  const calls = { ...authz, transaction: 'authz-only' } as const

  return {
    'specs.knowledgePlaces.list': {
      authz: calls,
      rateLimit: PLACES,
      audit: null,
      async handle(_ctx, { params, query }) {
        return listPlaces(places, params.orgId, params.connectionId, query)
      },
    },

    'specs.knowledgePlaces.find': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        await quota('lookups', params.orgId)
        return lookUpPlace(places, callerOf(ctx, params.orgId), params.connectionId, body.address)
      },
    },

    'specs.knowledgePlaces.connect': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        await quota('counts', params.orgId)
        const choice = await connectPlace(places, context(ctx), callerOf(ctx, params.orgId), params.connectionId, body)
        ctx.log.info('Knowledge place chosen', { event: 'knowledge.place_chosen', connection_id: params.connectionId, source_id: choice.source.id, project_id: body.projectId, run_id: choice.count?.id })
        return { choice }
      },
    },

    'specs.knowledgePlaces.get': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { choice: await getChoice(orgScope(ctx).tx, places, callerOf(ctx, params.orgId), params.sourceId) }
      },
    },

    'specs.knowledgePlaces.change': {
      authz,
      rateLimit: CHANGES,
      audit: { none: 'only counts: what comes of it is audited when a person confirms the numbers (specs.knowledge.source_confirmed)' },
      async handle(ctx, { params, body }) {
        await quota('counts', params.orgId)
        const choice = await changeChoice(orgScope(ctx).tx, places, callerOf(ctx, params.orgId), params.sourceId, body.filters)
        ctx.log.info('Knowledge place is counted again', { event: 'knowledge.place_counted_again', source_id: params.sourceId, run_id: choice.count?.id })
        return { choice }
      },
    },

    'specs.knowledgePlaces.confirm': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const { choice, files } = await confirmChoice(orgScope(ctx).tx, places, context(ctx), callerOf(ctx, params.orgId), params.sourceId, body.countId)
        ctx.log.info('Knowledge place confirmed', { event: 'knowledge.place_confirmed', source_id: params.sourceId, run_id: body.countId, files })
        return { choice }
      },
    },

    'specs.knowledgePlaces.cancel': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await cancelChoice(orgScope(ctx).tx, context(ctx), callerOf(ctx, params.orgId), params.sourceId)
        return undefined
      },
    },

    'specs.knowledgePlaces.leave': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, query }) {
        const { files } = await leavePlace(orgScope(ctx).tx, places, context(ctx), callerOf(ctx, params.orgId), params.sourceId, query.copies)
        ctx.log.info('Knowledge place left', { event: 'knowledge.place_left', source_id: params.sourceId, copies: query.copies, files })
        return undefined
      },
    },
  }
}
