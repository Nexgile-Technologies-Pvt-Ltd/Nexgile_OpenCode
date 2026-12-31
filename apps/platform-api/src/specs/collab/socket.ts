/**
 * The collaboration socket (SPC-02 step 3): `GET /api/v1/orgs/:orgId/collab?ticket=<ticket>&documentId=<id>`,
 * registered with PLT-01's `registerWebSocketRoute` as kind `specs-collab`.
 *
 * The upgrade runs its own checks (Hono's middleware does not run for an upgrade):
 * 1. the `Origin` is in SPECS_COLLAB_ALLOWED_ORIGINS;
 * 2. the session cookie, when there is one, is a valid PLT-03 session;
 * 3. the ticket exists in the organisation of the path, is unused and unexpired (it is used now), is for the
 *    `documentId` of the query, and was given to the cookie's session;
 * 4. the address of the request is one from which the organisation is reached, else 4403 (CTL-4);
 * 5. the document and the person are under their connection limits (else a plain 429 `limit_reached`).
 * A failed check 1 to 3 upgrades and closes at once with 4401, so a browser sees why (a refused upgrade only shows
 * as code 1006). The access line of PLT-01 does not run for an upgrade: this route logs `specs.collab.upgrade`
 * itself, with the route template only, never the URL (it holds the ticket).
 *
 * Messages: a text frame or one over SPECS_COLLAB_MAX_MESSAGE_BYTES closes with 4422 or 4413, a message past the
 * rate limit with 4429; everything else goes to the room (`room.ts`).
 */
import type { Db } from '@nexgile/db'
import { ROUTES, SPECS_COLLAB_CLOSE_CODES } from '@nexgile/platform-client'
import type { ServerWebSocket } from 'bun'
import type { SpecsCollabConfig } from '../../config.ts'
import { ANONYMOUS, type Principal } from '../../http/context.ts'
import { ApiError, toErrorResponse } from '../../http/errors.ts'
import type { Authenticator } from '../../http/middleware/authenticate.ts'
import type { AddressLists } from '../../modules/address-lists/address-lists.ts'
import { comesFrom, fromRequest } from '../../modules/address-lists/came-from.ts'
import type { Logger } from '../../observability/logger.ts'
import type { WebSocketData, WebSocketRoute } from '../../server.ts'
import { TokenBucket } from './limits.ts'
import type { CollabConnection, CollabUser } from './room.ts'
import type { CollabService } from './service.ts'
import { consumeTicket } from './tickets.ts'

const CLOSE = SPECS_COLLAB_CLOSE_CODES
export const COLLAB_SOCKET_KIND = 'specs-collab'
export const COLLAB_PATH = /^\/api\/v1\/orgs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/collab$/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ROUTE_TEMPLATE = '/api/v1/orgs/:orgId/collab'

/** Cursor colours, picked by person (stable across documents and reconnects). */
const COLOURS = ['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#64748b']

export function colourOf(userId: string): string {
  let h = 0
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0
  return COLOURS[h % COLOURS.length] as string
}

export type CollabSocketData = {
  orgId: string
  documentId: string
  userId: string
  sessionId: string
  access: 'write' | 'read'
  user: CollabUser
  refuse: { code: number; reason: string } | null
  conn: CollabConnection | null
  /** Who sent the ticket, with from where the socket came. */
  caller?: Principal
}

export interface CollabSocketDeps {
  config: SpecsCollabConfig
  db: Db
  authenticator: Authenticator
  logger: Logger
  service: CollabService
  now?: () => number
  /** CTL-4: the addresses from which an organisation is reached, and how many proxies stand in front (index.ts). */
  addresses?: { lists: Pick<AddressLists, 'onLook' | 'outside'>; trustProxyHops: number }
}

let connectionSeq = 0

