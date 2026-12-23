/**
 * The routes of a project's open points (REG-1, `SPECS_OPEN_POINT_ROUTES`; docs/specs/open-points.md). Everyone who can
 * view the project reads them, `specs.document.comment` lets a person add, comment and link; what needs
 * `specs.document.edit`, or the person's own point, is checked by the service (service.ts) under the point's lock. While
 * `specs.open_points` is off every route answers 403 `feature_disabled`; nothing is deleted.
 */
import type { SPECS_OPEN_POINT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { readerOf } from '../requirement-sources.ts'
import { deputiesNow, standsInFor } from '../deputies/store.ts'
import { addPoint, commentPoint, decidePoint, linkPoint, logDecision, OPEN_POINTS_FLAG, pointDetail, requireOpenPoints, unlinkPoint, updatePoint, type OpenPointsEnv } from './service.ts'
import { listPointRows, pointsFor, readPoint } from './store.ts'

export function openPointsEnv(deps: AppDeps): OpenPointsEnv {
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    notifier: createSpecsNotifier(deps.notifier),
    flagEnabled: (who) => deps.flags.isEnabled(OPEN_POINTS_FLAG, who),
    deputies: (orgId) => deputiesNow(deps, orgId),
  }
}

type R = typeof SPECS_OPEN_POINT_ROUTES

export function openPointHandlers(deps: AppDeps): Handlers<R> {
  const env = () => openPointsEnv(deps)
  /** Who reads, once the switch is on for them. */
  const readerIn = (ctx: RequestContext, params: { orgId: string; projectId: string }) => {
    const reader = readerOf(ctx.principal)
    requireOpenPoints(env(), params.orgId, reader.userId)
    traceProject(ctx, params.projectId)
    return reader
  }
  const read = { authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const write = { rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  // finding a place reads the live document first, outside the transaction that writes
  const comment = { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: projectResource } as const
  return {
    'specs.openPoints.list': {
      ...read,
      async handle(ctx, { params, query }) {
        const reader = readerIn(ctx, params)
        const { tx } = orgScope(ctx)
        const away = query.owner === 'me' ? await standsInFor(tx, reader.userId, params.projectId, deputiesNow(deps, params.orgId)) : []
        const page = await listPointRows(tx, params.projectId, query, [reader.userId, ...away.map((p) => p.userId)])
        return { items: await pointsFor(tx, reader, params.projectId, page.rows), nextCursor: page.nextCursor, counts: page.counts }
      },
    },

    'specs.openPoints.get': {
      ...read,
      async handle(ctx, { params }) {
        const reader = readerIn(ctx, params)
        const { tx } = orgScope(ctx)
        const row = await readPoint(tx, params.projectId, params.number)
        if (!row) throw new ApiError('not_found')
        return pointDetail(tx, reader, row)
      },
    },

    'specs.openPoints.create': {
      ...write,
      authz: { ...comment, transaction: 'authz-only' },
      async handle(ctx, { params, body }) {
        return addPoint(env(), readerIn(ctx, params), actorOf(ctx), params.orgId, params.projectId, body)
      },
    },

    'specs.openPoints.update': {
      ...write,
      authz: comment,
      async handle(ctx, { params, body }) {
        return updatePoint(orgScope(ctx).tx, env(), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body)
      },
    },

    'specs.openPoints.decide': {
      ...write,
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params, body }) {
        return decidePoint(orgScope(ctx).tx, env(), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body)
      },
    },

    'specs.openPoints.log': {
      ...write,
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params, body }) {
        return logDecision(orgScope(ctx).tx, env(), specsContext(deps, ctx), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body.updatedAt)
      },
    },

    'specs.openPoints.comment': {
      ...write,
      authz: comment,
      async handle(ctx, { params, body }) {
        return commentPoint(orgScope(ctx).tx, env(), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body.body)
      },
    },

    'specs.openPoints.link': {
      ...write,
      authz: { ...comment, transaction: 'authz-only' },
      async handle(ctx, { params, body }) {
        return linkPoint(env(), readerIn(ctx, params), actorOf(ctx), params.orgId, params.projectId, params.number, body)
      },
    },

    'specs.openPoints.unlink': {
      ...write,
      authz: comment,
      async handle(ctx, { params }) {
        return unlinkPoint(orgScope(ctx).tx, env(), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, params.linkId)
      },
    },
  }
}
