/**
 * The co-editing service of one instance (SPC-02): its rooms, the open connections and what watches them.
 *
 * - `open(orgId, documentId, conn)`: the room of the document (loaded on first use; a room that is unloading is
 *   waited for, so a new room never misses its last flush), then `room.join(conn)`. Messages that arrive while the
 *   room loads are kept and handed over in order.
 * - Every 5 s: connections silent for SPECS_COLLAB_IDLE_CLOSE_SECONDS close with 4408.
 * - PLT-03's `session_revoked` notification closes every connection of that session with 4401 (within 5 s: the
 *   notification arrives at once; the idle sweep checks nothing here).
 * - `close()`: every room flushes and closes its connections with 4503 (the readiness probe drains first, M4).
 * - `applyServerChange(orgId, documentId, source, mutate)` (step 9): the one way server code changes a live
 *   document. It holds an advisory lock on the document for the change, loads the room on this instance when it is
 *   not loaded, and runs the change there (`Room.applyServer`). New revisions run the `onDocumentMaterialized`
 *   handlers after they commit.
 */
import type { Db } from '@nexgile/db'
import { SPECS_COLLAB_CLOSE_CODES } from '@nexgile/platform-client'
import type { SpecsCollabConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import { SESSION_REVOKED_CHANNEL } from '../../modules/identity/store.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../activity.ts'
import { ConnectionCounts } from './limits.ts'
import { runMaterializedHandlers } from './materialize.ts'
import { loadDocument } from './persistence.ts'
import { dbRoomStorage, Room, type CollabConnection, type CollabMetricsSink, type RoomHost, type RoomStorage, type ServerChangeMutate, type ServerChangeSource } from './room.ts'

const CLOSE = SPECS_COLLAB_CLOSE_CODES

export interface CollabServiceDeps {
  db: Db
  config: SpecsCollabConfig
  /** The audit sink of `specs.document.changed` (the activity row of a new revision). */
  events: SpecsEventContext
  logger: Logger
  /** Where rooms store (the database by default; unit tests pass one in memory). */
  storage?: RoomStorage
  now?: () => number
  metrics?: Partial<CollabMetricsSink> & { connections?(n: number): void; rooms?(n: number): void }
}

interface Attached {
  room: Room | null
  /** Messages received before the room was ready. */
  early: Uint8Array[]
  orgId: string
  documentId: string
}

export class CollabService {
  readonly counts: ConnectionCounts
  private readonly rooms = new Map<string, Promise<Room | null>>()
  private readonly attached = new Map<CollabConnection, Attached>()
  private bufferedBytes = 0
  private readonly host: RoomHost
  private readonly sweep: ReturnType<typeof setInterval>
  private unlisten: (() => Promise<void>) | null = null
  private listenRetry: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private readonly log: Logger

  constructor(private readonly deps: CollabServiceDeps) {
    this.log = deps.logger
    this.counts = new ConnectionCounts(deps.config)
    const m = deps.metrics ?? {}
    const sink: CollabMetricsSink = {
      rejected: (r) => m.rejected?.(r),
      closed: (c) => m.closed?.(c),
      persisted: (ms, n, b) => m.persisted?.(ms, n, b),
      persistFailed: () => m.persistFailed?.(),
      materialized: (ms) => m.materialized?.(ms),
      materializeFailed: () => m.materializeFailed?.(),
    }
    this.host = {
      storage: deps.storage ?? dbRoomStorage(deps.db, deps.events, deps.config.maxDocumentBytes),
      config: deps.config,
      log: deps.logger,
      now: () => this.now(),
      metrics: sink,
      buffered: (delta) => (this.bufferedBytes += delta),
      unloaded: (room) => this.roomUnloaded(room),
      materialized: (e) => void runMaterializedHandlers(e, this.log),
    }
    this.sweep = setInterval(() => this.closeIdle(), 5000)
  }

  now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /**
   * Listens for revoked sessions (call once at startup). A database that refuses LISTEN is logged and tried again
   * every 30 s: startup never fails on it.
   */
  async start(): Promise<void> {
    try {
      const sub = await this.deps.db.listen(SESSION_REVOKED_CHANNEL, (payload) => {
        try {
          const { session_id: sessionId } = JSON.parse(payload) as { session_id?: string }
          if (typeof sessionId === 'string') this.closeSession(sessionId)
        } catch {
          // not ours to read
        }
      })
      this.unlisten = () => sub.unlisten()
    } catch (err) {
      this.log.warn('Revoked sessions are not watched yet: LISTEN failed (tried again in 30 s)', {
        event: 'specs.collab.listen_failed',
        channel: SESSION_REVOKED_CHANNEL,
        error_message: err instanceof Error ? err.message.slice(0, 300) : 'error',
      })
      if (!this.closed) this.listenRetry = setTimeout(() => void this.start(), 30_000)
    }
  }

  /** Open rooms of this instance (by document id). */
  get openRooms(): number {
    return this.rooms.size
  }

  get openConnections(): number {
    return this.attached.size
  }

  /** The room of a document if it is loaded on this instance (tests and M2's server changes). */
  async roomOf(documentId: string): Promise<Room | null> {
    return (await this.rooms.get(documentId)) ?? null
  }

  // ── connections ──────────────────────────────────────────────────────────

  /** Attaches a connection (already counted by `counts.reserve`) to its document's room. */
  open(orgId: string, documentId: string, conn: CollabConnection): void {
    const entry: Attached = { room: null, early: [], orgId, documentId }
    this.attached.set(conn, entry)
    this.reportCounts()
    if (this.closed) {
      this.closeLoose(conn, CLOSE.unavailable, 'shutting down')
      return
    }
    void this.roomFor(orgId, documentId)
      .then((room) => {
        if (conn.closed || !this.attached.has(conn)) return
        if (!room) {
          this.closeLoose(conn, CLOSE.documentGone, 'document gone')
          return
        }
        if (room.closing) {
          this.closeLoose(conn, CLOSE.unavailable, 'room closing')
          return
        }
        entry.room = room
        room.join(conn)
        for (const data of entry.early.splice(0)) room.receive(conn, data)
      })
      .catch((err: unknown) => {
        this.log.warn('Room could not be loaded', { event: 'specs.collab.load_failed', document_id: documentId, err })
        this.closeLoose(conn, CLOSE.unavailable, 'database unavailable')
      })
  }

  receive(conn: CollabConnection, data: Uint8Array): void {
    const entry = this.attached.get(conn)
    if (!entry) return
    if (entry.room) entry.room.receive(conn, data)
    else if (entry.early.length < 64) entry.early.push(data)
    else this.closeLoose(conn, CLOSE.rateLimited, 'too many messages before sync')
  }

  /** The socket closed (for any reason). */
  detach(conn: CollabConnection): void {
    const entry = this.attached.get(conn)
    if (!entry) return
    this.attached.delete(conn)
    conn.closed = true
    this.counts.release(entry.documentId, conn.userId)
    entry.room?.leave(conn)
    this.reportCounts()
  }

  /** Closes a connection that may not be in a room yet. */
  closeLoose(conn: CollabConnection, code: number, reason: string): void {
    const room = this.attached.get(conn)?.room
    if (room) return room.closeConn(conn, code, reason)
    if (conn.closed) return
    conn.closed = true
    this.host.metrics.closed(code)
    conn.close(code, reason)
  }

  /** Every connection of a revoked session closes with 4401. */
  closeSession(sessionId: string): number {
    let n = 0
    for (const conn of [...this.attached.keys()]) {
      if (conn.sessionId === sessionId) {
        this.closeLoose(conn, CLOSE.ticket, 'session revoked')
        n++
      }
    }
    if (n > 0) this.log.info('Collaboration sockets of a revoked session closed', { event: 'specs.collab.session_revoked', connections: n })
    return n
  }

  /** Connections without a message for SPECS_COLLAB_IDLE_CLOSE_SECONDS close with 4408. */
  closeIdle(): number {
    const limit = this.deps.config.idleCloseSeconds * 1000
    const now = this.now()
    let n = 0
    for (const conn of [...this.attached.keys()]) {
      if (now - conn.lastMessageAt > limit) {
        this.closeLoose(conn, CLOSE.idle, 'idle')
        n++
      }
    }
    return n
  }

  // ── rooms ────────────────────────────────────────────────────────────────

  private async roomFor(orgId: string, documentId: string): Promise<Room | null> {
    const existing = this.rooms.get(documentId)
    if (existing) {
      const room = await existing.catch(() => null)
      if (room && !room.closing) return room
      // a room that is unloading stores its last updates first (unload is idempotent: this waits for it)
      if (room) await room.unload('idle')
    }
    // another connection may have started a load meanwhile
    const again = this.rooms.get(documentId)
    if (again && again !== existing) {
      const room = await again
      if (room && !room.closing) return room
    }
    const loading = loadDocument(this.deps.db, orgId, documentId).then((loaded) => (loaded ? new Room(this.host, orgId, loaded) : null))
    this.rooms.set(documentId, loading)
    loading.then(
      (room) => {
        if (!room && this.rooms.get(documentId) === loading) this.rooms.delete(documentId)
        this.reportCounts()
      },
      () => {
        if (this.rooms.get(documentId) === loading) this.rooms.delete(documentId)
      },
    )
    return loading
  }

  private roomUnloaded(room: Room): void {
    void this.rooms.get(room.documentId)?.then((r) => {
      if (r === room) this.rooms.delete(room.documentId)
      this.reportCounts()
    })
    for (const entry of this.attached.values()) if (entry.room === room) entry.room = null
  }

  /** Unloads a room now (tests; M3's rights changes). Queued updates are stored first. */
  async unloadRoom(documentId: string, reason: 'idle' | 'shutdown' = 'idle'): Promise<void> {
    const room = await this.rooms.get(documentId)?.catch(() => null)
    if (room) await room.unload(reason)
  }

  // ── server changes ───────────────────────────────────────────────────────

  /**
   * Changes a live document from the server (SPC-04 accept, SPC-06 restore, SPC-07, SPC-10, SPC-13, SAG-01): one
   * CRDT transaction, stored as `source = 'server'`, broadcast to the open connections and materialized at once.
   * Throws 404 `not_found` for a document that is gone. Resolves with the revision after the change.
   */
  async applyServerChange(orgId: string, documentId: string, source: ServerChangeSource, mutate: ServerChangeMutate): Promise<{ revision: number }> {
    if (this.closed) throw new ApiError('unavailable', 'The co-editing service is shutting down.')
    return this.deps.db.withOrg(
      orgId,
      async (tx) => {
        // one server change of a document at a time, across instances (released when this transaction ends)
        await tx.named('specs.collab.server_change.lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.collab.server-change:${documentId}`}, 0))`
        const room = await this.roomFor(orgId, documentId)
        if (!room) throw new ApiError('not_found', 'The document does not exist.')
        try {
          const out = await room.applyServer(source, mutate)
          this.log.info('Server change applied', { event: 'specs.collab.server_change', document_id: documentId, kind: source.kind, changed: out.changed, revision: out.revision })
          return { revision: out.revision }
        } finally {
          room.releaseIfUnused()
        }
      },
      { name: 'specs.collab.server_change' },
    )
  }

  private reportCounts(): void {
    this.deps.metrics?.connections?.(this.attached.size)
    this.deps.metrics?.rooms?.(this.rooms.size)
  }

  /** Stores what every room holds and closes every connection with 4503. */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    clearInterval(this.sweep)
    if (this.listenRetry) clearTimeout(this.listenRetry)
    await this.unlisten?.().catch(() => undefined)
    const rooms = await Promise.all([...this.rooms.values()].map((p) => p.catch(() => null)))
    await Promise.all(rooms.map((r) => r?.unload('shutdown')))
    for (const conn of [...this.attached.keys()]) this.closeLoose(conn, CLOSE.unavailable, 'shutting down')
  }
}

let active: CollabService | null = null

/** The co-editing service of this process (main.ts sets it on the api role; null elsewhere). */
export function setActiveCollabService(service: CollabService | null): void {
  active = service
}

/**
 * SPC-02 step 9 for other modules: changes a live document through this process's co-editing service. Throws 503
 * `unavailable` in a process without one (until M3's fan-out lets the worker role reach the api role's rooms).
 */
export function applyServerChange(orgId: string, documentId: string, source: ServerChangeSource, mutate: ServerChangeMutate): Promise<{ revision: number }> {
  if (!active) return Promise.reject(new ApiError('unavailable', 'Live documents cannot be changed from this process.'))
  return active.applyServerChange(orgId, documentId, source, mutate)
}
