/**
 * The routes of SPC-11's views: the query of a project's items (SPC-10's list, now with `WorkItemQuery`), the
 * counts of its groups, bulk edit, move, "My work", saved views and phases, and which item is the next one (CWK-8, next.ts).
 *
 * Who may do what: viewers query, count and save personal views (`specs.project.view`); editors change items, move
 * them, manage phases and share views (`specs.workItem.write`); a shared view is changed by its owner and by the
 * project's admins (`specs.project.manage`). "My work" and its views need membership of the organisation only: the
 * query itself keeps to the projects the person can view. Another person's personal view, and a view, phase or item of
 * another organisation, answer 404. Each change writes its activity and audit rows itself, so writes declare `audit: { none }`.
 */
import { dateInTimeZone, WorkItemViewQuery, type SPECS_VIEW_ROUTES, type SPECS_WORK_ITEM_ROUTES, type WorkItemQuery } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { bulkUpdateWorkItems, moveWorkItem, type ViewChangeHooks } from './bulk.ts'
import { exportFileName, exportWorkItems } from './export-csv.ts'
import { readNext } from './next.ts'
import { filterKeys, queryGroups, queryItems, type QueryScope } from './query.ts'
import { itemJson, itemResource, requireItem } from './records.ts'
import { workItemsContext } from './routes.ts'
import { createPhase, createView, deletePhase, deleteView, findVisibleView, listPhases, listViews, phaseJson, updatePhase, updateView, viewJson, viewQueryOutdated, type SavedViewRow } from './views.ts'

type W = typeof SPECS_WORK_ITEM_ROUTES
type V = typeof SPECS_VIEW_ROUTES

/** A query slower than this is logged (`specs.work_items.slow_query`: the filter keys and the time, never the values). */
export const SLOW_QUERY_MS = 1000

const phaseResource = (i: { params: { orgId: string; phaseId: string } }) => ({ type: 'spec_phase', id: i.params.phaseId, orgId: i.params.orgId })

/** WI-6: CSV exports a person may ask for (each reads up to 10,000 items). */
export const EXPORTS: readonly RateLimitRule[] = [{ key: 'user', limit: 10, windowSeconds: 60 }]

/** Whose items, and today: in UTC for the due filters, and in the viewer's time zone (`tz`) for the phase filters (WI-5). */
function scopeOf(deps: AppDeps, ctx: RequestContext, projectId: string | null, tz?: string): QueryScope {
  const role = ctx.org?.role ?? orgScope(ctx).role
  const now = deps.now()
  const today = new Date(now).toISOString().slice(0, 10)
  return { projectId, viewer: { userId: actorOf(ctx).userId, orgRole: role }, today, localToday: tz ? dateInTimeZone(now, tz) : today }
}

async function timed<T>(ctx: RequestContext, projectId: string | null, q: object, run: () => Promise<T>): Promise<T> {
  const started = performance.now()
  const out = await run()
  const ms = performance.now() - started
  if (ms > SLOW_QUERY_MS) {
    ctx.log.warn('Work item query was slow', { event: 'specs.work_items.slow_query', project_id: projectId, filters: filterKeys(q as never), duration_ms: Math.round(ms), route: ctx.route.id })
  }
  return out
}

function hooksOf(deps: AppDeps): ViewChangeHooks {
  return {
    onBulkApplied: (changed) => {
      deps.metrics.specsWorkItemsBulkEdits.inc({})
      deps.metrics.specsWorkItemsBulkItems.inc({}, changed)
    },
    onMoveConflict: () => deps.metrics.specsWorkItemsMoveConflicts.inc(),
  }
}

