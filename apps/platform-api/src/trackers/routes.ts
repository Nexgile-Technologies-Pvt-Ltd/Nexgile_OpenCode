/**
 * JSY-1.1 (#1087): the routes of the trackers (`SPECS_TRACKER_ROUTES`). Who sees a Specs project sees what is copied into it
 * and how the last reading went (`specs.project.view`); choosing, pausing, reading and removing need `knowledge.connect`
 * (Owners and Admins of the organisation) on a project that is there: an archived one answers 404. The rules are in
 * service.ts.
 *
 * JSY-1.2: a mapping (mappings.ts) is seen with the project and kept by who manages it (`specs.project.manage`). It calls
 * nothing outside, so it goes on while the kill switch is off, for a copy that is there.
 *
 * RPL-9: a project that can only be read takes no tracker, and none of its trackers is changed or read there. One can be removed.
 */
import type { SPECS_TRACKER_ROUTES } from '@nexgile/platform-client'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../authz/authorize.ts'
import { memberAllows } from '../authz/policy.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import type { ConnectionCaller } from '../knowledge/connections/service.ts'
import { refuseReadOnly, registerSpecsResolver, SpecsForbidden, specsCheckOf } from '../specs/authz.ts'
import { actorOf, projectResource, READS, traceProject } from '../specs/http.ts'
import { commentsOnOf } from './comments.ts'
import { TRACKERS_FLAG } from './read.ts'
import { addTracker, getTracker, getTrackers, readTracker, removeTracker, trackerChoices, updateTracker, type TrackerDeps } from './service.ts'
import { mappingView, removeMappingSet, saveMapping } from './mappings.ts'
import { findTracker, projectOfTracker } from './store.ts'

const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each asks Jira. */
const CHOICES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OWN_ROWS = 'trackers/service.ts writes its own audit rows (specs.tracker.*) in the transaction of each change'

const trackerResource = (i: { params: { orgId: string; trackerId: string } }): ResourceRef => ({ type: 'spec_tracker', id: i.params.trackerId, orgId: i.params.orgId })

/** main.ts: a tracker resolves to its Specs project (idempotent). */
export function registerTrackerResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (!registry.get('spec_tracker')) registerSpecsResolver('spec_tracker', projectOfTracker, registry)
}

export function trackerHandlers(deps: AppDeps): Handlers<typeof SPECS_TRACKER_ROUTES> {
  const trackers: TrackerDeps = { db: deps.db, auditSink: deps.auditSink, connections: deps.knowledgeConnections, comments: commentsOnOf(deps), now: deps.now }
  const check = specsCheckOf(deps)
  const callerOf = (ctx: RequestContext, orgId: string): ConnectionCaller => {
    const { userId, meta } = actorOf(ctx)
    return { orgId, userId, meta }
  }
  /** 404 for a project that is archived, or that the person does not see. */
  const requireSight = async (ctx: RequestContext, projectId: string): Promise<void> => {
    traceProject(ctx, projectId)
    await check(orgScope(ctx).tx, actorOf(ctx), 'project.view', { projectId })
  }
  const requireTracker = async (ctx: RequestContext, trackerId: string): Promise<string> => {
    const row = await findTracker(orgScope(ctx).tx, trackerId)
    if (!row) throw new ApiError('not_found')
    await requireSight(ctx, row.projectId)
    return row.projectId
  }
  const authz = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  const onLimitOf = (ctx: RequestContext) => (limit: string) => {
    deps.metrics.specsLimitReached.inc({ limit })
    ctx.log.info('Tracker limit reached', { event: 'specs.limit_reached', limit })
  }
  const mappingDeps = (ctx: RequestContext) => ({ auditSink: deps.auditSink, now: deps.now, onLimit: onLimitOf(ctx) })
  const isAdmin = (ctx: RequestContext) => memberAllows(orgScope(ctx).standing, 'knowledge.connect')
  const mapping = async (ctx: RequestContext, orgId: string, trackerId: string, setId?: string) => {
    const { tx } = orgScope(ctx)
    const row = await findTracker(tx, trackerId)
    if (!row) throw new ApiError('not_found')
    const actor = actorOf(ctx)
    const canManage = await check(tx, actor, 'project.manage', { projectId: row.projectId }).then(
      () => true,
      (err: unknown) => {
        if (err instanceof SpecsForbidden) return false
        throw err
      },
    )
    return { mapping: await mappingView(tx, trackerId, { userId: actor.userId, canManage, admin: isAdmin(ctx) }, setId) }
  }

  return {
    'specs.trackers.choices': {
      authz: { ...authz, transaction: 'authz-only' },
      rateLimit: CHOICES,
      audit: null,
      async handle(_ctx, { params, query }) {
        return trackerChoices(trackers, params.orgId, params.connectionId, query)
      },
    },

    'specs.trackers.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        const enabled = deps.flags.isEnabled(TRACKERS_FLAG, { orgId: params.orgId, userId: actorOf(ctx).userId })
        return { trackers: await getTrackers(tx, params.projectId), canManage: enabled && memberAllows(standing, 'knowledge.connect'), enabled }
      },
    },

    'specs.trackers.add': {
      authz: { ...authz, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return {
          tracker: await addTracker(trackers, callerOf(ctx, params.orgId), params.projectId, body, {
            sees: async (tx) => {
              await check(tx, actorOf(ctx), 'project.view', { projectId: params.projectId })
              await refuseReadOnly(tx, params.projectId)
            },
            onLimit: onLimitOf(ctx),
          }),
        }
      },
    },

    'specs.trackers.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: trackerResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { tracker: await getTracker(orgScope(ctx).tx, trackers, params.trackerId) }
      },
    },

    'specs.trackers.update': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        await refuseReadOnly(orgScope(ctx).tx, await requireTracker(ctx, params.trackerId))
        return { tracker: await updateTracker(orgScope(ctx).tx, trackers, callerOf(ctx, params.orgId), params.trackerId, body) }
      },
    },

    'specs.trackers.read': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await refuseReadOnly(orgScope(ctx).tx, await requireTracker(ctx, params.trackerId))
        return { tracker: await readTracker(orgScope(ctx).tx, trackers, callerOf(ctx, params.orgId), params.trackerId) }
      },
    },

    'specs.trackers.remove': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, query }) {
        await requireTracker(ctx, params.trackerId)
        await removeTracker(orgScope(ctx).tx, trackers, callerOf(ctx, params.orgId), params.trackerId, query.copy)
        return undefined
      },
    },

    'specs.trackers.mapping': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: trackerResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return mapping(ctx, params.orgId, params.trackerId, query.set)
      },
    },

    'specs.trackers.saveMapping': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: trackerResource },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        await requireTracker(ctx, params.trackerId)
        await saveMapping(orgScope(ctx).tx, mappingDeps(ctx), callerOf(ctx, params.orgId), params.trackerId, body, { admin: isAdmin(ctx) })
        return mapping(ctx, params.orgId, params.trackerId)
      },
    },

    'specs.trackers.removeMappingSet': {
      authz: { action: 'specs.project.create', orgFrom: 'params.orgId' },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await removeMappingSet(orgScope(ctx).tx, mappingDeps(ctx), callerOf(ctx, params.orgId), params.setId, { admin: isAdmin(ctx) })
        return undefined
      },
    },
  }
}
