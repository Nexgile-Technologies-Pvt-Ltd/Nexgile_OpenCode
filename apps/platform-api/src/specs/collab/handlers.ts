/**
 * `POST /api/v1/orgs/:orgId/documents/:documentId/collab-ticket` (SPC-02 step 2): a ticket for the collaboration
 * socket. The route needs `specs.document.read` (404 for a document the caller cannot see); the ticket is `write`
 * when the caller may also edit the document and it is not locked. 60 requests a minute per person.
 */
import type { SPECS_COLLAB_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, documentResource } from '../http.ts'
import { issueTicket } from './tickets.ts'

export const TICKETS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

/** The socket's URL: PLATFORM_PUBLIC_URL with `ws:` for `http:` and `wss:` for `https:`. */
export function collabSocketUrl(publicUrl: string, orgId: string): string {
  return `${publicUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/api/v1/orgs/${orgId}/collab`
}

export function collabHandlers(deps: AppDeps): Handlers<typeof SPECS_COLLAB_ROUTES> {
  return {
    'specs.collab.ticket': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: TICKETS,
      audit: { none: 'a ticket is a 60-second credential; the socket logs specs.collab.upgrade and the edits are stored with their author' },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        if (ctx.principal.kind !== 'user') throw new Error('unreachable: a session route')
        const cfg = deps.config.specsCollab
        // OPS-16's specs.coediting kill switch will set `coediting` here (every ticket read) once OPS-16 lands.
        const issued = await issueTicket(orgScope(ctx).tx, {
          userId: actor.userId,
          sessionId: ctx.principal.sessionId,
          documentId: params.documentId,
          nowMs: deps.now(),
          ttlSeconds: cfg.ticketTtlSeconds,
          coediting: true,
        })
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
  }
}
