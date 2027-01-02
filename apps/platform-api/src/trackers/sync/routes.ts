/**
 * JSY-2.1 (#1090): the routes by which work items and tickets are kept in step (`SPECS_TRACKER_SYNC_ROUTES`). Who sees the
 * Specs project sees the settings; changing them and the webhook needs `knowledge.connect` (Owners and Admins of the
 * organisation) on a project that is there: an archived one answers 404. The trackers' own calls prove themselves (webhook.ts).
 */
import { TRACKER_SYNC_LIMITS, type SPECS_TRACKER_SYNC_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope, type ResourceRef } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { isReadOnly, refuseReadOnly, specsCheckOf } from '../../specs/authz.ts'
import { actorOf, READS, traceProject } from '../../specs/http.ts'
import { ticketAgentsOn } from '../../automations/ticket-starts/switch.ts'
import { commentsOnOf } from '../comments.ts'
import { TRACKERS_FLAG } from '../read.ts'
import { TRACKER_SENDING_FLAG } from '../send/send.ts'
import { TRACKER_SYNC_FLAG } from './apply.ts'
import { makeWebhook, removeWebhook, type HookDeps } from './hooks.ts'
import { requireTracker, syncView, updateSync } from './settings.ts'
import { receiveWebhook, WEBHOOK_SENDERS, type WebhookSender } from './webhook.ts'

const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each asks the tracker. */
const WEBHOOKS_MADE: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const OWN_ROWS = 'trackers/sync/settings.ts writes its own audit rows (specs.tracker.*) in the transaction of each change'

const trackerResource = (i: { params: { orgId: string; trackerId: string } }): ResourceRef => ({ type: 'spec_tracker', id: i.params.trackerId, orgId: i.params.orgId })

/** Whether anything is applied for the organisation: neither kill switch is off. */
export const syncEnabled = (deps: Pick<AppDeps, 'flags'>, orgId: string): boolean => deps.flags.isEnabled(TRACKERS_FLAG, { orgId }) && deps.flags.isEnabled(TRACKER_SYNC_FLAG, { orgId })

/** Whether anything is sent for the organisation (JSY-2.2): none of the three kill switches is off. */
export const sendingEnabled = (deps: Pick<AppDeps, 'flags'>, orgId: string): boolean => syncEnabled(deps, orgId) && deps.flags.isEnabled(TRACKER_SENDING_FLAG, { orgId })

export function trackerSyncHandlers(deps: AppDeps): Handlers<typeof SPECS_TRACKER_SYNC_ROUTES> {
  const { publicUrl } = deps.config
  const hooks: HookDeps = { db: deps.db, auditSink: deps.auditSink, connections: deps.knowledgeConnections, publicUrl, now: deps.now }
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
  const view = (tx: OrgTx, orgId: string, trackerId: string, canManage: boolean) => syncView(tx, trackerId, { canManage, enabled: syncEnabled(deps, orgId), sendingEnabled: sendingEnabled(deps, orgId), publicUrl })
  const authz = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const

  /** Messages of the webhooks of one kind of tracker. */
  const received = (from: WebhookSender) => ({
    // anyone may call it: webhook.ts checks the message's proof before it reads the body
    authz: async () => 'allow' as const,
    rateLimit: { key: 'global' as const, limit: 300, windowSeconds: 1, eachAddress: 30 },
    audit: { none: 'a message only names a ticket; what the ticket changes is written by trackers/sync/apply.ts, and a refusal is audited specs.tracker.webhook_refused by webhook.ts' },
    async handle(ctx: RequestContext, { params, bodyStream }: { params: { hookId: string }; bodyStream?: ReadableStream<Uint8Array> | undefined }) {
      const { hookId } = params
      const result = await receiveWebhook(
        { db: deps.db, decryptForOrg: deps.knowledgeConnections.decryptForOrg, auditSink: deps.auditSink, now: deps.now, enabled: (orgId) => syncEnabled(deps, orgId), agents: (orgId) => ticketAgentsOn(deps, orgId), webhooks: deps.metrics.trackerWebhooks },
        {
          from,
          hookId,
          body: new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer()),
          proof: ctx.headers.get(WEBHOOK_SENDERS[from].header),
          log: ctx.log,
          overLimit: async (id) => !(await deps.rateLimitStore.hit(`webhooks.jira:${id}`, TRACKER_SYNC_LIMITS.webhooksPerSecond, 1)).allowed,
          mayNote: async (id) => (await deps.rateLimitStore.hit(`specs.tracker.webhook_refused:${id}:${Math.floor(deps.now() / 60_000)}`, 1, 60)).allowed,
        },
      )
      if (result === 'refused') throw new ApiError('unauthenticated', 'The webhook signature is missing or wrong.')
      if (result === 'not_json') throw new ApiError('bad_request', 'The body is not JSON.')
      return {}
    },
  })

  return {
    'specs.trackerSync.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: trackerResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        const { projectId } = await requireTracker(tx, params.trackerId)
        return { sync: await view(tx, params.orgId, params.trackerId, memberAllows(standing, 'knowledge.connect') && !(await isReadOnly(tx, projectId))) }
      },
    },

    'specs.trackerSync.update': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        // turning it off gives the fields back, also while nothing is applied, and in a project that can only be read
        const turnsOff = body.on === false && Object.keys(body).length === 1
        await (turnsOff ? sees : mayChange)(ctx)(tx, await requireTracker(tx, params.trackerId))
        if (!syncEnabled(deps, params.orgId) && !turnsOff) throw new ApiError('feature_disabled', undefined, { details: { flag: TRACKER_SYNC_FLAG } })
        await updateSync(tx, { ...deps, comments: commentsOnOf(deps) }, callerOf(ctx, params.orgId), params.trackerId, body)
        return { sync: await view(tx, params.orgId, params.trackerId, true) }
      },
    },

    'specs.trackerSync.makeWebhook': {
      authz: { ...authz, transaction: 'authz-only' },
      rateLimit: WEBHOOKS_MADE,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const secret = await makeWebhook(hooks, callerOf(ctx, params.orgId), params.trackerId, body, mayChange(ctx))
        return { sync: await deps.db.withOrg(params.orgId, (tx) => view(tx, params.orgId, params.trackerId, true), { name: 'trackers.sync' }), secret }
      },
    },

    'specs.trackerSync.removeWebhook': {
      authz: { ...authz, transaction: 'authz-only' },
      rateLimit: WEBHOOKS_MADE,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await removeWebhook(hooks, callerOf(ctx, params.orgId), params.trackerId, sees(ctx))
        return { sync: await deps.db.withOrg(params.orgId, (tx) => view(tx, params.orgId, params.trackerId, true), { name: 'trackers.sync' }) }
      },
    },

    'webhooks.jira': received('jira'),
    'webhooks.azure_boards': received('azure_devops'),
    'webhooks.github_issues': received('github_issues'),
    'webhooks.gitlab_issues': received('gitlab_issues'),
    'webhooks.linear': received('linear'),
  }
}
