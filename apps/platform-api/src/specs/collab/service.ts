/**
 * The co-editing service of one instance (SPC-02): its rooms, the open connections and what watches them.
 *
 * - `expect(orgId, documentId)`: a ticket was given, so the document is loaded while the connection is on its way.
 * - `open(orgId, documentId, conn)`: the room of the document (loaded on first use; a room that is unloading is
 *   waited for, so a new room never misses its last flush), then `room.join(conn)`. Messages that arrive while the
 *   room loads are kept and handed over in order.
 * - Every 5 s: connections silent for SPECS_COLLAB_IDLE_CLOSE_SECONDS close with 4408.
 * - PLT-03's `session_revoked` notification closes every connection of that session with 4401 (within 5 s: the
 *   notification arrives at once; the idle sweep checks nothing here).
 * - `close()`: every room flushes and closes its connections with 4503 (the readiness probe drains first, M4).
 * - `applyServerChange(orgId, documentId, source, mutate)` (step 9): the one way server code changes a live
 *   document. It holds an advisory lock on the document for the change, loads the room on this instance when it is
 *   not loaded, and runs the change there (`Room.applyServer`); instances that hold the document's room see it
 *   through the fan-out. New revisions run the `onDocumentMaterialized` handlers after they commit.
 * - Fan-out (step 6, `fanout.ts`): one listener each for updates, awareness and rights; every 5 s one query per
 *   organisation tells which rooms are behind, and a ping through the listener tells whether it is connected
 *   (`specs_collab_fanout_connected`). After the listener subscribes again every room reads what it missed.
 * - Rights (step 10, `rights.ts`): a project's rights notification checks its rooms' connections within 2 s. People
 *   who join a room while its rights are read are read again at once (`RIGHTS_READS_PER_CHECK` reads at most, then
 *   the check runs again 1 s later).
 */
