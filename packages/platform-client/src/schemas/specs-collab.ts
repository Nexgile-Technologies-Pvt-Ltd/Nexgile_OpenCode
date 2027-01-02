/**
 * Live co-editing of spec documents (SPC-02).
 *
 * POST   /api/v1/orgs/:orgId/documents/:documentId/collab-ticket   specs.collab.ticket   specs.document.read (write access with specs.document.edit)
 * GET    /api/v1/orgs/:orgId/collab?ticket=&documentId=            specs.collab.socket   the ticket (a WebSocket; registerWebSocketRoute)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/events        specs.events.stream   specs.project.view (Server-Sent Events)
 *
 * A ticket is a random 32-byte value, single use, valid 60 s and bound to the person, their session and the
 * document; the server keeps only its SHA-256. `access` is `write` when the person may edit the document and it is
 * not locked, else `read`. The socket speaks the Yjs sync and awareness protocol of `y-protocols` (message types
 * below) and closes with one of `SPECS_COLLAB_CLOSE_CODES`. `packages/spec-editor`'s `createCollabProvider` is the
 * browser side.
 *
 * The event stream tells open pages that something of the project changed: one `SpecsProjectEvent` per activity row
 * (`id` is the row's id, so a reconnect with `Last-Event-ID`, or `?lastEventId=`, resumes without gaps), a heartbeat
 * comment every 25 s, at most 5 open streams per person and project (the 6th answers 429 `limit_reached`). Events of
 * documents the person cannot read are left out. `subscribeProjectEvents` in `packages/spec-editor` is the browser side.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SpecsRoleSchema } from './specs-opening.ts'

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
  /**
   * Whether what was written is stored: varUint 0 while the service holds it and cannot store it (its database takes no change, or is
   * away), 1 once it is stored again. Nothing is said while all is well. A browser from before does not know it and leaves it out.
   */
  stored: 4,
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
  /** The document's stored live state cannot be read: it cannot be opened, so do not reconnect (its Markdown still downloads). */
  unreadable: 4500,
  /** The server is shutting down or cannot reach the database: reconnect with a new ticket. */
  unavailable: 4503,
} as const
export type SpecsCollabCloseCode = (typeof SPECS_COLLAB_CLOSE_CODES)[keyof typeof SPECS_COLLAB_CLOSE_CODES]

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })

/** Object types of the event stream; pages listen for `<object type>.changed` (`document.changed`, `comment.changed`, …). */
export const SPECS_EVENT_OBJECT_TYPES = ['project', 'member', 'repository', 'spec', 'document', 'suggestion', 'comment', 'approval', 'version', 'work_item', 'phase', 'attachment'] as const
export type SpecsEventObjectType = (typeof SPECS_EVENT_OBJECT_TYPES)[number]

/** One event of the project event stream (the `data` of each Server-Sent Event, as JSON). */
export const SpecsProjectEvent = z.strictObject({
  /** The activity row's id (decimal); also the event's SSE `id`. */
  id: z.string().regex(/^[1-9][0-9]{0,18}$/),
  /** The change's own type when it has one (`document.restored`), else `<objectType>.changed`. */
  type: z.string().max(83),
  verb: z.string().max(100),
  objectType: z.string().max(63),
  objectId: z.string().max(200),
  documentId: Id.optional(),
  /** The feature that it belongs to: a page of this one follows it sooner than the pages of all others, when many are open. */
  specId: Id.optional(),
  at: Timestamp,
  /**
   * How many open pages of the project hear it, when they are more than `SPECS_EVENT_CROWD`: a page then waits a moment, each one
   * another, before it reads again what it shows, and puts several changes together. Left out for a change of the person's own.
   */
  pages: z.number().int().min(1).optional(),
})
export type SpecsProjectEvent = z.infer<typeof SpecsProjectEvent>

/** Up to so many open pages of a project hear of a change without a word about how many they are. */
export const SPECS_EVENT_CROWD = 5
/** The longest time before its stream that a page may name as the moment when it began to read (`readMs`). */
export const SPECS_EVENTS_READ_MS_MAX = 60_000

/** The sign of life of a project's event stream: at once, and every 25 seconds. In an answer that is no stream (`once`) it says that this was all. */
export const SPECS_STREAM_ALIVE_EVENT = 'alive'
/** At most this many open event streams per person and project (on one instance). */
export const SPECS_EVENT_STREAMS_PER_PROJECT = 5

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
  'specs.events.stream': defineRoute({
    id: 'specs.events.stream',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/events',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    /**
     * `lastEventId`: where to resume when the `Last-Event-ID` header cannot be sent (a new EventSource after an error). `role`: the
     * role that the page knows its person has; when it is another one by now, the stream begins with a `member.changed` about them.
     * `readMs`: so many milliseconds ago the page began to read what it shows; a new stream begins with what changed since then.
     * `window`: the open page. It has one stream of the project: a new one ends the one before, whose connection may have died without a word.
     * `once`: no stream, only what changed in the last `readMs` milliseconds and after `lastEventId`, and then the end. For a page that no stream reaches.
     */
    query: z.strictObject({ lastEventId: z.string().regex(/^[0-9]{1,18}$/).optional(), role: SpecsRoleSchema.optional(), readMs: z.coerce.number().int().min(0).max(SPECS_EVENTS_READ_MS_MAX).optional(), window: Id.optional(), once: z.literal('true').optional() }),
    response: { kind: 'sse' },
    auth: 'session',
    scope: 'org',
  }),
} as const
