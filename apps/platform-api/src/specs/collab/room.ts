/**
 * A document room (SPC-02 step 4): one in-memory Yjs document per open document per instance, with the
 * connections that edit or read it.
 *
 * - Loading: the latest snapshot and the updates after it (`persistence.ts`; the first load seeds from Markdown). A
 *   stored state Yjs cannot read throws `UnreadableStateError`: the document cannot be opened (its connections close
 *   with 4500), whereas a database error is worth a retry (4503).
 * - Updates: a `read` connection's update is never applied (it gets `read-only`); a `write` connection's update is
 *   checked with SPC-15's `validateUpdate` against the room's document first (a misfit closes the socket with 4422,
 *   is counted and logged without its bytes), then applied, broadcast at once to the room's other connections and
 *   queued for the group commit.
 * - Group commit every 50 ms: one transaction per room (`storeUpdates`). An approved document stores nothing: the
 *   senders get `read-only` (`locked`), every connection closes with 4409 and the room unloads, so the next load is
 *   the stored state. While the database cannot be written the room keeps its updates for at most 60 s (and the
 *   instance at most SPECS_COLLAB_MAX_BUFFERED_BYTES); past that its connections close with 4503 and the clients
 *   send their edits again after reconnecting. After 2 s of it the connections are told (`MESSAGE.stored`), so that no page says "Saved".
 * - Compaction after 500 updates or 1 MB since the snapshot.
 * - The Markdown copy (`materialize.ts`) 2 s after the last stored update and at most every 10 s, from the stored
 *   updates only (`stored`, kept encoded: stored-state.ts), so it never holds text that is not stored; an `auto` version after 2 minutes
 *   without a change and at least every 30 minutes of change (`versions.ts`). Past SPECS_MAX_DOCUMENT_BYTES the room
 *   refuses updates that make the Markdown larger (4413) until deletions bring it under again; an update that does
 *   not (a deletion, or deletions with some typing among them, as a browser sends after a 4413) is taken.
 * - Server changes (`applyServer`, step 9): one CRDT transaction, stored, broadcast and materialized at once. The
 *   change is made on a copy and stored before the room's document takes it, so a change that cannot be stored is
 *   seen by no connection and leaves the document as it was (SPC-04: a decision is applied whole or not at all).
 * - Other instances (step 6): each group commit also reads, under the document's row lock, what other instances
 *   stored after the room's last id, and `catchUp()` reads it when a notification or the poll says there is more;
 *   both apply it with origin `remote` (broadcast, never stored again). `lastStoredId` is always a prefix: every
 *   update of the document up to it is in the room.
 * - Rights (step 10): `applyRights` turns connections read-only, back to write, or closes them (4403, 4404). Each
 *   check reads the rights of the people connected when it starts (`beginRightsCheck`): a connection that joins while
 *   they are read keeps its access until the next read (the service reads again at once), and a read that ends after
 *   a newer one changes nothing.
 * - Awareness: the server sets each state's `user` from the session (id, display name, colour), and a guest reads
 *   "Guest" in place of who another guest is; a client may set
 *   only the awareness ids it used first, and a state over 8 KB is dropped. Local changes go to the other
 *   instances (`publishAwareness`), theirs come in through `applyRemoteAwareness`.
 * - Unload 60 s after the last connection closes, after a last flush. A server change or a live read holds the room
 *   (`hold`, `release`), so a room without connections never unloads under one.
 */