import { asPlatform, type Db, type OrgTx } from '@nexgile/db'
import { yjsAdapter, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import type * as Y from 'yjs'
import { encodeAwarenessUpdate } from 'y-protocols/awareness'
import { SPECS_COLLAB_CLOSE_CODES } from '@nexgile/platform-client'
import type { SpecsCollabConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import { isStillSignedIn, revokedSession, SESSIONS_LOOK_MS, sessionsThatAreOver } from '../../modules/identity/still-signed-in.ts'
import { SESSION_REVOKED_CHANNEL } from '../../modules/identity/store.ts'
import { MEMBERSHIP_CHANGED_CHANNEL, parseMembershipChange } from '../../modules/orgs/store.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../activity.ts'
import {
  COLLAB_AWARENESS_CHANNEL,
  COLLAB_UPDATES_CHANNEL,
  encodeAwarenessPayload,
  encodeUpdatesPayload,
  FANOUT_POLL_MS,
  newInstanceId,
  parseAwarenessPayload,
  parseUpdatesPayload,
} from './fanout.ts'
import { ConnectionCounts } from './limits.ts'
import { runMaterializedHandlers } from './materialize.ts'
import { latestStoredIds, loadDocument, type LoadedDocument } from './persistence.ts'
import { COLLAB_RIGHTS_CHANNEL, hasToSignInElsewhere, parseRightsPayload, readRoomRights, RIGHTS_SETTLE_MS } from './rights.ts'
import { dbRoomStorage, Room, UnreadableStateError, type CollabConnection, type CollabMetricsSink, type RoomHost, type RoomRights, type RoomStorage, type ServerChangeMutate, type ServerChangeSource } from './room.ts'
import type { DocumentVersionKind } from './versions.ts'

export interface ServerChangeOptions {
  /** Runs in the change's transaction, under its lock, before the change; throwing refuses it. */
  precondition?: (tx: OrgTx) => Promise<void>
  /** Runs right before the change, in a transaction of its own: a version it writes holds exactly what the change replaces. Throwing refuses the change. */
  before?: () => Promise<void>
}

/** The document id of the listener's ping (no document has it). */
const PING_DOCUMENT = '00000000-0000-4000-8000-000000000000'
/** Awareness changes of a room are gathered this long before one notification goes out. */
const AWARENESS_GATHER_MS = 30
/** Shutdown (step 14): every socket is closed with 4503 by then, stored or not (the clients hold their edits). */
export const SHUTDOWN_CLOSE_MS = 8000
/**
 * Reads of rights in a row (step 10): of one room in one check, while people keep joining it during the read, and of one
 * person who comes in, while rights keep changing during the read.
 */
export const RIGHTS_READS_PER_CHECK = 3

/**
 * Server changes of different documents that run at once in this process. Each holds a transaction (the document's
 * lock) and, while its room stores and writes the Markdown copy, a second connection: a cap well under the pool's size
 * (DATABASE_POOL_MAX, 20 by default) keeps those second connections free.
 */
export const SERVER_CHANGE_CONCURRENCY = 8

const CLOSE = SPECS_COLLAB_CLOSE_CODES

export interface CollabServiceDeps {
  db: Db
  config: SpecsCollabConfig
  /** The audit sink of `specs.document.changed` (the activity row of a new revision). */
  events: SpecsEventContext
  logger: Logger
  /** Where rooms store (the database by default; unit tests pass one in memory). */
  storage?: RoomStorage
  /** What a new room loads (the database by default; unit tests pass one in memory). */
  load?: (orgId: string, documentId: string) => Promise<LoadedDocument | null>
  /** Server changes of different documents at once (SERVER_CHANGE_CONCURRENCY by default; tests pass others). */
  serverChangeConcurrency?: number
  /** The rights of a room's people (the database by default). */
  rights?: (orgId: string, documentId: string, userIds: readonly string[]) => Promise<RoomRights>
  /** Whether the session a ticket was given to is still signed in (the database by default). */
  signedIn?: (userId: string, sessionId: string) => Promise<boolean>
  /** Whether they have to sign in through the organisation's provider now, and did not (the database by default). */
  hasToSignIn?: (orgId: string, userId: string, sessionId: string) => Promise<boolean>
  /** The newest stored id of each document (the fan-out poll; the database by default). */
  latestIds?: (orgId: string, documentIds: readonly string[]) => Promise<Map<string, bigint>>
  /** OPS-16's `specs.coediting` for a person of an organisation (step 2); always on without it. */
  coediting?: (orgId: string, userId: string) => boolean
  now?: () => number
  metrics?: Partial<CollabMetricsSink> & {
    connections?(n: number): void
    rooms?(n: number): void
    /** Notification received → its updates applied in the room. */
    fanoutLatency?(ms: number): void
    fanoutConnected?(up: boolean): void
    bufferedBytes?(n: number): void
    /** A room wrote a version (SPC-06's `specs_versions_written_total{kind}`). */
    versionWritten?(kind: DocumentVersionKind): void
  }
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
  private readonly coeditingTimer: ReturnType<typeof setInterval>
  private readonly sessionsTimer: ReturnType<typeof setInterval>
  private poll: ReturnType<typeof setInterval> | null = null
  private readonly unlisten: Array<() => Promise<void>> = []
  private readonly listenRetries = new Set<ReturnType<typeof setTimeout>>()
  private closed = false
  private closeRun: Promise<void> | null = null
  /** The last queued server change of each document (`orgId:documentId`), so the next waits without a connection. */
  private readonly serverChangeTails = new Map<string, Promise<void>>()
  private serverChangesRunning = 0
  private readonly serverChangeWaiters: Array<() => void> = []
  private readonly log: Logger
  /** This process in the fan-out notifications. */
  readonly instanceId = newInstanceId()
  private lastPingAt = 0
  private fanoutUp: boolean | null = null
  private subscriptions = 0
  private readonly rightsDue = new Map<string, ReturnType<typeof setTimeout>>()
  /** Counts the rights notifications, so that who comes in knows whether one arrived since their rights were read. */
  private rightsSeen = 0
  private rightsSubscriptions = 0
  private readonly awarenessDue = new Map<Room, Set<number>>()
  private awarenessTimer: ReturnType<typeof setTimeout> | null = null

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
      message: (type) => m.message?.(type),
      updateBytes: (n) => m.updateBytes?.(n),
      applied: (ms) => m.applied?.(ms),
      propagated: (ms) => m.propagated?.(ms),
    }
    this.host = {
      storage: deps.storage ?? dbRoomStorage(deps.db, deps.events, deps.config.maxDocumentBytes, this.instanceId, deps.metrics?.versionWritten),
      config: deps.config,
      log: deps.logger,
      now: () => this.now(),
      metrics: sink,
      buffered: (delta) => {
        if (delta !== 0) {
          this.bufferedBytes += delta
          m.bufferedBytes?.(this.bufferedBytes)
        }
        return this.bufferedBytes
      },
      unloaded: (room) => this.roomUnloaded(room),
      materialized: (e) => void runMaterializedHandlers(e, this.log),
      publishAwareness: (room, ids) => this.queueAwareness(room, ids),
      ...(deps.coediting ? { coediting: deps.coediting } : {}),
    }
    this.sweep = setInterval(() => this.closeIdle(), 5000)
    this.coeditingTimer = setInterval(() => void this.checkCoediting(), deps.config.coeditingCheckMs)
    this.sessionsTimer = setInterval(() => void this.closeRunOut(), SESSIONS_LOOK_MS)
  }

  now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /**
   * Listens for revoked sessions, other instances' updates and awareness, and rights changes (call once at startup).
   * A channel the database refuses to LISTEN on is logged and tried again every 30 s: startup never fails on it, and
   * the 5 s poll keeps rooms current meanwhile.
   */
  async start(): Promise<void> {
    await Promise.all([
      this.listenTo(SESSION_REVOKED_CHANNEL, (payload) => {
        const sessionId = revokedSession(payload)
        if (sessionId !== null) this.closeSession(sessionId)
      }),
      this.listenTo(MEMBERSHIP_CHANGED_CHANNEL, (payload) => {
        const of = parseMembershipChange(payload)
        if (of?.userId) void this.lookAtSignIns(of.orgId, of.userId)
        // the whole organisation was suspended, deleted, or its own key taken away
        else if (of) this.rightsChanged(`org:${of.orgId}`)
      }),
      this.listenTo(COLLAB_UPDATES_CHANNEL, (payload) => this.onUpdatesNotification(payload), () => this.onFanoutSubscribed()),
      this.listenTo(COLLAB_AWARENESS_CHANNEL, (payload) => this.onAwarenessNotification(payload)),
      this.listenTo(COLLAB_RIGHTS_CHANNEL, (payload) => {
        const scope = parseRightsPayload(payload)
        if (scope) this.rightsChanged('projectId' in scope ? scope.projectId : `org:${scope.orgId}`)
      }, () => void this.onRightsSubscribed()),
    ])
    this.lastPingAt = this.now()
    this.poll ??= setInterval(() => void this.pollRooms(), FANOUT_POLL_MS)
  }

  private async listenTo(channel: string, onPayload: (payload: string) => void, onListen?: () => void): Promise<void> {
    try {
      const sub = await this.deps.db.listen(channel, onPayload, onListen ? { onListen } : {})
      if (this.closed) await sub.unlisten().catch(() => undefined)
      else this.unlisten.push(() => sub.unlisten())
    } catch (err) {
      this.log.warn('A co-editing notification channel is not watched yet: LISTEN failed (tried again in 30 s)', {
        event: 'specs.collab.listen_failed',
        channel,
        error_message: err instanceof Error ? err.message.slice(0, 300) : 'error',
      })
      if (this.closed) return
      const retry = setTimeout(() => {
        this.listenRetries.delete(retry)
        if (!this.closed) void this.listenTo(channel, onPayload, onListen)
      }, 30_000)
      this.listenRetries.add(retry)
    }
  }

  // ── fan-out ──────────────────────────────────────────────────────────────

  private onFanoutSubscribed(): void {
    this.subscriptions++
    this.lastPingAt = this.now()
    this.setFanoutUp(true)
    if (this.subscriptions === 1) return
    // the listener reconnected: notifications may have been lost meanwhile
    this.log.info('Fan-out listener subscribed again', { event: 'specs.collab.fanout_reconnected', rooms: this.rooms.size })
    for (const p of this.rooms.values()) void p.then((room) => room?.catchUp()).catch(() => undefined)
  }

  /** The listener reconnected: a change of rights may have been lost meanwhile, so every open room is checked (step 10). */
  private async onRightsSubscribed(): Promise<void> {
    if (++this.rightsSubscriptions === 1) return
    this.rightsSeen++
    for (const p of [...this.rooms.values()]) {
      const room = await p.catch(() => null)
      if (room && !room.closing) this.checkSoon(room.projectId)
    }
    await this.lookAtSessions()
  }

  /** The same for who signed out meanwhile, or has to sign in through the organisation by now: one after the other, each session once. */
  private async lookAtSessions(): Promise<void> {
    const asked = new Map<string, { code: number; reason: string } | null>()
    for (const [conn, { orgId }] of [...this.attached]) {
      if (conn.closed) continue
      const key = `${orgId}:${conn.sessionId}`
      try {
        if (!asked.has(key)) {
          const over = !(await this.isSignedIn(conn)) ? { code: CLOSE.ticket, reason: 'session ended' } : (await this.hasToSignIn(orgId, conn)) ? { code: CLOSE.accessLost, reason: 'sso_required' } : null
          asked.set(key, over)
        }
        const over = asked.get(key)
        if (over) this.closeLoose(conn, over.code, over.reason)
      } catch (err) {
        this.log.warn('Whether the session of an open connection goes on could not be read', { event: 'specs.collab.session_check_failed', org_id: orgId, user_id: conn.userId, err })
      }
    }
  }

  private setFanoutUp(up: boolean): void {
    if (this.fanoutUp === up) return
    this.fanoutUp = up
    this.deps.metrics?.fanoutConnected?.(up)
    if (!up) this.log.warn('Fan-out listener silent: rooms read other instances every 5 s', { event: 'specs.collab.fanout_disconnected' })
  }

  private onUpdatesNotification(payload: string): void {
    const n = parseUpdatesPayload(payload)
    if (!n) return
    if (n.documentId === PING_DOCUMENT) {
      if (n.instanceId === this.instanceId) {
        this.lastPingAt = this.now()
        this.setFanoutUp(true)
      }
      return
    }
    if (n.instanceId === this.instanceId) return
    const loading = this.rooms.get(n.documentId)
    if (!loading) return
    const received = performance.now()
    void loading
      .then(async (room) => {
        if (!room || room.closing || room.lastStoredId >= n.lastId) return
        await room.catchUp()
        this.deps.metrics?.fanoutLatency?.(performance.now() - received)
        // receipt on the other instance to the send on this one's connections (wall clocks of two hosts)
        if (n.receivedAt !== null && room.conns.size > 0) this.deps.metrics?.propagated?.(Math.max(0, Date.now() - n.receivedAt))
      })
      .catch(() => undefined)
  }

  /** Every 5 s: rooms behind what is stored read it (lost notifications), and the listener is pinged. */
  async pollRooms(): Promise<void> {
    if (this.closed) return
    void this.deps.db.notify(COLLAB_UPDATES_CHANNEL, encodeUpdatesPayload(PING_DOCUMENT, 1n, this.instanceId)).catch(() => undefined)
    if (this.now() - this.lastPingAt > 2.5 * FANOUT_POLL_MS) this.setFanoutUp(false)
    const byOrg = new Map<string, Room[]>()
    for (const p of [...this.rooms.values()]) {
      const room = await p.catch(() => null)
      if (!room || room.closing) continue
      byOrg.set(room.orgId, [...(byOrg.get(room.orgId) ?? []), room])
    }
    const latest = this.deps.latestIds ?? ((orgId, ids) => latestStoredIds(this.deps.db, orgId, ids))
    for (const [orgId, rooms] of byOrg) {
      try {
        const ids = await latest(orgId, rooms.map((r) => r.documentId))
        for (const room of rooms) if ((ids.get(room.documentId) ?? 0n) > room.lastStoredId) void room.catchUp()
      } catch (err) {
        this.log.warn('Fan-out poll failed', { event: 'specs.collab.fanout_poll_failed', err })
      }
    }
  }

  private queueAwareness(room: Room, changed: readonly number[]): void {
    // encoded together after a short gather (a cursor moves many times a second)
    const ids = this.awarenessDue.get(room) ?? new Set<number>()
    for (const id of changed) ids.add(id)
    this.awarenessDue.set(room, ids)
    this.awarenessTimer ??= setTimeout(() => this.flushAwareness(), AWARENESS_GATHER_MS)
  }

  private flushAwareness(): void {
    this.awarenessTimer = null
    const due = [...this.awarenessDue]
    this.awarenessDue.clear()
    for (const [room, ids] of due) {
      if (room.closing || ids.size === 0) continue
      const all = encodeAwarenessPayload(room.documentId, this.instanceId, encodeAwarenessUpdate(room.awareness, [...ids]))
      const payloads = all ? [all] : [...ids].map((id) => encodeAwarenessPayload(room.documentId, this.instanceId, encodeAwarenessUpdate(room.awareness, [id])))
      for (const payload of payloads) if (payload) void this.deps.db.notify(COLLAB_AWARENESS_CHANNEL, payload).catch(() => undefined)
    }
  }

  private onAwarenessNotification(payload: string): void {
    const n = parseAwarenessPayload(payload)
    if (!n || n.instanceId === this.instanceId) return
    void this.rooms
      .get(n.documentId)
      ?.then((room) => room?.applyRemoteAwareness(n.update))
      .catch(() => undefined)
  }

  // ── rights ───────────────────────────────────────────────────────────────

  /**
   * A rights notification of a project (or `org:<id>`, every project of an organisation): its rooms check their
   * connections once the notifications settle.
   */
  rightsChanged(scope: string): void {
    this.rightsSeen++
    this.checkSoon(scope)
  }

  private checkSoon(scope: string): void {
    if (this.closed || this.rightsDue.has(scope)) return
    this.rightsDue.set(
      scope,
      setTimeout(() => {
        this.rightsDue.delete(scope)
        void this.checkRights(scope)
      }, RIGHTS_SETTLE_MS),
    )
  }

  /** Checks the connections of a project's rooms, or of an organisation's (`org:<id>`) (step 10). */
  async checkRights(scope: string): Promise<void> {
    const orgId = scope.startsWith('org:') ? scope.slice(4) : null
    for (const p of [...this.rooms.values()]) {
      const room = await p.catch(() => null)
      if (!room || room.closing || (orgId ? room.orgId !== orgId : room.projectId !== scope)) continue
      // once more shortly when it failed
      if (!(await this.checkRoomRights(room))) setTimeout(() => this.checkSoon(scope), 1000)
    }
  }

  /**
   * The rights of one room's connections, read and applied; false when they could not be read. A person who joined
   * while they were read is not in what was read, so the rights are read again for them (the people connected then).
   */
  private async checkRoomRights(room: Room): Promise<boolean> {
    try {
      for (let read = 0; read < RIGHTS_READS_PER_CHECK; read++) {
        const { check, userIds } = room.beginRightsCheck()
        if (room.applyRights(await this.readRights(room.orgId, room.documentId, userIds), check) === 0) return true
      }
      // people kept joining while the rights were read: the caller checks again shortly
      return false
    } catch (err) {
      this.log.warn('Rights of open connections not checked', { event: 'specs.collab.rights_check_failed', document_id: room.documentId, err })
      return false
    }
  }

  private readRights(orgId: string, documentId: string, userIds: readonly string[]): Promise<RoomRights> {
    return this.deps.rights ? this.deps.rights(orgId, documentId, userIds) : readRoomRights(this.deps.db, orgId, documentId, userIds)
  }

  /**
   * OPS-16's `specs.coediting` (step 2), every SPECS coeditingCheckMs: write connections turn read-only where it is
   * off (with the flag service's 10 s read, within 30 s of the change); where it is on again, the room's rights decide
   * who writes again.
   */
  async checkCoediting(): Promise<void> {
    if (this.closed || !this.deps.coediting) return
    for (const p of [...this.rooms.values()]) {
      const room = await p.catch(() => null)
      if (room?.checkCoediting()) await this.checkRoomRights(room)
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

  /**
   * Attaches a connection (already counted by `counts.reserve`) to its document's room, with what its person may do now:
   * the ticket is up to a minute old, and they may have been taken out of the project, given another role or signed out
   * since (step 10).
   */
  open(orgId: string, documentId: string, conn: CollabConnection): void {
    const entry: Attached = { room: null, early: [], orgId, documentId }
    this.attached.set(conn, entry)
    this.reportCounts()
    if (this.closed) {
      this.closeLoose(conn, CLOSE.unavailable, 'shutting down')
      return
    }
    this.enter(entry, conn).catch((err: unknown) => {
      if (err instanceof UnreadableStateError) {
        // a stored state Yjs cannot read: a retry gets the same answer, so the client stops and says so
        this.log.error('Room could not be loaded: its stored state cannot be read', { event: 'specs.collab.state_unreadable', document_id: documentId, err })
        this.closeLoose(conn, CLOSE.unreadable, 'stored state unreadable')
        return
      }
      this.log.warn('Room could not be loaded', { event: 'specs.collab.load_failed', document_id: documentId, err })
      this.closeLoose(conn, CLOSE.unavailable, 'database unavailable')
    })
  }

  private async enter(entry: Attached, conn: CollabConnection): Promise<void> {
    const { orgId, documentId } = entry
    const read = async () => ({ seen: this.rightsSeen, rights: await this.readRights(orgId, documentId, [conn.userId]) })
    const loading = this.roomFor(orgId, documentId)
    try {
      // `open` attached the connection already, so a session that ends from here on closes it (`closeSession`)
      const [room, signedIn, hasToSignIn, first] = await Promise.all([loading, this.isSignedIn(conn), this.hasToSignIn(orgId, conn), read()])
      let now = first
      // rights that changed while they were read, or while the document was loaded: a check of the room does not know this
      // connection yet, so they are read again. Between the last look at `rightsSeen` and `join` nothing else runs
      for (let reads = 1; now.seen !== this.rightsSeen && reads < RIGHTS_READS_PER_CHECK; reads++) now = await read()
      if (conn.closed || !this.attached.has(conn)) return
      if (!signedIn) return this.closeLoose(conn, CLOSE.ticket, 'session ended')
      if (hasToSignIn) return this.closeLoose(conn, CLOSE.accessLost, 'sso_required')
      if (!room || now.rights.gone) return this.closeLoose(conn, CLOSE.documentGone, 'document gone')
      const access = now.rights.access.get(conn.userId) ?? 'none'
      if (access !== conn.access) {
        this.log.info('Connection rights changed', { event: 'specs.collab.rights_downgraded', document_id: documentId, user_id: conn.userId, from: conn.access, to: access === 'none' ? 'closed' : access, reason: 'since_ticket' })
      }
      if (access === 'none') return this.closeLoose(conn, CLOSE.accessLost, 'access lost')
      if (room.closing) return this.closeLoose(conn, CLOSE.unavailable, 'room closing')
      conn.access = access
      entry.room = room
      room.join(conn)
      for (const data of entry.early.splice(0)) room.receive(conn, data)
      // they changed all the time: the room is checked with this connection in it
      if (now.seen !== this.rightsSeen) this.checkSoon(room.projectId)
    } finally {
      // a document that was loaded for somebody who may not come in does not stay loaded
      void loading.then((room) => room?.releaseIfUnused(), () => undefined)
    }
  }

  private isSignedIn(conn: CollabConnection): Promise<boolean> {
    return this.deps.signedIn ? this.deps.signedIn(conn.userId, conn.sessionId) : isStillSignedIn(this.deps.db, conn.userId, conn.sessionId)
  }

  /** Whether they have to sign in through the organisation's provider by now, and did not (LST-3). */
  private hasToSignIn(orgId: string, { sessionId, userId }: CollabConnection): Promise<boolean> {
    return this.deps.hasToSignIn ? this.deps.hasToSignIn(orgId, userId, sessionId) : hasToSignInElsewhere(this.deps.db, orgId, userId, sessionId)
  }

  /**
   * Somebody was given a ticket for this document, so their connection comes next: the document is loaded meanwhile (0.4 s for
   * one of 512 KB that nobody opened before), and the text goes out as soon as they connect. Without a connection the room
   * unloads like any other that nobody uses. A load that fails is not reported here: the connection tries again and says so.
   */
  expect(orgId: string, documentId: string): void {
    if (this.closed || this.rooms.has(documentId)) return
    void this.roomFor(orgId, documentId).then(
      (room) => room?.releaseIfUnused(),
      () => undefined,
    )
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

  /** Closes the connections whose session ran into one of its limits since. */
  async closeRunOut(): Promise<void> {
    try {
      for (const id of await sessionsThatAreOver(this.deps.db, [...this.attached.keys()].map(({ sessionId }) => sessionId), new Date(this.now()))) this.closeSession(id)
    } catch (err) {
      this.log.warn('Whether the sessions of open connections go on could not be read', { event: 'specs.collab.session_check_failed', err })
    }
  }

  /** Something about this member changed: who has to sign in through the organisation's provider now writes no further here (LST-3). */
  private async lookAtSignIns(orgId: string, userId: string): Promise<void> {
    const theirs = [...this.attached].filter(([conn, entry]) => conn.userId === userId && entry.orgId === orgId).map(([conn]) => conn)
    const asked = new Map<string, Promise<boolean>>()
    for (const conn of theirs) {
      const { sessionId } = conn
      if (!asked.has(sessionId)) asked.set(sessionId, this.hasToSignIn(orgId, conn))
      try {
        if (await asked.get(sessionId)) this.closeLoose(conn, CLOSE.accessLost, 'sso_required')
      } catch (err) {
        this.log.warn('Whether somebody has to sign in at the organisation could not be read', { event: 'specs.collab.sso_check_failed', org_id: orgId, user_id: userId, err })
      }
    }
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
    const load = this.deps.load ?? ((o: string, d: string) => asPlatform(() => loadDocument(this.deps.db, o, d)))
    const loading = load(orgId, documentId).then((loaded) => (loaded ? new Room(this.host, orgId, loaded) : null))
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
   * `options.precondition` runs in the change's transaction once its lock is held, before the room is touched: what
   * it throws refuses the change (SPC-06 checks that a restore's revision is still the document's).
   */
  async applyServerChange(orgId: string, documentId: string, source: ServerChangeSource, mutate: ServerChangeMutate, options: ServerChangeOptions = {}): Promise<{ revision: number }> {
    if (this.closed) throw new ApiError('unavailable', 'The co-editing service is shutting down.')
    // One change of a document at a time in this process, and at most SERVER_CHANGE_CONCURRENCY of all documents, queued
    // before a connection is taken. Waiting on the document's lock with a connection each, 20 changes of one document
    // (an agent's suggestions, a bulk accept) held the whole pool while the change that had the lock waited for a
    // second connection to store: every request then waited 5 s for the pool and some answered 503.
    const key = `${orgId}:${documentId}`
    const previous = this.serverChangeTails.get(key) ?? Promise.resolve()
    let finished!: () => void
    const mine = new Promise<void>((resolve) => (finished = resolve))
    const tail = previous.then(() => mine)
    this.serverChangeTails.set(key, tail)
    try {
      await previous
      await this.serverChangeSlot()
      try {
        return await this.applyServerChangeNow(orgId, documentId, source, mutate, options)
      } finally {
        this.releaseServerChangeSlot()
      }
    } finally {
      finished()
      if (this.serverChangeTails.get(key) === tail) this.serverChangeTails.delete(key)
    }
  }

  /** Waits for one of the SERVER_CHANGE_CONCURRENCY places of server changes. */
  private async serverChangeSlot(): Promise<void> {
    if (this.serverChangesRunning < (this.deps.serverChangeConcurrency ?? SERVER_CHANGE_CONCURRENCY)) {
      this.serverChangesRunning++
      return
    }
    // the change that ends hands its place over (the count stays)
    await new Promise<void>((resolve) => this.serverChangeWaiters.push(resolve))
  }

  private releaseServerChangeSlot(): void {
    const next = this.serverChangeWaiters.shift()
    if (next) next()
    else this.serverChangesRunning--
  }

  private async applyServerChangeNow(orgId: string, documentId: string, source: ServerChangeSource, mutate: ServerChangeMutate, options: ServerChangeOptions): Promise<{ revision: number }> {
    if (this.closed) throw new ApiError('unavailable', 'The co-editing service is shutting down.')
    return this.deps.db.withOrg(
      orgId,
      async (tx) => {
        // one server change of a document at a time, across instances (released when this transaction ends)
        await tx.named('specs.collab.server_change.lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.collab.server-change:${documentId}`}, 0))`
        await options.precondition?.(tx)
        const room = await this.roomFor(orgId, documentId)
        if (!room) throw new ApiError('not_found', 'The document does not exist.')
        // no idle unload while the change runs (a room without connections would otherwise unload under it)
        room.hold()
        try {
          const out = await room.applyServer(source, mutate, options.before)
          this.log.info('Server change applied', { event: 'specs.collab.server_change', document_id: documentId, kind: source.kind, changed: out.changed, revision: out.revision })
          return { revision: out.revision }
        } finally {
          room.release()
        }
      },
      { name: 'specs.collab.server_change', privateAreas: 'platform' },
    )
  }

  /**
   * Reads a live document as this instance holds it, without changing it (SPC-04 reads its suggestion marks after a
   * materialization). Loads the room when it is not loaded; resolves with what `read` returns, or null when the
   * document is gone.
   */
  async readLiveDocument<T>(orgId: string, documentId: string, read: (ctx: { doc: Y.Doc; adapter: CollabDocAdapter; kind: SpecDocumentKind }) => T): Promise<T | null> {
    if (this.closed) throw new ApiError('unavailable', 'The co-editing service is shutting down.')
    const room = await this.roomFor(orgId, documentId)
    if (!room) return null
    room.hold()
    try {
      return read({ doc: room.doc, adapter: yjsAdapter, kind: room.kind })
    } finally {
      room.release()
    }
  }

  /**
   * Has the Markdown copy of a document hold everything that is stored of it (`jobs.ts`: its room ended before it wrote
   * the copy). `kept`: the copy held it already.
   */
  async writeCopy(orgId: string, documentId: string): Promise<'written' | 'kept' | 'gone' | 'failed'> {
    if (this.closed) throw new ApiError('unavailable', 'The co-editing service is shutting down.')
    const room = await this.roomFor(orgId, documentId)
    if (!room) return 'gone'
    room.hold()
    try {
      const before = room.revision
      const after = await room.materialize()
      if (after === null) return room.closing ? 'gone' : 'failed'
      return after > before ? 'written' : 'kept'
    } finally {
      room.release()
    }
  }

  private reportCounts(): void {
    this.deps.metrics?.connections?.(this.attached.size)
    this.deps.metrics?.rooms?.(this.rooms.size)
  }

  /** Whether this service is open and stores its documents in `db`. */
  serves(db: Db): boolean {
    return !this.closed && this.deps.db === db
  }

  /** Stores what every room holds and closes every connection with 4503. */
  /**
   * Shutdown (step 14; main.ts calls it as soon as SIGTERM drains the instance): no new connection, every room
   * stores what it holds and closes its sockets with 4503, then writes its Markdown copy and version. Sockets still
   * open after SHUTDOWN_CLOSE_MS (the database is slow or down) close with 4503 anyway. Repeated calls share one run.
   */
  close(): Promise<void> {
    this.closeRun ??= this.closeOnce()
    return this.closeRun
  }

  private async closeOnce(): Promise<void> {
    this.closed = true
    const started = performance.now()
    clearInterval(this.sweep)
    clearInterval(this.coeditingTimer)
    clearInterval(this.sessionsTimer)
    if (this.poll) clearInterval(this.poll)
    for (const t of this.listenRetries) clearTimeout(t)
    this.listenRetries.clear()
    for (const t of this.rightsDue.values()) clearTimeout(t)
    this.rightsDue.clear()
    if (this.awarenessTimer) clearTimeout(this.awarenessTimer)
    const unlistened = Promise.all(this.unlisten.splice(0).map((u) => u().catch(() => undefined)))
    const rooms = await Promise.all([...this.rooms.values()].map((p) => p.catch(() => null)))
    const unloaded = Promise.all(rooms.map((r) => r?.unload('shutdown').catch(() => undefined)))
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = await Promise.race([unloaded.then(() => false), new Promise<boolean>((r) => (timer = setTimeout(() => r(true), SHUTDOWN_CLOSE_MS)))])
    clearTimeout(timer)
    const open = this.attached.size
    for (const conn of [...this.attached.keys()]) this.closeLoose(conn, CLOSE.unavailable, 'shutting down')
    this.log.info('Co-editing service stopped', {
      event: 'specs.collab.shutdown',
      rooms: rooms.filter(Boolean).length,
      closed_late: late ? open : 0,
      duration_ms: Math.round(performance.now() - started),
    })
    if (!late) await unlistened
  }
}

let active: CollabService | null = null

/** The co-editing service of this process (main.ts sets it on the api role; null elsewhere). */
export function setActiveCollabService(service: CollabService | null): void {
  active = service
}

/**
 * This process's co-editing service when it is open and on `db`, otherwise null (SPC-10's standalone generation starts
 * one of its own then; in tests each file has its own database and a closed service may still be the active one).
 */
export function activeCollabService(db: Db): CollabService | null {
  return active?.serves(db) ? active : null
}

/**
 * SPC-02 step 9 for other modules: changes a live document through this process's co-editing service (the api and
 * worker roles start one; the fan-out carries the change to the instances whose people have it open). Throws 503
 * `unavailable` in a process without one.
 */
export function applyServerChange(orgId: string, documentId: string, source: ServerChangeSource, mutate: ServerChangeMutate, options?: ServerChangeOptions): Promise<{ revision: number }> {
  if (!active) return Promise.reject(new ApiError('unavailable', 'Live documents cannot be changed from this process.'))
  return active.applyServerChange(orgId, documentId, source, mutate, options)
}

/** `CollabService.expect` of this process's co-editing service; nothing in a process without one. */
export function expectDocument(orgId: string, documentId: string): void {
  active?.expect(orgId, documentId)
}

/** `CollabService.readLiveDocument` of this process's co-editing service; 503 `unavailable` in a process without one. */
export function readLiveDocument<T>(orgId: string, documentId: string, read: (ctx: { doc: Y.Doc; adapter: CollabDocAdapter; kind: SpecDocumentKind }) => T): Promise<T | null> {
  if (!active) return Promise.reject(new ApiError('unavailable', 'Live documents cannot be read from this process.'))
  return active.readLiveDocument(orgId, documentId, read)
}
