/**
 * DOR-7 (#2312): the routes by which people say which tickets give an agent work (`TICKET_START_ROUTES`). Every member reads the lines of the
 * projects that they see; Owners and Admins of the organisation change them (`knowledge.connect`). A project of another organisation, one
 * that is archived or can only be read and one that the person does not see is 404.
 */
import type { TICKET_START_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { deniedError, orgScope, type OrgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { actorOf, READS } from '../../specs/http.ts'
import { listTicketStarts, ticketStartsDetails, updateTicketStarts, updateTicketWriting, type Viewer } from './settings.ts'

const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const OWN_ROWS = 'automations/ticket-starts/settings.ts writes its own audit row in the transaction of each change'

export function ticketStartHandlers(deps: AppDeps): Handlers<typeof TICKET_START_ROUTES> {
  const settings = { auditSink: deps.auditSink, connections: deps.knowledgeConnections, now: deps.now }
  const viewerOf = (ctx: RequestContext, scope: OrgScope = orgScope(ctx)): Viewer => ({ userId: actorOf(ctx).userId, who: scope.standing, mayChange: memberAllows(scope.standing, 'knowledge.connect') })
  const callerOf = (ctx: RequestContext, orgId: string): ConnectionCaller => {
    const { userId, meta } = actorOf(ctx)
    return { orgId, userId, meta }
  }
  const change = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  return {
    'ticketStarts.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { query }) => listTicketStarts(orgScope(ctx).tx, viewerOf(ctx), query),
    },
    'ticketStarts.updateWriting': {
      authz: change,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        return { writes: await updateTicketWriting(orgScope(ctx).tx, settings, callerOf(ctx, params.orgId), body) }
      },
    },
    'ticketStarts.read': {
      authz: change,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => ticketStartsDetails(orgScope(ctx).tx, viewerOf(ctx), params.trackerId),
    },
    'ticketStarts.update': {
      authz: { ...change, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        // the tracker is asked between two transactions: the right is looked at in both
        const run = async <T>(work: (tx: OrgTx, viewer: Viewer) => Promise<T>): Promise<T> => {
          const done = await deps.authorizer.inOrg(ctx.principal, 'knowledge.connect', { orgId: params.orgId }, (scope) => work(scope.tx, viewerOf(ctx, scope)), { name: 'ticket_agents.settings' })
          if (!done.allowed) throw deniedError(done.decision)
          return done.value
        }
        return { item: await updateTicketStarts(settings, callerOf(ctx, params.orgId), params.trackerId, body, run) }
      },
    },
  }
}
