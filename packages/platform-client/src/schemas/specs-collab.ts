/**
 * Live co-editing of spec documents (SPC-02).
 *
 * POST   /api/v1/orgs/:orgId/documents/:documentId/collab-ticket   specs.collab.ticket   specs.document.read (write access with specs.document.edit)
 * GET    /api/v1/orgs/:orgId/collab?ticket=&documentId=            specs.collab.socket   the ticket (a WebSocket; registerWebSocketRoute)
 *
 * A ticket is a random 32-byte value, single use, valid 60 s and bound to the person, their session and the
 * document; the server keeps only its SHA-256. `access` is `write` when the person may edit the document and it is
 * not locked, else `read`. The socket speaks the Yjs sync and awareness protocol of `y-protocols` (message types
 * below) and closes with one of `SPECS_COLLAB_CLOSE_CODES`. `packages/spec-editor`'s `createCollabProvider` is the
 * browser side.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const SPECS_COLLAB_ACCESS = ['write', 'read'] as const
export type SpecsCollabAccess = (typeof SPECS_COLLAB_ACCESS)[number]

/** Message types of the socket: the first varUint of every binary message (lib0 encoding). */
export const SPECS_COLLAB_MESSAGE = {
  /** y-protocols sync: step 1 (state vector), step 2 and update (a Yjs update). */
  sync: 0,
  /** y-protocols awareness update (presence and cursors); the server sets each state's `user`. */
  awareness: 1,
  /** Access of the connection: varString `write` or `read-only`, then varString reason (`role`, `locked`, `feature_disabled`, `rights_changed`). */
  access: 2,
  /** Asks for every awareness state of the room. */
  queryAwareness: 3,
} as const

/** Close codes of the socket (SPC-02 step 3). The browser provider turns each into a status. */
export const SPECS_COLLAB_CLOSE_CODES = {
  /** Ticket invalid, used or expired, or the session was revoked: get a new ticket (signed in again). */
  ticket: 4401,
  /** Access to the document was lost. */
  accessLost: 4403,
  /** The document is gone. */
  documentGone: 4404,
  /** No message from the client for SPECS_COLLAB_IDLE_CLOSE_SECONDS. */
  idle: 4408,
  /** The server dropped updates this client holds (the document was locked): reload. */
  reload: 4409,
  /** A message or the document is too large. */
  tooLarge: 4413,
  /** An update that does not fit the document's schema. */
  schema: 4422,
  /** Too many messages. */
  rateLimited: 4429,
  /** The server is shutting down or cannot reach the database: reconnect with a new ticket. */
  unavailable: 4503,
} as const
export type SpecsCollabCloseCode = (typeof SPECS_COLLAB_CLOSE_CODES)[keyof typeof SPECS_COLLAB_CLOSE_CODES]

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })

export const SpecsCollabTicket = z.strictObject({
  /** base64url of 32 random bytes; send it once as `?ticket=` on `url`. */
  ticket: z.string().min(43).max(64),
  /** The socket's URL (`ws:` or `wss:` of PLATFORM_PUBLIC_URL). */
  url: z.string().max(2048),
  expiresAt: Timestamp,
  access: z.enum(SPECS_COLLAB_ACCESS),
  /** Offline edits older than this many days wait for the person to send or discard them. */
  offlineMaxDays: z.number().int().min(1).max(365),
})

export const SPECS_COLLAB_ROUTES = {
  'specs.collab.ticket': defineRoute({
    id: 'specs.collab.ticket',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/collab-ticket',
    params: DocumentParams,
    response: SpecsCollabTicket,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: { refuse: 'the response is a single-use credential' },
  }),
  'specs.collab.socket': defineRoute({
    id: 'specs.collab.socket',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/collab',
    params: z.strictObject({ orgId: Id }),
    query: z.strictObject({ ticket: z.string().min(1).max(128), documentId: Id }),
    response: { kind: 'websocket' },
    auth: 'public',
    scope: 'org',
  }),
} as const
