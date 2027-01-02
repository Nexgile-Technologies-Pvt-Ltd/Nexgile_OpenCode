/**
 * `POST /api/v1/orgs/:orgId/documents/:documentId/collab-ticket` (SPC-02 step 2): a ticket for the collaboration
 * socket. The route needs `specs.document.read` (404 for a document the caller cannot see); the ticket is `write`
 * when the caller may also edit the document and it is not locked. 60 requests a minute per person. The document is
 * loaded in this process while the socket is on its way (`CollabService.expect`).
 *
 * `GET /api/v1/orgs/:orgId/spec-projects/:projectId/events` (step 11): the project event stream (`events.ts`), for
 * everyone who can read the project's documents (on a project of people, everyone who can view it); 30 new streams a
 * minute per person. KB-3: also of the organisation's knowledge project, whose notes every member reads, so a comment
 * or a version on a note reaches the others at once (its other project routes answer 404).
 */
import type { SPECS_COLLAB_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, projectEventsResource, sharedDocumentResource } from '../http.ts'
import { ProjectEventStreams } from './events.ts'
import { expectDocument } from './service.ts'
import { issueTicket } from './tickets.ts'

export const TICKETS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
export const EVENT_STREAMS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const EVENT_ID = /^[0-9]{1,18}$/

/** The socket's URL: PLATFORM_PUBLIC_URL with `ws:` for `http:` and `wss:` for `https:`. */
export function collabSocketUrl(publicUrl: string, orgId: string): string {
  return `${publicUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/api/v1/orgs/${orgId}/collab`
}

export function collabHandlers(deps: AppDeps): Handlers<typeof SPECS_COLLAB_ROUTES> {
  const streams = new ProjectEventStreams({ db: deps.db, logger: deps.logger })
  deps.lifecycle.onShutdown('specs.events', () => streams.close())
  return {
    'specs.collab.ticket': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, guests: true },
      rateLimit: TICKETS,
      audit: { none: 'a ticket is a 60-second credential; the socket logs specs.collab.upgrade and the edits are stored with their author' },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        if (ctx.principal.kind !== 'user') throw new Error('unreachable: a session route')
        const cfg = deps.config.specsCollab
        // OPS-16's specs.coediting kill switch: while it is off for the organisation every ticket is `read`
        const issued = await issueTicket(orgScope(ctx).tx, {
          userId: actor.userId,
          sessionId: ctx.principal.sessionId,
          documentId: params.documentId,
          nowMs: deps.now(),
          ttlSeconds: cfg.ticketTtlSeconds,
          coediting: deps.flags.isEnabled('specs.coediting', { orgId: params.orgId, userId: actor.userId }),
        })
        expectDocument(params.orgId, params.documentId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return {
          ticket: issued.ticket,
          url: collabSocketUrl(deps.config.publicUrl, params.orgId),
          expiresAt: issued.expiresAt.toISOString(),
          access: issued.access,
          offlineMaxDays: cfg.offlineMaxDays,
        }
      },
    },

    'specs.events.stream': {
      // an SSE route: the decision has its own transaction, the stream reads in its own (bind-routes)
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectEventsResource, transaction: 'authz-only' },
      rateLimit: EVENT_STREAMS,
      audit: null,
      async handle(ctx, { params, query }) {
        const header = ctx.headers.get('last-event-id')?.trim() ?? ''
        const after = EVENT_ID.test(header) ? header : (query.lastEventId ?? null)
        const userId = actorOf(ctx).userId
        const body = await deps.db.withOrg(params.orgId, (tx) => streams.open(tx, { projectId: params.projectId, userId, after, ...(query.role ? { role: query.role } : {}), ...(query.readMs !== undefined ? { readMs: query.readMs } : {}), ...(query.window ? { window: query.window } : {}), once: query.once !== undefined }), { userId, name: 'specs.events.open' })
        return { body }
      },
    },
  }
}