/** The handlers of SPC-11's work item routes, for `workItemHandlers` (routes.ts). */
export function workItemViewHandlers(deps: AppDeps): Pick<Handlers<W>, 'specs.workItems.list' | 'specs.workItems.groups' | 'specs.workItems.export' | 'specs.workItems.bulk' | 'specs.workItems.move' | 'specs.workItems.myWork'> {
  return {
    'specs.workItems.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return timed(ctx, params.projectId, query, () => queryItems(orgScope(ctx).tx, scopeOf(deps, ctx, params.projectId, query.tz), query))
      },
    },

    'specs.workItems.groups': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { groupBy, tz, ...filters } = query
        return timed(ctx, params.projectId, filters, () => queryGroups(orgScope(ctx).tx, scopeOf(deps, ctx, params.projectId, tz), filters, groupBy))
      },
    },

    'specs.workItems.export': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: 'specs.work_items.exported is recorded by the handler, in the transaction that reads the rows' },
      async handle(ctx, { params, query }) {
        const actor = actorOf(ctx)
        const scope = scopeOf(deps, ctx, params.projectId, query.tz)
        const c = workItemsContext(deps, ctx)
        const out = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const key = await projectKeyOf(tx, params.projectId)
            if (!key) throw new ApiError('not_found')
            const { tz: _tz, columns: _columns, ...filters } = query
            const made = await timed(ctx, params.projectId, filters, () => exportWorkItems(tx, scope, query, { onLimit: () => c.onLimit?.('rows_per_export') }))
            await c.audit.record(
              {
                action: 'specs.work_items.exported',
                orgId: params.orgId,
                actor: { type: 'user', id: actor.userId },
                target: { type: 'spec_project', id: params.projectId },
                outcome: 'success',
                details: { rows: made.rows, columns: made.columns, filters: filterKeys(filters as never) },
                requestId: ctx.requestId,
                ip: ctx.clientIp,
                userAgent: actor.meta?.userAgent ?? null,
              },
              tx,
            )
            return { ...made, key }
          },
          { userId: actor.userId, name: 'specs.workItems.export' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: out.csv, contentType: 'text/csv; charset=utf-8', fileName: exportFileName(out.key, scope.localToday ?? scope.today) }
      },
    },

    'specs.workItems.bulk': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const out = await bulkUpdateWorkItems(tx, workItemsContext(deps, ctx), actorOf(ctx), params.projectId, body, hooksOf(deps))
        return { changed: out.changed, items: out.rows.map(itemJson) }
      },
    },

    'specs.workItems.move': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await requireItem(tx, params.key)
        traceProject(ctx, loc.projectId)
        return itemJson(await moveWorkItem(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, body, hooksOf(deps)))
      },
    },

    'specs.workItems.myWork': {
      // Every member may ask; the query keeps to the projects their role lets them view (as SPC-01's project list).
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const q: WorkItemQuery = { ...query, assignee: query.assignee ?? ['me'] }
        return timed(ctx, null, q, () => queryItems(orgScope(ctx).tx, scopeOf(deps, ctx, null, query.tz), q))
      },
    },
  }
}

/** The view, if the person may see it now: one of a project they can view (else 404), or their own of "My work". */
async function visibleView(ctx: RequestContext, tx: OrgTx, viewId: string, opts: { forUpdate?: boolean } = {}): Promise<{ view: SavedViewRow; allowed: string[] }> {
  const userId = actorOf(ctx).userId
  const view = await findVisibleView(tx, viewId, userId, opts)
  if (!view) throw new ApiError('not_found')
  if (view.projectId === null) return { view, allowed: [] }
  traceProject(ctx, view.projectId)
  const project = await findLiveProject(tx, view.projectId)
  if (!project) throw new ApiError('not_found')
  const { role, allowed } = await allowedSpecsActions(tx, { userId }, project)
  if (!role || !allowed.includes('project.view')) throw new ApiError('not_found')
  return { view, allowed }
}

function countOutdated(deps: AppDeps, views: readonly SavedViewRow[]): void {
  for (const v of views) if (viewQueryOutdated(v.query)) deps.metrics.specsViewsOutdated.inc()
}

