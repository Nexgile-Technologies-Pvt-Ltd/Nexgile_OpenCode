/** Test helpers of the room tests: connections that keep the document they are sent, storage in memory, a room. */
import { SPECS_COLLAB_MESSAGE } from '@nexgile/platform-client'
import { yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'
import { testConfig, type SpecsCollabConfig } from '../../../config.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { TokenBucket } from '../limits.ts'
import type { DocumentMaterialized, MaterializeOutcome } from '../materialize.ts'
import type { LoadedDocument, StoredAfter, StoredUpdate, StoreResult } from '../persistence.ts'
import { Room, type CollabConnection, type RejectReason, type RoomHost, type RoomStorage } from '../room.ts'
import type { DocumentVersionInput, WrittenVersion } from '../versions.ts'

export const KIND: SpecDocumentKind = 'design'
export const SEED = '# Design\n\nThe first line.\n'
export const ORG = '0a000000-0000-4000-8000-000000000001'
export const DOC = '0d000000-0000-4000-8000-000000000001'
export const PROJECT = '0b000000-0000-4000-8000-000000000001'
export const SPEC = '0c000000-0000-4000-8000-000000000001'

export const md = (doc: Y.Doc) => yjsAdapter.toMarkdown(doc, KIND)
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

export function msg(write: (e: encoding.Encoder) => void): Uint8Array {
  const e = encoding.createEncoder()
  write(e)
  return encoding.toUint8Array(e)
}
export const syncMsg = (kind: number, payload: Uint8Array) => msg((e) => (encoding.writeVarUint(e, SPECS_COLLAB_MESSAGE.sync), encoding.writeVarUint(e, kind), encoding.writeVarUint8Array(e, payload)))
export const awarenessMsg = (update: Uint8Array) => msg((e) => (encoding.writeVarUint(e, SPECS_COLLAB_MESSAGE.awareness), encoding.writeVarUint8Array(e, update)))

/** The update one change of a client document makes. */
export function updateOf(doc: Y.Doc, change: () => void): Uint8Array {
  const out: Uint8Array[] = []
  const on = (u: Uint8Array) => out.push(u)
  doc.on('update', on)
  doc.transact(change)
  doc.off('update', on)
  return Y.mergeUpdates(out)
}

export const appendLine = (doc: Y.Doc, line: string) => updateOf(doc, () => yjsAdapter.applyMarkdown(doc, `${md(doc)}\n${line}\n`, KIND, 'editor'))

/** A connection as socket.ts makes one, recording what it is sent. */
export interface TestConn extends CollabConnection {
  frames: Uint8Array[]
  closedWith: { code: number; reason: string } | null
  /** The client's copy of the document, kept from the frames it was sent. */
  doc: Y.Doc
  accessFrames: string[]
  /** What it was told of the storing: false while the room holds what was written. */
  storedFrames: boolean[]
}

let seq = 0
export function conn(user: string, access: 'write' | 'read' = 'write', guest = false): TestConn {
  const doc = new Y.Doc()
  const c: TestConn = {
    id: ++seq,
    userId: user,
    sessionId: `s-${user}`,
    access,
    readReason: 'role',
    user: { id: user, name: `Person ${user}`, color: '#2563eb', ...(guest ? { guest: true as const } : {}) },
    bucket: new TokenBucket(60, 200, 0),
    lastMessageAt: 0,
    awarenessIds: new Set(),
    closed: false,
    frames: [],
    closedWith: null,
    doc,
    accessFrames: [],
    storedFrames: [],
    send(frame) {
      this.frames.push(frame)
      const d = decoding.createDecoder(frame)
      const type = decoding.readVarUint(d)
      if (type === SPECS_COLLAB_MESSAGE.sync) {
        const kind = decoding.readVarUint(d)
        const payload = decoding.readVarUint8Array(d)
        if (kind !== 0) Y.applyUpdate(doc, payload, 'server')
      } else if (type === SPECS_COLLAB_MESSAGE.access) {
        this.accessFrames.push(`${decoding.readVarString(d)}:${decoding.readVarString(d)}`)
      } else if (type === SPECS_COLLAB_MESSAGE.stored) this.storedFrames.push(decoding.readVarUint(d) === 1)
    },
    close(code, reason) {
      this.closedWith = { code, reason }
    },
  }
  return c
}

/**
 * Storage in memory: what was stored, and switches for a lock, a gone document and a database that fails. Two rooms
 * on one storage are two instances holding the same document (ids are taken in commit order, as the row lock does).
 */
export class MemoryStorage implements RoomStorage {
  rows: Array<StoredUpdate & { id: bigint }> = []
  snapshot: { uptoUpdateId: bigint; state: Uint8Array } | null = null
  nextId = 0n
  reads = 0
  clients: Array<{ clientId: number; userId: string }> = []
  batches = 0
  compactions = 0
  mode: 'ok' | 'locked' | 'gone' | 'fail' = 'ok'
  /** A database that does not answer yet: storing waits for it. */
  waits: Promise<void> | null = null
  /** The Markdown copy: what was written, by whom, and switches for a document over its limit and a failing write. */
  markdown = SEED
  revision = 1
  materialized: Array<{ markdown: string; actorUserId: string | null; program?: string; revision: number }> = []
  materializeMode: 'ok' | 'too_large' | 'fail' | 'gone' = 'ok'
  versions: Array<{ kind: string; revision: number; markdown: string }> = []
  /** `receivedAt` of each stored batch (the fan-out notification's). */
  receivedAt: Array<number | undefined> = []

  async store(
    _org: string,
    _doc: string,
    batch: readonly StoredUpdate[],
    newClients: ReadonlyArray<{ clientId: number; userId: string }>,
    afterId = 0n,
    receivedAt?: number,
  ): Promise<StoreResult> {
    await this.waits
    if (this.mode === 'fail') throw new Error('database unavailable')
    this.receivedAt.push(receivedAt)
    if (this.mode === 'locked' && batch.some((b) => b.source === 'person')) return { stored: false, reason: 'locked' }
    if (this.mode === 'gone') return { stored: false, reason: 'gone' }
    this.batches++
    const remote = this.after(afterId)
    let bytes = 0
    for (const u of batch) {
      this.rows.push({ ...u, id: ++this.nextId })
      bytes += u.update.byteLength
    }
    this.clients.push(...newClients)
    return { stored: true, lastId: this.nextId, count: batch.length, bytes, remote }
  }
  /** What is stored after an id: the snapshot when it covers the id, then the rows after both. */
  after(afterId: bigint): StoredAfter {
    const snapshot = this.snapshot && this.snapshot.uptoUpdateId > afterId ? this.snapshot : null
    const from = snapshot ? snapshot.uptoUpdateId : afterId
    return { snapshot, updates: this.rows.filter((r) => r.id > from).map((r) => ({ id: r.id, update: r.update })) }
  }
  async readAfter(_org: string, _doc: string, afterId: bigint): Promise<StoredAfter> {
    if (this.mode === 'fail') throw new Error('database unavailable')
    this.reads++
    return this.after(afterId)
  }
  /** A compaction (as another instance's): the snapshot of everything, and no rows. */
  compactAll(): void {
    const d = this.stored()
    this.snapshot = { uptoUpdateId: this.nextId, state: Y.encodeStateAsUpdate(d) }
    d.destroy()
    this.rows = []
  }
  async materialize(_org: string, _doc: string, input: { markdown: string; actorUserId: string | null; program?: string | undefined; uptoUpdateId?: bigint }): Promise<MaterializeOutcome> {
    if (this.materializeMode === 'fail') throw new Error('database unavailable')
    if (this.materializeMode === 'gone') return { status: 'gone' }
    if (input.uptoUpdateId !== undefined && input.uptoUpdateId < this.nextId) return { status: 'behind', revision: this.revision }
    if (input.markdown === this.markdown) return { status: 'unchanged', revision: this.revision }
    const sizeBytes = Buffer.byteLength(input.markdown)
    if (this.materializeMode === 'too_large') return { status: 'too_large', revision: this.revision, sizeBytes, maxBytes: sizeBytes - 1 }
    this.markdown = input.markdown
    this.revision++
    this.materialized.push({ markdown: input.markdown, actorUserId: input.actorUserId, ...(input.program ? { program: input.program } : {}), revision: this.revision })
    return { status: 'changed', revision: this.revision, sizeBytes, event: { orgId: ORG, projectId: PROJECT, specId: SPEC, documentId: DOC, kind: KIND, revision: this.revision } }
  }
  /** A version of the stored rows, materialized first (as versions.ts does). */
  async version(org: string, doc: string, v: DocumentVersionInput): Promise<WrittenVersion> {
    const before = this.revision
    const out = await this.materialize(org, doc, { markdown: yjsAdapter.toMarkdown(this.stored(), KIND), actorUserId: v.createdBy ?? null })
    this.versions.push({ kind: v.kind, revision: this.revision, markdown: this.markdown })
    return { versionId: Bun.randomUUIDv7(), revision: this.revision, materialized: out.status === 'changed' && this.revision !== before ? out.event : null, written: true }
  }
  async compact(): Promise<{ compacted: number } | null> {
    this.compactions++
    const n = this.rows.length
    return { compacted: n }
  }
  /** The document as stored: the seed, the snapshot and every stored update. */
  stored(): Y.Doc {
    const d = new Y.Doc()
    Y.applyUpdate(d, seedState)
    if (this.snapshot) Y.applyUpdate(d, this.snapshot.state)
    for (const r of this.rows) Y.applyUpdate(d, r.update)
    return d
  }
}

export const seedState = Y.encodeStateAsUpdate(yjsAdapter.fromMarkdown(SEED, KIND))

export function loaded(over: Partial<LoadedDocument> = {}): LoadedDocument {
  return {
    documentId: DOC,
    projectId: PROJECT,
    specId: SPEC,
    kind: KIND,
    lock: 'none',
    revision: 1,
    snapshot: { uptoUpdateId: 0n, state: seedState },
    updates: [],
    clients: new Map(),
    seeded: true,
    ...over,
  }
}

const rooms: Room[] = []
/** Unloads every room `world` made (each test file calls it in `afterEach`). */
export async function unloadRooms(): Promise<void> {
  for (const r of rooms.splice(0)) await r.unload('gone')
}

/** A room on storage in memory; pass another world's `storage` for a second instance holding the same document. */
export function world(config: Partial<SpecsCollabConfig> = {}, over: Partial<LoadedDocument> = {}, shared?: MemoryStorage) {
  const storage = shared ?? new MemoryStorage()
  const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
  const clock = { now: 1_000_000 }
  let buffered = 0
  const rejected: RejectReason[] = []
  const closes: number[] = []
  const unloaded: Room[] = []
  const revisions: DocumentMaterialized[] = []
  const published: number[][] = []
  const measured = { messages: [] as string[], bytes: 0, applied: [] as number[], propagated: [] as number[] }
  /** People OPS-16's `specs.coediting` is off for. */
  const coeditingOff = new Set<string>()
  const host: RoomHost = {
    storage,
    config: { ...testConfig().specsCollab, groupCommitMs: 5, roomUnloadMs: 20, ...config },
    log: logger,
    now: () => clock.now,
    metrics: {
      rejected: (r) => rejected.push(r),
      closed: (c) => closes.push(c),
      persisted: () => undefined,
      persistFailed: () => undefined,
      message: (t) => measured.messages.push(t),
      updateBytes: (n) => (measured.bytes += n),
      applied: (ms) => measured.applied.push(ms),
      propagated: (ms) => measured.propagated.push(ms),
    },
    buffered: (d) => (buffered += d),
    unloaded: (r) => unloaded.push(r),
    materialized: (e) => revisions.push(e),
    publishAwareness: (_room, ids) => published.push([...ids]),
    coediting: (_orgId, userId) => !coeditingOff.has(userId),
  }
  const room = new Room(host, ORG, loaded(over))
  rooms.push(room)
  /** A connection joined and synced (its step 1 answered), as the provider does it. */
  const join = (c: TestConn) => {
    room.join(c)
    room.receive(c, syncMsg(0, Y.encodeStateVector(c.doc)))
    return c
  }
  return { room, storage, entries, clock, rejected, closes, unloaded, revisions, published, measured, coeditingOff, join, buffered: () => buffered }
}
