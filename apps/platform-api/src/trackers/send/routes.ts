/**
 * JSY-2.2 (#1091): the routes by which changes of work items get to their tickets (`SPECS_TRACKER_SENDING_ROUTES`). Who sees
 * the Specs project sees what would be sent; starting and stopping it need `knowledge.connect` (Owners and Admins of the
 * organisation). Making a ticket of a work item, and trying one again, need the right to change the item.
 *
 * Stopping, and deleting the token, work also while a kill switch is off: they only take something away.
 */
import type { SPECS_TRACKER_SENDING_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope, type ResourceRef } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { refuseReadOnly, specsCheckOf } from '../../specs/authz.ts'
import { actorOf, READS, traceProject } from '../../specs/http.ts'
import { itemJson, itemResource, readItem, requireItem } from '../../specs/work-items/records.ts'
import { workItemsContext } from '../../specs/work-items/routes.ts'
import { commentsOnOf } from '../comments.ts'
import type { TrackerRow } from '../store.ts'
import { applySoon } from '../sync/queue.ts'
import { sendingEnabled, syncEnabled } from '../sync/routes.ts'
import { requireTracker, syncView, updateSync } from '../sync/settings.ts'
import { syncOf } from '../sync/store.ts'
import { changesToSend } from './compare.ts'
import { makeTicket, ticketTargets } from './make.ts'
import { sendSoon } from './queue.ts'
import { TRACKER_SENDING_FLAG } from './send.ts'
import { sendRefusedAgain, startSending, stopSending } from './settings.ts'
import { sendAgain } from './store.ts'

const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each asks Jira. */
const ASKS_JIRA: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const OWN_ROWS = 'trackers/send writes its own audit rows (specs.tracker.*) in the transaction of each change'

const trackerResource = (i: { params: { orgId: string; trackerId: string } }): ResourceRef => ({ type: 'spec_tracker', id: i.params.trackerId, orgId: i.params.orgId })

export function trackerSendingHandlers(deps: AppDeps): Handlers<typeof SPECS_TRACKER_SENDING_ROUTES> {
  const calls = { db: deps.db, auditSink: deps.auditSink, connections: deps.knowledgeConnections, now: deps.now }
  const check = specsCheckOf(deps)
  const callerOf = (ctx: RequestContext, orgId: string): ConnectionCaller => {
    const { userId, meta } = actorOf(ctx)
    return { orgId, userId, meta }
  }
  /** 404 for a project that is archived, or that the person does not see. */
  const sees = (ctx: RequestContext) => async (tx: OrgTx, tracker: { projectId: string }) => {
    traceProject(ctx, tracker.projectId)
    await check(tx, actorOf(ctx), 'project.view', { projectId: tracker.projectId })
  }
  /** And 403 for one that can only be read (RPL-9). */
  const mayChange = (ctx: RequestContext) => async (tx: OrgTx, tracker: { projectId: string }) => {
    await sees(ctx)(tx, tracker)
    await refuseReadOnly(tx, tracker.projectId)
  }
  const seen = async (ctx: RequestContext, tx: OrgTx, trackerId: string): Promise<TrackerRow> => {
    const tracker = await requireTracker(tx, trackerId, { lock: true })
    await sees(ctx)(tx, tracker)
    return tracker
  }
  const view = (tx: OrgTx, orgId: string, trackerId: string) => syncView(tx, trackerId, { canManage: true, enabled: syncEnabled(deps, orgId), sendingEnabled: sendingEnabled(deps, orgId), publicUrl: deps.config.publicUrl })
  const requireOn = (orgId: string) => {
    if (!sendingEnabled(deps, orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: TRACKER_SENDING_FLAG } })
  }
  const manage = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  const write = { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: itemResource } as const

  return {
    'specs.trackerSending.start': {
      authz: { ...manage, transaction: 'authz-only' },
      rateLimit: ASKS_JIRA,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params: { orgId, trackerId }, body }) {
        requireOn(orgId)
        const caller = callerOf(ctx, orgId)
        await startSending(calls, caller, trackerId, body, mayChange(ctx), (tx, sync) => updateSync(tx, { ...deps, comments: commentsOnOf(deps) }, caller, trackerId, sync))
        return { sync: await deps.db.withOrg(orgId, (tx) => view(tx, orgId, trackerId), { name: 'trackers.sync' }) }
      },
    },

    'specs.trackerSending.stop': {
      authz: manage,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params: { orgId, trackerId }, query }) {
        const { tx } = orgScope(ctx)
        await stopSending(tx, deps, callerOf(ctx, orgId), await seen(ctx, tx, trackerId), query.writer === 'delete')
        return { sync: await view(tx, orgId, trackerId) }
      },
    },

    'specs.trackerSending.changes': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: trackerResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const tracker = await requireTracker(tx, params.trackerId)
        return changesToSend(tx, tracker, await syncOf(tx, tracker.id), new Date(deps.now()), query.sends ?? null)
      },
    },

    'specs.trackerSending.retry': {
      authz: manage,
      rateLimit: ASKS_JIRA,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params: { orgId, trackerId } }) {
        const { tx } = orgScope(ctx)
        const tracker = await seen(ctx, tx, trackerId)
        await refuseReadOnly(tx, tracker.projectId)
        requireOn(orgId)
        await sendRefusedAgain(tx, deps, callerOf(ctx, orgId), tracker)
        return { sync: await view(tx, orgId, trackerId) }
      },
    },

    'specs.workItems.ticketTargets': {
      authz: write,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { id, projectId } = await requireItem(tx, params.key)
        traceProject(ctx, projectId)
        const item = await readItem(tx, id)
        if (!item) throw new ApiError('not_found')
        return sendingEnabled(deps, params.orgId) ? ticketTargets(tx, item) : { targets: [] }
      },
    },

    'specs.workItems.makeTicket': {
      authz: { ...write, transaction: 'authz-only' },
      rateLimit: ASKS_JIRA,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params: { orgId, key }, body }) {
        requireOn(orgId)
        const item = await deps.db.withOrg(orgId, (tx) => requireItem(tx, key), { name: 'trackers.make_item_of' })
        traceProject(ctx, item.projectId)
        await makeTicket(calls, workItemsContext(deps, ctx), actorOf(ctx), orgId, item.id, body)
        const made = await deps.db.withOrg(orgId, (tx) => readItem(tx, item.id), { name: 'trackers.make_read' })
        if (!made) throw new ApiError('not_found')
        return itemJson(made)
      },
    },

    'specs.workItems.retryTicket': {
      authz: write,
      rateLimit: ASKS_JIRA,
      audit: { none: 'nothing of the item changes: what its ticket then gets, or did not get, is in the history of both' },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        requireOn(params.orgId)
        const { id, projectId } = await requireItem(tx, params.key)
        traceProject(ctx, projectId)
        const trackerId = await sendAgain(tx, id)
        if (trackerId === null) throw new ApiError('conflict', 'This work item has no ticket.', { details: { reason: 'no_ticket' } })
        await applySoon(tx, trackerId)
        await sendSoon(tx, trackerId)
        return itemJson((await readItem(tx, id))!)
      },
    },
  }
}