/** The handlers of the saved view and phase routes (SPECS_VIEW_ROUTES). */
export function savedViewHandlers(deps: AppDeps): Handlers<V> {
  return {
    'specs.workItems.next': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { viewer, today, localToday } = scopeOf(deps, ctx, params.projectId, query.tz)
        return timed(ctx, params.projectId, {}, () => readNext(orgScope(ctx).tx, { projectId: params.projectId, me: viewer.userId, today: localToday ?? today }))
      },
    },

    'specs.views.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const userId = actorOf(ctx).userId
        const project = await findLiveProject(tx, params.projectId)
        const isAdmin = project ? (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('project.manage') : false
        const views = await listViews(tx, params.projectId, userId)
        countOutdated(deps, views)
        return { items: views.map((v) => viewJson(v, { userId, isAdmin })) }
      },
    },

    'specs.views.create': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const project = await findLiveProject(tx, params.projectId)
        if (!project) throw new ApiError('not_found')
        const { allowed } = await allowedSpecsActions(tx, actor, project)
        // a shared view is seen by the whole project: sharing needs the right to edit its items
        if (body.shared && !allowed.includes('workItem.write')) throw new ApiError('forbidden', 'Your role lets you save views for yourself, not share them.')
        const view = await createView(tx, workItemsContext(deps, ctx), actor, params.projectId, { ...body, query: WorkItemViewQuery.parse(body.query) })
        return viewJson(view, { userId: actor.userId, isAdmin: allowed.includes('project.manage') })
      },
    },

    'specs.views.myWorkList': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const userId = actorOf(ctx).userId
        const views = await listViews(orgScope(ctx).tx, null, userId)
        countOutdated(deps, views)
        return { items: views.map((v) => viewJson(v, { userId, isAdmin: false })) }
      },
    },

    'specs.views.myWorkCreate': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const actor = actorOf(ctx)
        const view = await createView(orgScope(ctx).tx, workItemsContext(deps, ctx), actor, null, { ...body, query: WorkItemViewQuery.parse(body.query) })
        return viewJson(view, { userId: actor.userId, isAdmin: false })
      },
    },

    'specs.views.update': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const { view, allowed } = await visibleView(ctx, tx, params.viewId, { forUpdate: true })
        const isAdmin = allowed.includes('project.manage')
        if (view.ownerId !== actor.userId && !(view.shared && isAdmin)) throw new ApiError('forbidden', 'Only its owner, or an admin for a shared view, can change this view.')
        if (body.shared === true && !view.shared && !allowed.includes('workItem.write')) throw new ApiError('forbidden', 'Your role lets you save views for yourself, not share them.')
        const after = await updateView(tx, workItemsContext(deps, ctx), actor, view, { ...body, ...(body.query !== undefined ? { query: WorkItemViewQuery.parse(body.query) } : {}) } as never)
        return viewJson(after, { userId: actor.userId, isAdmin })
      },
    },

    'specs.views.delete': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const { view, allowed } = await visibleView(ctx, tx, params.viewId, { forUpdate: true })
        if (view.ownerId !== actor.userId && !(view.shared && allowed.includes('project.manage'))) throw new ApiError('forbidden', 'Only its owner, or an admin for a shared view, can delete this view.')
        await deleteView(tx, workItemsContext(deps, ctx), actor, view)
        return undefined
      },
    },

    'specs.phases.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: (await listPhases(orgScope(ctx).tx, params.projectId)).map(phaseJson) }
      },
    },

    'specs.phases.create': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return phaseJson(await createPhase(orgScope(ctx).tx, workItemsContext(deps, ctx), actorOf(ctx), params.projectId, body))
      },
    },

    'specs.phases.update': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: phaseResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return phaseJson(await updatePhase(orgScope(ctx).tx, workItemsContext(deps, ctx), actorOf(ctx), params.phaseId, body))
      },
    },

    'specs.phases.delete': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: phaseResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deletePhase(orgScope(ctx).tx, workItemsContext(deps, ctx), actorOf(ctx), params.phaseId)
        return undefined
      },
    },
  }
}

/** The key of a live project of the transaction's organisation (null when it is archived or gone). */
async function projectKeyOf(tx: OrgTx, projectId: string): Promise<string | null> {
  const rows = await tx.named('specs.work_items.export_project')<{ key: string }>`
    select key from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null`
  return rows[0]?.key ?? null
}