export function collabSocketRoute(deps: CollabSocketDeps): WebSocketRoute<CollabSocketData> {
  const { addresses, config, db, service } = deps
  const now = deps.now ?? Date.now
  const log = deps.logger.child({ route: ROUTE_TEMPLATE })

  // for as long as the service runs, as the route itself
  const open = new Set<CollabSocketData>()
  addresses?.lists.onLook(() => {
    for (const { caller, conn, orgId } of open) if (conn && caller && addresses.lists.outside(caller, orgId)) service.closeLoose(conn, CLOSE.accessLost, 'address_refused')
  })

  const refused = (orgId: string, code: number, reason: string, extra: Record<string, unknown> = {}): { data: CollabSocketData } => {
    log.info('Collaboration socket refused', { event: 'specs.collab.upgrade', outcome: 'refused', close_code: code, reason, org_id: orgId, ...extra })
    return {
      data: { orgId, documentId: '', userId: '', sessionId: '', access: 'read', user: { id: '', name: '', color: '' }, refuse: { code, reason }, conn: null },
    }
  }

  return {
    kind: COLLAB_SOCKET_KIND,
    match: (url) => COLLAB_PATH.test(url.pathname),
    async upgrade(req, _server, meta) {
      const url = new URL(req.url)
      const orgId = (COLLAB_PATH.exec(url.pathname)?.[1] ?? '').toLowerCase()
      const origin = req.headers.get('origin')
      if (!origin || !config.allowedOrigins.includes(origin)) return refused(orgId, CLOSE.ticket, 'origin')
      const ticket = url.searchParams.get('ticket') ?? ''
      const documentId = url.searchParams.get('documentId')
      if (documentId === null || !UUID.test(documentId)) return refused(orgId, CLOSE.ticket, 'document')

      let principal: Principal = ANONYMOUS
      if (req.headers.has('cookie')) {
        try {
          principal = await deps.authenticator.authenticate({ request: req, route: ROUTES['specs.collab.ticket'], requestId: meta.requestId, clientIp: meta.clientIp, log })
        } catch {
          return refused(orgId, CLOSE.ticket, 'session')
        }
      }

      const used = await db.withOrg(orgId, (tx) => consumeTicket(tx, ticket, now()), { name: 'specs.collab.ticket.use', privateAreas: 'platform' })
      if (!used.ok) return refused(orgId, CLOSE.ticket, `ticket_${used.reason}`)
      const t = used.ticket
      const ids = { user_id: t.userId, document_id: t.documentId }
      if (documentId.toLowerCase() !== t.documentId) return refused(orgId, CLOSE.ticket, 'ticket_other_document', ids)
      if (principal.kind === 'user' && principal.sessionId !== t.sessionId) return refused(orgId, CLOSE.ticket, 'ticket_other_session', ids)

      // CTL-4: the ticket was given to an address of the organisation; the socket comes from one too. Another host has no cookie of the session
      const caller = comesFrom<Principal>({ kind: 'user', userId: t.userId, sessionId: t.sessionId, identityProviderId: null }, addresses && fromRequest(req, meta.clientIp, addresses.trustProxyHops))
      if (addresses?.lists.outside(caller, orgId)) return refused(orgId, CLOSE.accessLost, 'address_refused', ids)

      const counts = service.counts
      const over =
        counts.ofDocument(t.documentId) >= config.maxConnectionsPerDocument ? 'connections_per_document' : counts.ofPerson(t.userId) >= config.maxConnectionsPerPerson ? 'connections_per_person' : null
      if (over) {
        log.info('Collaboration socket refused', { event: 'specs.collab.upgrade', outcome: 'refused', status: 429, reason: over, org_id: orgId, ...ids })
        const res = toErrorResponse(new ApiError('limit_reached', 'Too many connections to this document.', { details: { limit: over } }), meta.requestId)
        return new Response(res.body, { status: 429, headers: res.headers })
      }

      const [person] = await db.withOrg(orgId, (tx) => tx.named('specs.collab.person')<{ name: string | null; guest: boolean }>`
        select display_name as name, not exists (select 1 from memberships m where m.org_id = ${orgId} and m.user_id = u.id) as guest from users u where u.id = ${t.userId}`, {
        name: 'specs.collab.person',
      })
      log.info('Collaboration socket opened', { event: 'specs.collab.upgrade', outcome: 'accepted', status: 101, access: t.access, org_id: orgId, ...ids })
      return {
        data: {
          orgId,
          documentId: t.documentId,
          userId: t.userId,
          sessionId: t.sessionId,
          access: t.access,
          user: { id: t.userId, name: (person?.name ?? '').slice(0, 100) || 'Someone', color: colourOf(t.userId), ...(person?.guest ? { guest: true as const } : {}) },
          refuse: null,
          conn: null,
          caller,
        },
      }
    },
    handlers: {
      open(ws: ServerWebSocket<WebSocketData<CollabSocketData>>) {
        const d = ws.data
        if (d.refuse) {
          ws.close(d.refuse.code, d.refuse.reason)
          return
        }
        const reserved = service.counts.reserve(d.documentId, d.userId)
        if (!reserved.ok) {
          ws.close(CLOSE.rateLimited, reserved.limit)
          return
        }
        const conn: CollabConnection = {
          id: ++connectionSeq,
          userId: d.userId,
          sessionId: d.sessionId,
          access: d.access,
          readReason: 'role',
          user: d.user,
          bucket: new TokenBucket(config.messagesPerSecond, config.messagesBurst, now()),
          lastMessageAt: now(),
          awarenessIds: new Set(),
          closed: false,
          send(frame) {
            if (this.closed) return
            // 0: Bun dropped the frame (the connection is gone or over its backpressure limit): this client is
            // out of sync now, so it reconnects and syncs again.
            if (ws.send(frame) === 0) service.closeLoose(this, CLOSE.unavailable, 'backpressure')
          },
          close(code, reason) {
            ws.close(code, reason)
          },
        }
        d.conn = conn
        open.add(d)
        service.open(d.orgId, d.documentId, conn)
      },
      message(ws, message) {
        const conn = ws.data.conn
        if (!conn || conn.closed) return
        if (typeof message === 'string') return service.closeLoose(conn, CLOSE.schema, 'text frame')
        if (message.byteLength > config.maxMessageBytes) return service.closeLoose(conn, CLOSE.tooLarge, 'message too large')
        const t = now()
        if (!conn.bucket.take(t)) return service.closeLoose(conn, CLOSE.rateLimited, 'too many messages')
        conn.lastMessageAt = t
        service.receive(conn, new Uint8Array(message.buffer, message.byteOffset, message.byteLength))
      },
      close(ws, code) {
        const conn = ws.data.conn
        if (!conn) return
        open.delete(ws.data)
        service.detach(conn)
        log.info('Collaboration socket closed', { event: 'specs.collab.closed', code, org_id: ws.data.orgId, user_id: conn.userId, document_id: ws.data.documentId })
      },
    },
  }
}