import { asPlatform, type Db } from '@nexgile/db'
import { SPECS_COLLAB_CLOSE_CODES } from '@nexgile/platform-client'
import { documentMaxBytes, yjsAdapter, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { SpecsCollabConfig } from '../../config.ts'
import type { Logger } from '../../observability/logger.ts'
import { ApiError } from '../../http/errors.ts'
import type { SpecsEventContext } from '../activity.ts'
import type { TokenBucket } from './limits.ts'
import { StoredState } from './stored-state.ts'
import { notifyUpdatesInTx } from './fanout.ts'
import { materializeInTx, type DocumentMaterialized, type MaterializeInput, type MaterializeOutcome } from './materialize.ts'
import { compactDocument, readStoredAfter, storeUpdates, type LoadedDocument, type StoredAfter, type StoredUpdate, type StoreResult } from './persistence.ts'
import {
  clientIdsOf,
  decodeAwareness,
  decodeClientMessage,
  encodeAccess,
  encodeStored,
  encodeAwareness,
  encodeAwarenessEntries,
  encodeSyncStep1,
  encodeSyncStep2,
  encodeSyncUpdate,
  isDeletionOnly,
  isEmptyUpdate,
  MAX_AWARENESS_STATE_BYTES,
  type AccessReason,
  type AwarenessEntry,
} from './protocol.ts'
import { writeDocumentVersion, type DocumentVersionInput, type DocumentVersionKind, type WrittenVersion } from './versions.ts'

const CLOSE = SPECS_COLLAB_CLOSE_CODES

/** What was written waits this long to be stored before the connections are told. */
export const STORED_LATE_MS = 2_000

/** The person behind a connection, as other people's cursors show them. */
export interface CollabUser {
  id: string
  name: string
  color: string
  /** A guest of the organisation: another guest sees that somebody is here, not who (docs/specs/guests.md). */
  guest?: true
}

/** What a guest is told of another guest in the same document. */
const OTHER_GUEST = 'Guest'

/** One socket on a room (socket.ts makes it from a Bun ServerWebSocket; tests make plain objects). */
export interface CollabConnection {
  readonly id: number
  readonly userId: string
  readonly sessionId: string
  access: 'write' | 'read'
  readReason: AccessReason
  readonly user: CollabUser
  readonly bucket: TokenBucket
  lastMessageAt: number
  /** Awareness client ids this connection set first. */
  readonly awarenessIds: Set<number>
  closed: boolean
  send(frame: Uint8Array): void
  close(code: number, reason: string): void
}

export type RejectReason = 'read_only' | 'schema' | 'too_large' | 'rate' | 'locked' | 'malformed'

/** Who made a server change (step 9); stored as `source = 'server'` with `source_ref` `{ kind, ref }`. */
export interface ServerChangeSource {
  kind: 'system' | 'agent' | 'automation' | 'mcp' | 'api' | 'import' | 'restore' | 'work_items' | 'suggestions'
  actorUserId?: string
  ref?: string
}

export type ServerChangeMutate = (ctx: { doc: Y.Doc; adapter: CollabDocAdapter; kind: SpecDocumentKind }) => void

/** The CRDT origin of a server change (so the room stores it as `server`). */
class ServerOrigin {
  constructor(readonly source: ServerChangeSource) {}
}

/** The origin of a server change applied after it was stored: broadcast to the connections, never queued again. */
const STORED_SERVER_CHANGE = 'stored'

/**
 * A server change that was stored and broadcast, but whose Markdown copy is not written yet (another instance is
 * ahead; the copy follows): 503 `unavailable` for a caller that only needs the copy, while a caller that records the
 * change (SPC-04) treats it as made.
 */
export class ServerChangeStoredError extends ApiError {
  constructor() {
    super('unavailable', 'The change was stored but its Markdown copy was not written yet.')
    this.name = 'ServerChangeStoredError'
  }
}

/** The stored snapshot or updates of a document that Yjs cannot read: the room cannot load, now or on a retry. */
export class UnreadableStateError extends Error {
  constructor(
    readonly documentId: string,
    options: { cause: unknown },
  ) {
    super('The stored state of the document cannot be read.', options)
    this.name = 'UnreadableStateError'
  }
}

export interface CollabMetricsSink {
  rejected(reason: RejectReason): void
  closed(code: number): void
  persisted(ms: number, updates: number, bytes: number): void
  persistFailed(): void
  materialized?(ms: number): void
  materializeFailed?(): void
  /** A message received on a socket (`specs_collab_messages_total{type}`). */
  message?(type: MessageMetricType): void
  /** Bytes of an update applied from a socket. */
  updateBytes?(n: number): void
  /** Receipt to broadcast in the room. */
  applied?(ms: number): void
  /** Receipt on the first instance to the send on this instance's connections (fan-out included). */
  propagated?(ms: number): void
}

export type MessageMetricType = 'sync_step1' | 'sync_update' | 'awareness' | 'query_awareness' | 'malformed'
const MESSAGE_METRIC: Record<string, MessageMetricType> = {
  'sync-step1': 'sync_step1',
  'sync-update': 'sync_update',
  awareness: 'awareness',
  'query-awareness': 'query_awareness',
  malformed: 'malformed',
}

/** Where a room stores its updates (persistence.ts on the database; unit tests pass one in memory). */
export interface RoomStorage {
  /**
   * Stores a batch; `remote` in the answer is what other instances stored after `afterId` (read under the row lock).
   * `receivedAt` (epoch ms) is when the batch's oldest update arrived, for the other instances' propagation metric.
   */
  store(
    orgId: string,
    documentId: string,
    batch: readonly StoredUpdate[],
    newClients: ReadonlyArray<{ clientId: number; userId: string }>,
    afterId: bigint,
    receivedAt?: number,
  ): Promise<StoreResult>
  /** What is stored after `afterId` (fan-out). */
  readAfter(orgId: string, documentId: string, afterId: bigint): Promise<StoredAfter>
  compact(orgId: string, documentId: string): Promise<{ compacted: number } | null>
  /** Writes the Markdown copy when it changed (`materialize.ts`); `behind` when a later update is stored. */
  materialize(orgId: string, documentId: string, input: Pick<MaterializeInput, 'markdown' | 'actorUserId' | 'program' | 'atOnce' | 'suggestionIds'> & { uptoUpdateId: bigint }): Promise<MaterializeOutcome>
  /** Writes a version from the stored state (`versions.ts`). */
  version(orgId: string, documentId: string, v: DocumentVersionInput): Promise<WrittenVersion>
}

/**
 * Storage on the database; with `instanceId`, each group commit notifies the other instances (fan-out).
 * `onVersionWritten` counts the versions rooms write (`specs_versions_written_total{kind}`).
 */
export function dbRoomStorage(db: Db, events: SpecsEventContext, maxDocumentBytes: number, instanceId?: string, onVersionWritten?: (kind: DocumentVersionKind) => void): RoomStorage {
  // SGN-7: what a room keeps is everybody's, so it never reads as the person whose request happened to open it. KNW-3: a page of a
  // private area has a room too; who is let into one is asked before (the ticket, rights.ts)
  const all: Pick<Db, 'withOrg'> = { withOrg: (orgId, fn, opts) => asPlatform(() => db.withOrg(orgId, fn, { ...opts, privateAreas: 'platform' })) }
  return {
    store: (orgId, documentId, batch, newClients, afterId, receivedAt) =>
      storeUpdates(all, orgId, documentId, batch, newClients, {
        afterId,
        ...(instanceId ? { inTx: (tx, lastId) => notifyUpdatesInTx(tx, documentId, lastId, instanceId, receivedAt) } : {}),
      }),
    readAfter: (orgId, documentId, afterId) => readStoredAfter(all, orgId, documentId, afterId),
    compact: (orgId, documentId) => compactDocument(all, orgId, documentId),
    materialize: (orgId, documentId, input) =>
      all.withOrg(orgId, (tx) => materializeInTx(tx, events, { documentId, ...input, maxBytes: maxDocumentBytes }), { name: 'specs.collab.materialize' }),
    version: (orgId, documentId, v) =>
      all.withOrg(orgId, (tx) => writeDocumentVersion(tx, documentId, v, { ...events, maxDocumentBytes, ...(onVersionWritten ? { onVersionWritten } : {}) }), { name: 'specs.collab.version' }),
  }
}

/** What a rights check found (step 10): the document gone, its lock, and each connected person's access. */
export interface RoomRights {
  gone: boolean
  lock: 'none' | 'approved'
  access: ReadonlyMap<string, 'write' | 'read' | 'none'>
}

/** What a room needs from the service that holds it. */
export interface RoomHost {
  storage: RoomStorage
  config: SpecsCollabConfig
  log: Logger
  now(): number
  metrics: CollabMetricsSink
  /** Unstored bytes of this instance: `delta` is added. */
  buffered(delta: number): number
  /** Called once the room has unloaded (it is then removed from the service). */
  unloaded(room: Room): void
  /** A new revision of the room's Markdown committed, or stored updates left it as it was: run the `onDocumentMaterialized` handlers. */
  materialized(e: DocumentMaterialized): void
  /** Awareness ids of this room's connections that changed, for the other instances. */
  publishAwareness?(room: Room, ids: readonly number[]): void
  /** OPS-16's `specs.coediting` for a person of the organisation (on when absent): off, nobody writes (step 2). */
  coediting?(orgId: string, userId: string): boolean
}

interface Pending extends StoredUpdate {
  at: number
  /** Wall-clock receipt (epoch ms), carried to the other instances. */
  wall: number
}

/** Consecutive updates of one person merged into one row (fewer rows, same state). */
function mergeRuns(batch: readonly Pending[]): StoredUpdate[] {
  const out: StoredUpdate[] = []
  let run: Pending[] = []
  const push = () => {
    if (run.length === 0) return
    const first = run[0] as Pending
    out.push({ update: run.length === 1 ? first.update : Y.mergeUpdates(run.map((r) => r.update)), actorUserId: first.actorUserId, source: first.source, sourceRef: first.sourceRef ?? null })
    run = []
  }
  for (const u of batch) {
    const head = run[0]
    if (head && (head.actorUserId !== u.actorUserId || head.source !== u.source || head.sourceRef)) push()
    run.push(u)
  }
  push()
  return out
}

export class Room {
  readonly orgId: string
  readonly documentId: string
  readonly projectId: string
  readonly specId: string | null
  readonly kind: SpecDocumentKind
  readonly doc: Y.Doc
  /** The stored updates only (the Markdown copy is made from them). */
  readonly stored: StoredState
  readonly awareness: Awareness
  readonly conns = new Set<CollabConnection>()
  lock: 'none' | 'approved'
  /** Every stored update of the document up to this id is in the room (its own and other instances'). */
  lastStoredId: bigint
  /** True from the start of unloading: the service makes a new room for a new connection. */
  closing = false
  /** It closes because the document was deleted, so trying again would not help. */
  private isGone = false
  /** `spec_documents.revision` as this room last read or wrote it. */
  revision: number
  /** The Markdown is over SPECS_MAX_DOCUMENT_BYTES: updates that make it larger are refused (`makesLarger`). */
  tooLarge = false

  private readonly log: Logger
  private pending: Pending[] = []
  private pendingBytes = 0
  /** How many commits did not work. */
  private failedFlushes = 0
  /** When the oldest update of the group commit under way arrived; null while none is. */
  private storingFrom: number | null = null
  /** The room was told that what they write is not stored yet. */
  private isLate = false
  private newClients: Array<{ clientId: number; userId: string }> = []
  private readonly clientOwners: Map<number, string>
  private readonly awarenessOwners = new Map<number, CollabConnection>()
  /** Connections turned from write to read on the open socket (a rights check or a lock). */
  private readonly downgraded = new WeakSet<CollabConnection>()
  /** Awareness ids of people on other instances. */
  private readonly remoteAwareness = new Set<number>()
  /** The ids that stand for guests towards other guests. */
  private readonly unnamedGuests = new Map<string, string>()
  /** Rights checks started (`beginRightsCheck`), and the newest one applied: an older read that ends later is not applied. */
  private rightsChecks = 0
  private rightsApplied = 0
  private catching: Promise<void> | null = null
  private catchAgain = false
  private sinceSnapshot: { count: number; bytes: number }
  private stateBytes: number
  private flushing: Promise<void> | null = null
  private compacting = false
  private readonly flushTimer: ReturnType<typeof setInterval>
  private unloadTimer: ReturnType<typeof setTimeout> | null = null
  /** Server changes and live reads using the room now (`hold`): it does not unload while one runs. */
  private holds = 0
  private unloadDone: Promise<void> | null = null
  /** Stored changes the Markdown copy does not hold yet, and who made the last one: a person who typed, or whoever the server changed it for. */
  private dirty = false
  private lastWriter: Pick<MaterializeInput, 'actorUserId' | 'program' | 'atOnce'> = { actorUserId: null }
  /** SOU-3: the suggestions decided since the last copy. */
  private decided: string[] = []
  private materializing: Promise<number | null> | null = null
  private materializeDebounce: ReturnType<typeof setTimeout> | null = null
  private materializeMax: ReturnType<typeof setTimeout> | null = null
  /** Stored changes since the last version. */
  private versionDirty = false
  private versioning: Promise<void> | null = null
  private versionIdle: ReturnType<typeof setTimeout> | null = null
  private versionMax: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly host: RoomHost,
    orgId: string,
    loaded: LoadedDocument,
  ) {
    this.orgId = orgId
    this.documentId = loaded.documentId
    this.projectId = loaded.projectId
    this.specId = loaded.specId
    this.kind = loaded.kind
    this.lock = loaded.lock
    this.revision = loaded.revision
    this.log = host.log.child({ document_id: loaded.documentId, org_id: orgId })
    this.doc = new Y.Doc()
    let bytes = 0
    try {
      Y.applyUpdate(this.doc, loaded.snapshot.state, 'load')
      for (const u of loaded.updates) {
        Y.applyUpdate(this.doc, u.update, 'load')
        bytes += u.update.byteLength
      }
    } catch (err) {
      this.doc.destroy()
      throw new UnreadableStateError(loaded.documentId, { cause: err })
    }
    // everything loaded is stored: the room's document is the stored state. A snapshot alone is that state already: written out
    // anew, 512 KB of text took another 30 ms in which this process answers nobody (a copy: the row's bytes belong to the driver)
    this.stored = new StoredState(loaded.updates.length > 0 ? Y.encodeStateAsUpdate(this.doc) : new Uint8Array(loaded.snapshot.state))
    this.lastStoredId = loaded.updates.length > 0 ? (loaded.updates[loaded.updates.length - 1]?.id as bigint) : loaded.snapshot.uptoUpdateId
    this.sinceSnapshot = { count: loaded.updates.length, bytes }
    this.stateBytes = loaded.snapshot.state.byteLength + bytes
    this.clientOwners = loaded.clients
    this.awareness = new Awareness(this.doc)
    // The server is not a participant.
    this.awareness.setLocalState(null)
    this.doc.on('update', (update: Uint8Array, origin: unknown) => this.onDocUpdate(update, origin))
    this.awareness.on('update', (change: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => this.onAwarenessUpdate(change, origin))
    this.flushTimer = setInterval(() => void this.flush(), host.config.groupCommitMs)
    if (loaded.uncopied?.length) {
      // whoever stored these may have ended before it wrote the copy: it is compared once, and a copy that has them all stays as it is
      for (const u of loaded.uncopied) this.wroteLast(u)
      this.copyIsBehind()
    }
    if (loaded.seeded) this.log.info('Document seeded from its Markdown', { event: 'specs.collab.seeded', kind: this.kind })
  }

  /** Updates waiting for the group commit. */
  get unstored(): number {
    return this.pending.length
  }

  // ── connections ──────────────────────────────────────────────────────────

  join(conn: CollabConnection): void {
    if (this.closing) {
      this.closeConn(conn, CLOSE.unavailable, 'room closing')
      return
    }
    if (this.unloadTimer) {
      clearTimeout(this.unloadTimer)
      this.unloadTimer = null
    }
    if (this.lock === 'approved') {
      // also for a ticket that was given for reading because of the lock: the client says why, and not that the role changed
      conn.access = 'read'
      conn.readReason = 'locked'
    } else if (!this.coediting(conn.userId)) {
      // the kill switch is off: a ticket given just before it turned off writes nothing, and a read one says why
      conn.access = 'read'
      conn.readReason = 'feature_disabled'
    }
    this.conns.add(conn)
    conn.send(conn.access === 'write' ? encodeAccess('write', 'granted') : encodeAccess('read-only', conn.readReason))
    conn.send(encodeSyncStep1(this.doc))
    if (this.awareness.states.size > 0) conn.send(this.awarenessFor(conn))
    if (this.isLate) conn.send(encodeStored(false))
  }

  leave(conn: CollabConnection): void {
    if (!this.conns.delete(conn)) return
    const mine = [...conn.awarenessIds].filter((id) => this.awarenessOwners.get(id) === conn)
    for (const id of mine) this.awarenessOwners.delete(id)
    if (mine.length > 0) removeAwarenessStates(this.awareness, mine, null)
    this.releaseIfUnused()
  }

  /** Turns a connection read-only (a role or lock change, SPC-02 step 10) or back to write. */
  setAccess(conn: CollabConnection, access: 'write' | 'read', reason: AccessReason): void {
    if (conn.access === access) {
      // still read-only, for another reason now (the client shows why)
      if (access === 'read' && conn.readReason !== reason) {
        conn.readReason = reason
        conn.send(encodeAccess('read-only', reason))
      }
      return
    }
    conn.access = access
    if (access === 'read') {
      conn.readReason = reason
      this.downgraded.add(conn)
    } else this.downgraded.delete(conn)
    conn.send(access === 'write' ? encodeAccess('write', 'granted') : encodeAccess('read-only', reason))
  }

  closeConn(conn: CollabConnection, code: number, reason: string): void {
    if (conn.closed) return
    conn.closed = true
    this.host.metrics.closed(code)
    conn.close(code, reason)
  }

  // ── messages ─────────────────────────────────────────────────────────────

  /** One binary message of a connection (its size and rate were checked by the socket). */
  receive(conn: CollabConnection, data: Uint8Array): void {
    if (this.closing || conn.closed) return
    const msg = decodeClientMessage(data)
    this.host.metrics.message?.(MESSAGE_METRIC[msg.type] ?? 'malformed')
    switch (msg.type) {
      case 'sync-step1':
        conn.send(encodeSyncStep2(this.doc, msg.stateVector))
        return
      case 'sync-update':
        this.receiveUpdate(conn, msg.update)
        return
      case 'awareness':
        this.receiveAwareness(conn, msg.update)
        return
      case 'query-awareness':
        conn.send(this.awarenessFor(conn))
        return
      case 'malformed':
        this.reject(conn, 'malformed', CLOSE.schema, msg.reason)
        return
    }
  }

  private reject(conn: CollabConnection, reason: RejectReason, code: number | null, detail: string, clientIds: number[] = []): void {
    this.host.metrics.rejected(reason)
    this.log.info('Update refused', { event: 'specs.collab.update_rejected', reason, detail, user_id: conn.userId, client_ids: clientIds.slice(0, 10) })
    if (code !== null) this.closeConn(conn, code, detail)
  }

  private receiveUpdate(conn: CollabConnection, update: Uint8Array): void {
    if (conn.access !== 'write') {
      // An empty step 2 (a read client that has nothing new) is not an edit.
      if (isEmptyUpdate(update)) return
      if (this.downgraded.has(conn)) {
        // sent before the read-only message reached the client: it shows text that is not stored, so it keeps it
        // as unsent text and reloads the stored copy (4409), as after a locked drop
        this.reject(conn, 'read_only', CLOSE.reload, conn.readReason, clientIdsOf(update))
        return
      }
      this.reject(conn, 'read_only', null, conn.readReason, clientIdsOf(update))
      conn.send(encodeAccess('read-only', conn.readReason))
      return
    }
    if (this.stateBytes + update.byteLength > this.host.config.maxStateBytes) {
      this.reject(conn, 'too_large', CLOSE.tooLarge, 'document state too large')
      return
    }
    if (this.tooLarge && !isDeletionOnly(update) && this.makesLarger(update)) {
      this.reject(conn, 'too_large', CLOSE.tooLarge, 'document Markdown too large')
      return
    }
    const check = yjsAdapter.validateUpdate(update, this.kind, this.doc)
    if (!check.ok) {
      this.reject(conn, 'schema', CLOSE.schema, check.reason, clientIdsOf(update))
      return
    }
    const started = performance.now()
    try {
      Y.applyUpdate(this.doc, update, conn)
    } catch {
      this.reject(conn, 'schema', CLOSE.schema, 'apply_failed', clientIdsOf(update))
      return
    }
    // applying broadcast it to the room's other connections (onDocUpdate)
    const ms = performance.now() - started
    const m = this.host.metrics
    m.updateBytes?.(update.byteLength)
    m.applied?.(ms)
    if (this.conns.size > 1) m.propagated?.(ms)
  }

  private onDocUpdate(update: Uint8Array, origin: unknown): void {
    if (origin === 'load') return
    const frame = encodeSyncUpdate(update)
    for (const c of this.conns) if (c !== origin && !c.closed) c.send(frame)
    if (origin instanceof ServerOrigin) {
      const src = origin.source
      this.queue({ update, actorUserId: src.actorUserId ?? null, source: 'server', sourceRef: { kind: src.kind, ...(src.ref ? { ref: src.ref } : {}) }, at: this.host.now(), wall: Date.now() })
      return
    }
    const conn = origin as CollabConnection | undefined
    if (conn && typeof conn === 'object' && 'userId' in conn) {
      this.queue({ update, actorUserId: conn.userId, source: 'person', at: this.host.now(), wall: Date.now() })
      for (const id of clientIdsOf(update)) {
        if (!this.clientOwners.has(id)) {
          this.clientOwners.set(id, conn.userId)
          this.newClients.push({ clientId: id, userId: conn.userId })
        }
      }
    }
  }

  private queue(p: Pending): void {
    this.pending.push(p)
    this.pendingBytes += p.update.byteLength
    this.stateBytes += p.update.byteLength
    this.host.buffered(p.update.byteLength)
  }

  private receiveAwareness(conn: CollabConnection, update: Uint8Array): void {
    const entries = decodeAwareness(update)
    if (!entries) return
    const out: AwarenessEntry[] = []
    for (const e of entries) {
      const owner = this.awarenessOwners.get(e.clientId)
      if ((owner && owner !== conn) || this.remoteAwareness.has(e.clientId)) continue
      // One connection is one person on the page: whoever only reads could fill it with made-up ones. And a page that heard nothing of somebody for 30 seconds
      // says that they are gone; about somebody who is not here that is no word of this connection
      if (!owner && (e.state === null || conn.awarenessIds.size > 0)) continue
      const state = e.state === null ? null : { ...e.state, user: conn.user }
      if (state && Buffer.byteLength(JSON.stringify(state)) > MAX_AWARENESS_STATE_BYTES) continue
      if (!owner) {
        this.awarenessOwners.set(e.clientId, conn)
        conn.awarenessIds.add(e.clientId)
      }
      out.push({ clientId: e.clientId, clock: e.clock, state })
    }
    if (out.length > 0) applyAwarenessUpdate(this.awareness, encodeAwarenessEntries(out), conn)
  }

  private onAwarenessUpdate(change: { added: number[]; updated: number[]; removed: number[] }, origin: unknown): void {
    const ids = [...change.added, ...change.updated, ...change.removed]
    if (ids.length === 0) return
    const frame = encodeAwareness(encodeAwarenessUpdate(this.awareness, ids))
    for (const c of this.conns) if (c !== origin && !c.closed) c.send(c.user.guest ? this.awarenessFor(c, ids) : frame)
    if (origin === 'remote') {
      for (const id of change.added) this.remoteAwareness.add(id)
      for (const id of change.removed) this.remoteAwareness.delete(id)
      return
    }
    for (const id of change.removed) this.remoteAwareness.delete(id)
    // states of other instances time out on each instance by themselves
    if (origin !== 'timeout') this.host.publishAwareness?.(this, ids)
  }

  /** Who is here, as this connection may know it: a guest does not learn who the other guests are. */
  private awarenessFor(conn: CollabConnection, ids: readonly number[] = [...this.awareness.states.keys()]): Uint8Array {
    if (!conn.user.guest) return encodeAwareness(encodeAwarenessUpdate(this.awareness, [...ids]))
    return encodeAwareness(
      encodeAwarenessEntries(
        ids.map((clientId) => {
          const state = (this.awareness.states.get(clientId) ?? null) as Record<string, unknown> | null
          const user = state?.user as CollabUser | undefined
          return { clientId, clock: this.awareness.meta.get(clientId)?.clock ?? 0, state: user?.guest && user.id !== conn.userId ? { ...state, user: this.unnamed(user) } : state }
        }),
      ),
    )
  }

  /** Another guest without a name; the same person keeps one id in this room, so two tabs still count as one. */
  private unnamed(user: CollabUser): CollabUser {
    let id = this.unnamedGuests.get(user.id)
    if (!id) this.unnamedGuests.set(user.id, (id = crypto.randomUUID()))
    return { id, name: OTHER_GUEST, color: user.color, guest: true }
  }

  /** An awareness update of another instance's connections (fan-out). */
  applyRemoteAwareness(update: Uint8Array): void {
    if (this.closing) return
    try {
      applyAwarenessUpdate(this.awareness, update, 'remote')
    } catch {
      // a malformed notification is not ours to answer
    }
  }

  // ── storage ──────────────────────────────────────────────────────────────

  /** The group commit: stores what is queued (one transaction); resolves when it is done. */
  flush(): Promise<void> {
    if (this.flushing) {
      // a database that is away lets a commit wait before it fails; what was written waits behind a server change too
      const oldest = this.storingFrom ?? this.pending[0]?.at ?? this.host.now()
      if (this.host.now() - oldest > STORED_LATE_MS) this.tellLate(true)
      return this.flushing
    }
    if (this.pending.length === 0) return Promise.resolve()
    this.flushing = this.flushOnce().finally(() => {
      this.flushing = null
      this.storingFrom = null
    })
    return this.flushing
  }

  private async flushOnce(): Promise<void> {
    const batch = this.pending.splice(0)
    this.storingFrom = batch[0]?.at ?? this.host.now()
    const bytes = this.pendingBytes
    this.pendingBytes = 0
    const clients = this.newClients.splice(0)
    const started = performance.now()
    try {
      const receivedAt = Math.min(...batch.map((u) => u.wall))
      const res = await this.host.storage.store(this.orgId, this.documentId, mergeRuns(batch), clients, this.lastStoredId, receivedAt)
      this.host.buffered(-bytes)
      if (!res.stored) {
        if (res.reason === 'locked') this.lockedDrop(batch)
        else this.gone()
        return
      }
      // other instances' updates before this batch, then the batch: the room holds every update up to res.lastId
      if (res.remote) this.applyStored(res.remote)
      if (res.lastId > this.lastStoredId) this.lastStoredId = res.lastId
      for (const u of batch) {
        this.stored.apply(u.update)
        if (u.source === 'person') this.wroteLast(u)
      }
      this.changed()
      this.tellLate(false)
      this.sinceSnapshot.count += res.count
      this.sinceSnapshot.bytes += res.bytes
      this.host.metrics.persisted(performance.now() - started, res.count, res.bytes)
      const cfg = this.host.config
      if (this.sinceSnapshot.count > cfg.compactAfterUpdates || this.sinceSnapshot.bytes > cfg.compactAfterBytes) void this.compact()
    } catch (err) {
      // Kept for the next tick, in order, before what arrived since.
      this.pending.unshift(...batch)
      this.pendingBytes += bytes
      this.newClients.unshift(...clients)
      this.failedFlushes++
      this.host.metrics.persistFailed()
      this.log.warn('Updates not stored yet', { event: 'specs.collab.persist_failed', updates: batch.length, err })
      const oldest = this.pending[0]?.at ?? this.host.now()
      if (this.host.now() - oldest > STORED_LATE_MS) this.tellLate(true)
      if (this.host.now() - oldest > this.host.config.bufferMaxMs || this.host.buffered(0) > this.host.config.maxBufferedBytes) this.unavailable()
    }
  }

  /** Says it to everybody in the room, once: what they write is held here, or it is stored again. */
  private tellLate(isLate: boolean): void {
    if (this.isLate === isLate) return
    this.isLate = isLate
    for (const c of this.conns) c.send(encodeStored(!isLate))
  }

  /** SPC-07 approved the document since these updates arrived: none is stored, every client reloads. */
  private lockedDrop(batch: readonly Pending[]): void {
    this.lock = 'approved'
    const senders = new Set(batch.map((b) => b.actorUserId))
    this.host.metrics.rejected('locked')
    this.log.info('Updates of an approved document dropped', { event: 'specs.collab.locked_drop', updates: batch.length })
    for (const c of this.conns) if (senders.has(c.userId)) c.send(encodeAccess('read-only', 'locked'))
    void this.unload('locked')
  }

  private gone(): void {
    this.isGone = true
    this.log.info('Document gone', { event: 'specs.collab.document_gone' })
    void this.unload('gone')
  }

  /** The database could not be written for too long: clients keep their edits and send them again after reconnecting. */
  private unavailable(): void {
    this.log.warn('Room closed: updates could not be stored', { event: 'specs.collab.buffer_exceeded', updates: this.pending.length })
    void this.unload('unavailable')
  }

  private async compact(): Promise<void> {
    if (this.compacting) return
    this.compacting = true
    try {
      const done = await this.host.storage.compact(this.orgId, this.documentId)
      if (done) {
        this.sinceSnapshot = { count: 0, bytes: 0 }
        this.stateBytes = Y.encodeStateAsUpdate(this.doc).byteLength
        this.log.info('Document compacted', { event: 'specs.collab.compacted', updates: done.compacted })
      }
    } catch (err) {
      this.log.warn('Compaction failed', { event: 'specs.collab.compact_failed', err })
    } finally {
      this.compacting = false
    }
  }

  // ── the Markdown copy and versions ───────────────────────────────────────

  /** Stored changes: the Markdown copy follows after the debounce (and at most every max), the auto version after the idle period. */
  private changed(): void {
    // what the room stored while it unloads: `unload` writes the copy and the version of it after this flush
    if (this.closing) {
      this.dirty = this.versionDirty = true
      return
    }
    const cfg = this.host.config
    this.copyIsBehind()
    this.versionDirty = true
    if (this.versionIdle) clearTimeout(this.versionIdle)
    this.versionIdle = setTimeout(() => void this.autoVersion(), cfg.versionsAutoIdleSeconds * 1000)
    this.versionMax ??= setTimeout(() => void this.autoVersion(), cfg.versionsAutoMaxSeconds * 1000)
  }

  private copyIsBehind(): void {
    const cfg = this.host.config
    this.dirty = true
    if (this.materializeDebounce) clearTimeout(this.materializeDebounce)
    this.materializeDebounce = setTimeout(() => void this.materialize(), cfg.materializeDebounceMs)
    this.materializeMax ??= setTimeout(() => void this.materialize(), cfg.materializeMaxMs)
  }

  /** Whose change the next copy holds, and which suggestions were decided in it. */
  private wroteLast({ actorUserId, source, sourceRef }: Pick<StoredUpdate, 'actorUserId' | 'source' | 'sourceRef'>): void {
    if (source === 'person') {
      if (actorUserId) this.lastWriter = { actorUserId }
      return
    }
    const { kind, ref } = (sourceRef ?? {}) as Partial<Pick<ServerChangeSource, 'kind' | 'ref'>>
    if (kind === 'suggestions' && ref) this.decided.push(ref)
    this.lastWriter = { actorUserId, atOnce: true, ...(kind === 'agent' || kind === 'automation' || kind === 'mcp' || kind === 'api' ? { program: kind } : {}) }
  }

  private clearMaterializeTimers(): void {
    if (this.materializeDebounce) clearTimeout(this.materializeDebounce)
    if (this.materializeMax) clearTimeout(this.materializeMax)
    this.materializeDebounce = this.materializeMax = null
  }

  private clearVersionTimers(): void {
    if (this.versionIdle) clearTimeout(this.versionIdle)
    if (this.versionMax) clearTimeout(this.versionMax)
    this.versionIdle = this.versionMax = null
  }

  /** Writes the Markdown of the stored state when it changed; resolves with the revision (null when it failed). */
  async materialize(): Promise<number | null> {
    while (this.materializing) await this.materializing
    this.clearMaterializeTimers()
    if (!this.dirty) return this.revision
    this.dirty = false
    const run = this.materializeCaughtUp()
    this.materializing = run
    void run.finally(() => {
      if (this.materializing === run) this.materializing = null
    })
    return run
  }

  /** Another instance stored later updates: read them and write the Markdown of everything (a few times at most). */
  private async materializeCaughtUp(): Promise<number | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const out = await this.materializeOnce()
      if (out !== 'behind') return out
      await this.catchUp()
      if (this.closing) return null
    }
    // still behind: the instance storing the newer updates writes their copy; this room tries again later
    this.dirty = true
    this.materializeDebounce ??= setTimeout(() => void this.materialize(), this.host.config.materializeMaxMs)
    return null
  }

  private async materializeOnce(): Promise<number | null | 'behind'> {
    const started = performance.now()
    const decided = this.decided.splice(0)
    try {
      const markdown = this.stored.read((d) => yjsAdapter.toMarkdown(d, this.kind))
      const out = await this.host.storage.materialize(this.orgId, this.documentId, { markdown, ...this.lastWriter, suggestionIds: decided, uptoUpdateId: this.lastStoredId })
      this.host.metrics.materialized?.(performance.now() - started)
      switch (out.status) {
        case 'behind':
          this.revision = out.revision
          this.decided.unshift(...decided)
          return 'behind'
        case 'changed':
          this.revision = out.revision
          this.tooLarge = false
          this.host.materialized(out.event)
          return out.revision
        case 'unchanged':
          this.revision = out.revision
          this.tooLarge = false
          // stored updates that left the Markdown as it was (suggestion marks): the handlers that asked for these
          if (out.event) this.host.materialized(out.event)
          return out.revision
        case 'too_large':
          if (!this.tooLarge) this.log.info('Document over the size limit: growing updates refused', { event: 'specs.collab.too_large', size_bytes: out.sizeBytes })
          this.tooLarge = true
          return out.revision
        case 'gone':
          this.gone()
          return null
      }
    } catch (err) {
      // A stored state that does not serialize (SpecSerializeError) or a database error: try again later.
      this.host.metrics.materializeFailed?.()
      this.decided.unshift(...decided)
      this.log.warn('Markdown copy not written', { event: 'specs.collab.materialize_failed', err })
      if (!this.closing) {
        this.dirty = true
        this.materializeDebounce ??= setTimeout(() => void this.materialize(), this.host.config.materializeMaxMs)
      }
      return null
    }
  }

  /** Writes an `auto` version of the stored state when it changed since the last one. */
  async autoVersion(): Promise<void> {
    while (this.versioning) await this.versioning
    this.clearVersionTimers()
    if (!this.versionDirty) return
    this.versionDirty = false
    const run = (async () => {
      try {
        await this.flush()
        const out = await this.host.storage.version(this.orgId, this.documentId, { kind: 'auto' })
        this.revision = out.revision
        if (out.materialized) this.host.materialized(out.materialized)
        this.log.info('Automatic version written', { event: 'specs.collab.version_auto', revision: out.revision })
      } catch (err) {
        this.log.warn('Automatic version not written', { event: 'specs.collab.version_failed', err })
        if (!this.closing) {
          this.versionDirty = true
          this.versionIdle ??= setTimeout(() => void this.autoVersion(), this.host.config.versionsAutoIdleSeconds * 1000)
        }
      }
    })()
    this.versioning = run
    await run
    this.versioning = null
  }

  // ── server changes and remote updates ────────────────────────────────────

  /**
   * A server change (step 9): `mutate` runs in one CRDT transaction on a copy of the stored document, the update is
   * stored, then applied to the room's document (broadcast) and materialized at once. What the room had queued is
   * stored first, so the change follows the updates it builds on; what somebody types while that is stored (at almost
   * any moment, where people type) meets the change as an edit of another person does. When storing fails (or `mutate`
   * throws) no connection sees the change and the document is as it was; the call rejects. Resolves with the new
   * revision (the current one when `mutate` changed nothing).
   *
   * `before` runs first, on a document whose Markdown copy is up to date. Nothing else is stored from then until the
   * change is, so a version it writes holds what the change replaces. It throws to refuse the change.
   *
   * A change that would take the document's Markdown past its size limit (SPECS_MAX_DOCUMENT_BYTES, or 256 KB for a
   * product or steering document: `documentMaxBytes`) and makes it larger is refused with 422 `limit_reached`
   * (`document_bytes`) before anything is stored, as a person's growing update is refused (4413). Stored, it would sit
   * in the live document while its Markdown copy stayed at the last size within the limit, and the call that made it
   * (an accepted suggestion, an import) would report a change that the copy, the search and the agent never see.
   */
  async applyServer(source: ServerChangeSource, mutate: ServerChangeMutate, before?: () => Promise<void>): Promise<{ revision: number; changed: boolean }> {
    if (this.closing) throw this.closed()
    const failed = this.failedFlushes
    await this.flush()
    // what waited already while an earlier commit was running
    await this.flush()
    if (this.closing) throw this.closed()
    if (this.failedFlushes !== failed) throw new ApiError('unavailable', 'The document could not be stored; try again.')
    // what somebody typed until then is their change, not that of whoever this one is for
    if (this.dirty) await this.materialize()
    const goOn = before ? await this.pauseAfter(before) : null
    let update: Uint8Array | null
    try {
      if (this.closing) throw this.closed()
      update = this.updateOf(source, mutate)
    } finally {
      goOn?.()
    }
    if (!update) return { revision: this.revision, changed: false }
    await this.storeServerChange({ update, actorUserId: source.actorUserId ?? null, source: 'server', sourceRef: { kind: source.kind, ...(source.ref ? { ref: source.ref } : {}) }, at: this.host.now(), wall: Date.now() })
    const revision = await this.materialize()
    if (revision === null) throw new ServerChangeStoredError()
    return { revision, changed: true }
  }

  private closed(): ApiError {
    return this.isGone ? new ApiError('not_found', 'The document does not exist.') : new ApiError('unavailable', 'The document is being unloaded; try again.')
  }

  /** Runs `before` with the group commit stopped, and leaves it stopped until the function it answers is called. */
  private async pauseAfter(before: () => Promise<void>): Promise<() => void> {
    while (this.flushing) await this.flushing
    const pause = Promise.withResolvers<void>()
    this.flushing = pause.promise
    const goOn = () => {
      if (this.flushing === pause.promise) this.flushing = null
      pause.resolve()
    }
    try {
      await this.materialize()
      await before()
      return goOn
    } catch (err) {
      goOn()
      throw err
    }
  }

  /** What `mutate` changes in the stored document, as one update; null when it changes nothing. */
  private updateOf(source: ServerChangeSource, mutate: ServerChangeMutate): Uint8Array | null {
    const copy = new Y.Doc()
    this.stored.loadInto(copy, 'load')
    const origin = new ServerOrigin(source)
    const made: Uint8Array[] = []
    copy.on('update', (u: Uint8Array, o: unknown) => {
      if (o === origin) made.push(u)
    })
    let pastLimit: { sizeBytes: number; maxBytes: number } | null = null
    try {
      copy.transact(() => mutate({ doc: copy, adapter: yjsAdapter, kind: this.kind }), origin)
      if (made.length > 0) pastLimit = this.growsPastLimit(copy)
    } finally {
      copy.destroy()
    }
    if (made.length === 0) return null
    if (pastLimit) {
      this.log.info('Server change refused: the document would pass its size limit', { event: 'specs.collab.server_change_too_large', kind: source.kind, size_bytes: pastLimit.sizeBytes, max_bytes: pastLimit.maxBytes })
      throw new ApiError('limit_reached', `The change would take the document past its size limit (${Math.floor(pastLimit.maxBytes / 1024)} KB); nothing was changed.`, {
        details: { limit: 'document_bytes', max: pastLimit.maxBytes },
      })
    }
    return made.length === 1 ? (made[0] as Uint8Array) : Y.mergeUpdates(made)
  }

  /**
   * While the Markdown is past its size limit (`tooLarge`): whether a person's update makes it larger. A browser that
   * was closed with 4413 keeps what was typed and sends it again with the person's next deletion, as one update with
   * both; that update is taken when the document does not grow. An update that cannot be applied counts as larger
   * (the schema check would refuse it anyway).
   */
  private makesLarger(update: Uint8Array): boolean {
    const copy = new Y.Doc()
    try {
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(this.doc), 'load')
      Y.applyUpdate(copy, update)
      return Buffer.byteLength(yjsAdapter.toMarkdown(copy, this.kind)) > Buffer.byteLength(yjsAdapter.toMarkdown(this.doc, this.kind))
    } catch {
      return true
    } finally {
      copy.destroy()
    }
  }

  /**
   * The Markdown size of `changed` and the document's limit when `changed` is over the limit and larger than the room's
   * document now; null otherwise (a change that deletes is always allowed). A document that does not serialize is left
   * to the materialization, which reports it.
   */
  private growsPastLimit(changed: Y.Doc): { sizeBytes: number; maxBytes: number } | null {
    const maxBytes = documentMaxBytes(this.kind, this.host.config.maxDocumentBytes)
    try {
      const sizeBytes = Buffer.byteLength(yjsAdapter.toMarkdown(changed, this.kind))
      if (sizeBytes <= maxBytes) return null
      return sizeBytes > Buffer.byteLength(yjsAdapter.toMarkdown(this.doc, this.kind)) ? { sizeBytes, maxBytes } : null
    } catch {
      return null
    }
  }

  /**
   * Stores a server change on its own (no group commit runs meanwhile), then applies it to the room's document with
   * origin `stored` (broadcast, not queued again). Throws when it is not stored.
   */
  private async storeServerChange(p: Pending): Promise<void> {
    while (this.flushing) await this.flushing
    const started = performance.now()
    const run = this.host.storage.store(this.orgId, this.documentId, mergeRuns([p]), [], this.lastStoredId, p.wall)
    const guard = run.then(
      () => undefined,
      () => undefined,
    )
    this.flushing = guard
    let res: StoreResult
    try {
      res = await run
    } catch (err) {
      this.host.metrics.persistFailed()
      this.log.warn('Server change not stored', { event: 'specs.collab.server_change_failed', kind: (p.sourceRef as { kind?: string } | null)?.kind, err })
      throw new ApiError('unavailable', 'The change could not be stored; try again.', { cause: err })
    } finally {
      if (this.flushing === guard) this.flushing = null
    }
    if (!res.stored) {
      if (res.reason === 'gone') this.gone()
      throw new ApiError(res.reason === 'gone' ? 'not_found' : 'unavailable', res.reason === 'gone' ? 'The document does not exist.' : 'The change could not be stored; try again.')
    }
    if (res.remote) this.applyStored(res.remote)
    if (res.lastId > this.lastStoredId) this.lastStoredId = res.lastId
    this.stored.apply(p.update)
    Y.applyUpdate(this.doc, p.update, STORED_SERVER_CHANGE)
    this.stateBytes += p.update.byteLength
    // dirty even in a room that started closing meanwhile, so the copy that follows holds the change
    this.dirty = true
    this.wroteLast(p)
    this.changed()
    this.sinceSnapshot.count += res.count
    this.sinceSnapshot.bytes += res.bytes
    this.host.metrics.persisted(performance.now() - started, res.count, res.bytes)
    const cfg = this.host.config
    if (this.sinceSnapshot.count > cfg.compactAfterUpdates || this.sinceSnapshot.bytes > cfg.compactAfterBytes) void this.compact()
  }

  /**
   * Reads what other instances stored after `lastStoredId` and applies it (a notification, the poll, a reconnect of
   * the listener). One read at a time; a call during a read reads once more after it.
   */
  catchUp(): Promise<void> {
    if (this.closing) return Promise.resolve()
    if (this.catching) {
      this.catchAgain = true
      return this.catching
    }
    const run = (async () => {
      try {
        do {
          this.catchAgain = false
          this.applyStored(await this.host.storage.readAfter(this.orgId, this.documentId, this.lastStoredId))
        } while (this.catchAgain && !this.closing)
      } catch (err) {
        this.log.warn('Updates of other instances not read yet', { event: 'specs.collab.fanout_read_failed', err })
      } finally {
        this.catching = null
      }
    })()
    this.catching = run
    return run
  }

  /** Updates other instances stored (already stored: applied to both documents with origin `remote`, broadcast, not queued). */
  private applyStored(after: StoredAfter): boolean {
    if (this.closing) return false
    let changed = false
    if (after.snapshot && after.snapshot.uptoUpdateId > this.lastStoredId) {
      this.stored.apply(after.snapshot.state)
      Y.applyUpdate(this.doc, after.snapshot.state, 'remote')
      this.lastStoredId = after.snapshot.uptoUpdateId
      changed = true
    }
    for (const u of after.updates) {
      if (u.id <= this.lastStoredId) continue
      this.stored.apply(u.update)
      Y.applyUpdate(this.doc, u.update, 'remote')
      this.lastStoredId = u.id
      this.stateBytes += u.update.byteLength
      changed = true
    }
    return changed
  }

  /**
   * Starts a rights check (step 10): the people of the room's connections now, whose rights the caller reads, and the
   * check's number for `applyRights`.
   */
  beginRightsCheck(): { check: number; userIds: string[] } {
    this.rightsChecks++
    return { check: this.rightsChecks, userIds: [...new Set([...this.conns].map((c) => c.userId))] }
  }

  /**
   * A rights check of the room's project (step 10): connections turn read-only, back to write, or close. With the
   * `check` number of `beginRightsCheck`, a read that started before one already applied changes nothing (it may
   * predate the change the newer one saw). A connection whose person is not in `rights.access` joined while the
   * rights were read: it keeps the access it joined with (never closed as if it had none). Returns how many such
   * connections there are, so the caller reads again for them.
   */
  applyRights(rights: RoomRights, check?: number): number {
    if (this.closing) return 0
    if (check !== undefined) {
      if (check < this.rightsApplied) return 0
      this.rightsApplied = check
    }
    if (rights.gone) {
      this.gone()
      return 0
    }
    this.lock = rights.lock
    let notRead = 0
    for (const c of [...this.conns]) {
      if (c.closed) continue
      const access = rights.access.get(c.userId)
      if (access === undefined) {
        notRead++
        continue
      }
      const before = c.access
      if (access === 'none') {
        this.closeConn(c, CLOSE.accessLost, 'access lost')
      } else if (this.lock === 'approved') {
        this.setAccess(c, 'read', 'locked')
      } else if (!this.coediting(c.userId)) {
        this.setAccess(c, 'read', 'feature_disabled')
      } else if (access === 'read') {
        this.setAccess(c, 'read', 'role')
      } else if (c.access === 'read' && (c.readReason === 'role' || c.readReason === 'locked' || c.readReason === 'rights_changed' || c.readReason === 'feature_disabled')) {
        this.setAccess(c, 'write', 'granted')
      }
      if (access === 'none' || c.access !== before) {
        this.log.info('Connection rights changed', { event: 'specs.collab.rights_downgraded', user_id: c.userId, from: before, to: access === 'none' ? 'closed' : c.access, reason: c.access === 'read' ? c.readReason : 'granted' })
      }
    }
    return notRead
  }

  /** OPS-16's `specs.coediting` for a person of this room's organisation. */
  private coediting(userId: string): boolean {
    return this.host.coediting?.(this.orgId, userId) ?? true
  }

  /**
   * OPS-16's `specs.coediting` (step 2), every SPECS coeditingCheckMs: the write connections of people it is off for
   * turn read-only (`feature_disabled`). Returns true when a connection it turned read-only may write again (it is on
   * for that person once more): the service then checks the room's rights, which decide.
   */
  checkCoediting(): boolean {
    if (this.closing) return false
    let recheck = false
    for (const c of [...this.conns]) {
      if (c.closed) continue
      const on = this.coediting(c.userId)
      if (!on && c.access === 'write') {
        this.setAccess(c, 'read', 'feature_disabled')
        this.log.info('Connection rights changed', { event: 'specs.collab.rights_downgraded', user_id: c.userId, from: 'write', to: 'read', reason: 'feature_disabled' })
      } else if (on && c.access === 'read' && c.readReason === 'feature_disabled') recheck = true
    }
    return recheck
  }

  /** No connection and nothing else holds the room: it unloads after SPECS roomUnloadMs (a room a server change loaded). */
  releaseIfUnused(): void {
    if (this.conns.size === 0 && this.holds === 0 && !this.closing && !this.unloadTimer) {
      this.unloadTimer = setTimeout(() => void this.unload('idle'), this.host.config.roomUnloadMs)
    }
  }

  /**
   * A server change or a live read uses the room (the service, right after it got the room): the idle unload waits
   * until `release`, so a change is never stored by a room that is unloading meanwhile.
   */
  hold(): void {
    this.holds++
    if (this.unloadTimer) {
      clearTimeout(this.unloadTimer)
      this.unloadTimer = null
    }
  }

  /** The end of `hold`: without connections or other holds, the idle unload is due again. */
  release(): void {
    if (this.holds > 0) this.holds--
    this.releaseIfUnused()
  }

  // ── unload ───────────────────────────────────────────────────────────────

  /**
   * Unloads the room: `idle` and `shutdown` store what is queued first; `locked`, `gone` and `unavailable` drop it.
   * Every connection still open closes with the matching code.
   */
  unload(reason: 'idle' | 'shutdown' | 'locked' | 'gone' | 'unavailable'): Promise<void> {
    if (this.unloadDone) return this.unloadDone
    this.closing = true
    this.unloadDone = (async () => {
      if (this.unloadTimer) clearTimeout(this.unloadTimer)
      clearInterval(this.flushTimer)
      const keep = reason === 'idle' || reason === 'shutdown'
      if (keep) {
        try {
          await this.flush()
          if (this.pending.length > 0) await this.flush()
        } catch {
          // logged by the flush
        }
        // shutdown (step 14): once the edits are stored the clients go (4503) and reconnect to another instance; the
        // Markdown copy and the version follow
        if (reason === 'shutdown') for (const c of [...this.conns]) this.closeConn(c, CLOSE.unavailable, 'shutting down')
        // the last changes get their Markdown and their version before the room goes (a version materializes too)
        if (this.versionDirty) await this.autoVersion()
        else if (this.dirty) await this.materialize()
      }
      this.clearMaterializeTimers()
      this.clearVersionTimers()
      if (this.pending.length > 0) {
        this.host.buffered(-this.pendingBytes)
        this.pending = []
        this.pendingBytes = 0
      }
      const code = reason === 'locked' ? CLOSE.reload : reason === 'gone' ? CLOSE.documentGone : CLOSE.unavailable
      for (const c of [...this.conns]) this.closeConn(c, code, reason)
      this.conns.clear()
      this.awareness.destroy()
      this.doc.destroy()
      this.host.unloaded(this)
    })()
    return this.unloadDone
  }
}
