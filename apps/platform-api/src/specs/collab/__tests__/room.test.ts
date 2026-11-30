/**
 * SPC-02 M1: a document room with storage in memory (the database side is collab.integration.ts): two writers,
 * read connections, the schema check, the state limit, awareness identities, group commits, a lock, a gone
 * document, a database that cannot be written, unload and compaction. Also the frames of protocol.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { SPECS_COLLAB_CLOSE_CODES as CLOSE, SPECS_COLLAB_MESSAGE } from '@nexgile/platform-client'
import { SPEC_COLLAB_FIELD, yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { testConfig, type SpecsCollabConfig } from '../../../config.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { TokenBucket } from '../limits.ts'
import type { LoadedDocument, StoredUpdate, StoreResult } from '../persistence.ts'
import { clientIdsOf, decodeAwareness, decodeClientMessage, encodeAccess, isEmptyUpdate, MAX_AWARENESS_STATE_BYTES } from '../protocol.ts'
import { Room, type CollabConnection, type RejectReason, type RoomHost, type RoomStorage } from '../room.ts'

const KIND: SpecDocumentKind = 'design'
const SEED = '# Design\n\nThe first line.\n'
const ORG = '0a000000-0000-4000-8000-000000000001'
const DOC = '0d000000-0000-4000-8000-000000000001'

const md = (doc: Y.Doc) => yjsAdapter.toMarkdown(doc, KIND)
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

function msg(write: (e: encoding.Encoder) => void): Uint8Array {
  const e = encoding.createEncoder()
  write(e)
  return encoding.toUint8Array(e)
}
const syncMsg = (kind: number, payload: Uint8Array) => msg((e) => (encoding.writeVarUint(e, SPECS_COLLAB_MESSAGE.sync), encoding.writeVarUint(e, kind), encoding.writeVarUint8Array(e, payload)))
const awarenessMsg = (update: Uint8Array) => msg((e) => (encoding.writeVarUint(e, SPECS_COLLAB_MESSAGE.awareness), encoding.writeVarUint8Array(e, update)))

/** The update one change of a client document makes. */
function updateOf(doc: Y.Doc, change: () => void): Uint8Array {
  const out: Uint8Array[] = []
  const on = (u: Uint8Array) => out.push(u)
  doc.on('update', on)
  doc.transact(change)
  doc.off('update', on)
  return Y.mergeUpdates(out)
}

const appendLine = (doc: Y.Doc, line: string) => updateOf(doc, () => yjsAdapter.applyMarkdown(doc, `${md(doc)}\n${line}\n`, KIND, 'editor'))

/** A connection as socket.ts makes one, recording what it is sent. */
interface TestConn extends CollabConnection {
  frames: Uint8Array[]
  closedWith: { code: number; reason: string } | null
  /** The client's copy of the document, kept from the frames it was sent. */
  doc: Y.Doc
  accessFrames: string[]
}

let seq = 0
function conn(user: string, access: 'write' | 'read' = 'write'): TestConn {
  const doc = new Y.Doc()
  const c: TestConn = {
    id: ++seq,
    userId: user,
    sessionId: `s-${user}`,
    access,
    readReason: 'role',
    user: { id: user, name: `Person ${user}`, color: '#2563eb' },
    bucket: new TokenBucket(60, 200, 0),
    lastMessageAt: 0,
    awarenessIds: new Set(),
    closed: false,
    frames: [],
    closedWith: null,
    doc,
    accessFrames: [],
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
      }
    },
    close(code, reason) {
      this.closedWith = { code, reason }
    },
  }
  return c
}

/** Storage in memory: what was stored, and switches for a lock, a gone document and a database that fails. */
class MemoryStorage implements RoomStorage {
  rows: Array<StoredUpdate & { id: bigint }> = []
  clients: Array<{ clientId: number; userId: string }> = []
  batches = 0
  compactions = 0
  mode: 'ok' | 'locked' | 'gone' | 'fail' = 'ok'
  async store(_org: string, _doc: string, batch: readonly StoredUpdate[], newClients: ReadonlyArray<{ clientId: number; userId: string }>): Promise<StoreResult> {
    if (this.mode === 'fail') throw new Error('database unavailable')
    if (this.mode === 'locked' && batch.some((b) => b.source === 'person')) return { stored: false, reason: 'locked' }
    if (this.mode === 'gone') return { stored: false, reason: 'gone' }
    this.batches++
    let bytes = 0
    for (const u of batch) {
      this.rows.push({ ...u, id: BigInt(this.rows.length + 1) })
      bytes += u.update.byteLength
    }
    this.clients.push(...newClients)
    return { stored: true, lastId: BigInt(this.rows.length), count: batch.length, bytes }
  }
  async compact(): Promise<{ compacted: number } | null> {
    this.compactions++
    const n = this.rows.length
    return { compacted: n }
  }
  /** The document as stored: the seed and every stored update. */
  stored(): Y.Doc {
    const d = new Y.Doc()
    Y.applyUpdate(d, seedState)
    for (const r of this.rows) Y.applyUpdate(d, r.update)
    return d
  }
}

const seedState = Y.encodeStateAsUpdate(yjsAdapter.fromMarkdown(SEED, KIND))

function loaded(over: Partial<LoadedDocument> = {}): LoadedDocument {
  return {
    documentId: DOC,
    projectId: '0b000000-0000-4000-8000-000000000001',
    specId: '0c000000-0000-4000-8000-000000000001',
    kind: KIND,
    lock: 'none',
    snapshot: { uptoUpdateId: 0n, state: seedState },
    updates: [],
    clients: new Map(),
    seeded: true,
    ...over,
  }
}

const rooms: Room[] = []
afterEach(async () => {
  for (const r of rooms.splice(0)) await r.unload('gone')
})

function world(config: Partial<SpecsCollabConfig> = {}, over: Partial<LoadedDocument> = {}) {
  const storage = new MemoryStorage()
  const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
  const clock = { now: 1_000_000 }
  let buffered = 0
  const rejected: RejectReason[] = []
  const closes: number[] = []
  const unloaded: Room[] = []
  const host: RoomHost = {
    storage,
    config: { ...testConfig().specsCollab, groupCommitMs: 5, roomUnloadMs: 20, ...config },
    log: logger,
    now: () => clock.now,
    metrics: { rejected: (r) => rejected.push(r), closed: (c) => closes.push(c), persisted: () => undefined, persistFailed: () => undefined },
    buffered: (d) => (buffered += d),
    unloaded: (r) => unloaded.push(r),
  }
  const room = new Room(host, ORG, loaded(over))
  rooms.push(room)
  /** A connection joined and synced (its step 1 answered), as the provider does it. */
  const join = (c: TestConn) => {
    room.join(c)
    room.receive(c, syncMsg(0, Y.encodeStateVector(c.doc)))
    return c
  }
  return { room, storage, entries, clock, rejected, closes, unloaded, join, buffered: () => buffered }
}

describe('protocol frames', () => {
  test('decodes the client messages and calls anything else malformed', () => {
    expect(decodeClientMessage(syncMsg(0, new Uint8Array([0]))).type).toBe('sync-step1')
    expect(decodeClientMessage(syncMsg(1, new Uint8Array([0, 0])))).toMatchObject({ type: 'sync-update', step: 'step2' })
    expect(decodeClientMessage(syncMsg(2, new Uint8Array([0, 0])))).toMatchObject({ type: 'sync-update', step: 'update' })
    expect(decodeClientMessage(syncMsg(7, new Uint8Array([0])))).toEqual({ type: 'malformed', reason: 'sync_kind' })
    expect(decodeClientMessage(msg((e) => encoding.writeVarUint(e, SPECS_COLLAB_MESSAGE.queryAwareness)))).toEqual({ type: 'query-awareness' })
    expect(decodeClientMessage(msg((e) => encoding.writeVarUint(e, 9)))).toEqual({ type: 'malformed', reason: 'type' })
    expect(decodeClientMessage(new Uint8Array([0]))).toEqual({ type: 'malformed', reason: 'decode' })
    expect(decodeClientMessage(new Uint8Array([]))).toEqual({ type: 'malformed', reason: 'decode' })
  })

  test('the access frame, an empty update and the client ids of an update', () => {
    const d = decoding.createDecoder(encodeAccess('read-only', 'locked'))
    expect([decoding.readVarUint(d), decoding.readVarString(d), decoding.readVarString(d)]).toEqual([SPECS_COLLAB_MESSAGE.access, 'read-only', 'locked'])
    expect(isEmptyUpdate(Y.encodeStateAsUpdate(new Y.Doc()))).toBe(true)
    const doc = new Y.Doc()
    const u = updateOf(doc, () => doc.getText('t').insert(0, 'x'))
    expect(isEmptyUpdate(u)).toBe(false)
    expect(clientIdsOf(u)).toEqual([doc.clientID])
  })

  test('awareness: at most 64 states, each at most 8 KB, are read', () => {
    const doc = new Y.Doc()
    const a = new Awareness(doc)
    a.setLocalState({ cursor: 1 })
    const entries = decodeAwareness(encodeAwarenessUpdate(a, [doc.clientID]))
    expect(entries).toEqual([{ clientId: doc.clientID, clock: expect.any(Number), state: { cursor: 1 } }])
    // 8 KB counted in bytes, not characters
    a.setLocalState({ big: 'é'.repeat(MAX_AWARENESS_STATE_BYTES / 2) })
    expect(decodeAwareness(encodeAwarenessUpdate(a, [doc.clientID]))).toBeNull()
    expect(decodeAwareness(new Uint8Array([5]))).toBeNull()
    a.destroy()
  })
})

describe('a room', () => {
  test('join: access, then the server state vector; a step 1 gets the document', () => {
    const { join } = world()
    const a = join(conn('a'))
    expect(a.accessFrames).toEqual(['write:granted'])
    expect(md(a.doc)).toBe(SEED)
  })

  test('two writers reach the same text; each update is stored once, by person', async () => {
    const { room, storage, join } = world()
    const a = join(conn('a'))
    const b = join(conn('b'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'From A.')))
    room.receive(b, syncMsg(2, appendLine(b.doc, 'From B.')))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'A again.')))
    expect(md(a.doc)).toBe(md(b.doc))
    expect(md(room.doc)).toBe(md(a.doc))
    for (const line of ['From A.', 'From B.', 'A again.']) expect(md(a.doc)).toContain(line)
    await room.flush()
    expect(storage.rows.map((r) => r.actorUserId)).toEqual(['a', 'b', 'a'])
    expect(md(storage.stored())).toBe(md(room.doc))
    expect(storage.clients.map((c) => c.userId).sort()).toEqual(['a', 'b'])
  })

  test('consecutive updates of one person are merged into one row of the group commit', async () => {
    const { room, storage, join } = world({ groupCommitMs: 60_000 })
    const a = join(conn('a'))
    for (let i = 0; i < 5; i++) room.receive(a, syncMsg(2, appendLine(a.doc, `Line ${i}.`)))
    await room.flush()
    expect(storage.rows.length).toBe(1)
    expect(storage.batches).toBe(1)
    expect(md(storage.stored())).toBe(md(a.doc))
  })

  test('a read connection’s update is never applied, broadcast or stored; it is told read-only', async () => {
    const { room, storage, join, rejected } = world()
    const w = join(conn('w'))
    const r = join(conn('r', 'read'))
    expect(r.accessFrames).toEqual(['read-only:role'])
    const before = w.frames.length
    room.receive(r, syncMsg(2, appendLine(r.doc, 'Not allowed.')))
    // an empty step 2 is not an edit
    room.receive(r, syncMsg(1, Y.encodeStateAsUpdate(new Y.Doc())))
    await room.flush()
    expect(md(room.doc)).toBe(SEED)
    expect(w.frames.length).toBe(before)
    expect(storage.rows).toEqual([])
    expect(rejected).toEqual(['read_only'])
    expect(r.accessFrames).toEqual(['read-only:role', 'read-only:role'])
    expect(r.closedWith).toBeNull()
  })

  test('an update that does not fit the schema closes with 4422 and is not applied', async () => {
    const { room, storage, join, rejected, entries } = world()
    const a = join(conn('a'))
    const bad = updateOf(a.doc, () => a.doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(0, [new Y.XmlElement('not_a_node')]))
    room.receive(a, syncMsg(2, bad))
    await room.flush()
    expect(a.closedWith?.code).toBe(CLOSE.schema)
    expect(md(room.doc)).toBe(SEED)
    expect(storage.rows).toEqual([])
    expect(rejected).toEqual(['schema'])
    // logged without its bytes
    const line = entries().find((e) => e.event === 'specs.collab.update_rejected')
    expect(line?.reason).toBe('schema')
    expect(JSON.stringify(line)).not.toContain('not_a_node')
  })

  test('a malformed frame closes with 4422', () => {
    const { room, join } = world()
    const a = join(conn('a'))
    room.receive(a, new Uint8Array([0]))
    expect(a.closedWith?.code).toBe(CLOSE.schema)
  })

  test('an update past SPECS_COLLAB_MAX_STATE_BYTES closes with 4413', () => {
    const { room, join, rejected } = world({ maxStateBytes: seedState.byteLength + 50 })
    const a = join(conn('a'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'x'.repeat(200))))
    expect(a.closedWith?.code).toBe(CLOSE.tooLarge)
    expect(rejected).toEqual(['too_large'])
    expect(md(room.doc)).toBe(SEED)
  })

  test('awareness: the server sets `user`, and a connection cannot change another one’s state', () => {
    const { room, join } = world()
    const a = join(conn('a'))
    const b = join(conn('b'))
    const aw = new Awareness(a.doc)
    aw.setLocalState({ cursor: { anchor: 1 }, user: { id: 'someone-else', name: 'Fake' } })
    room.receive(a, awarenessMsg(encodeAwarenessUpdate(aw, [a.doc.clientID])))
    expect(room.awareness.getStates().get(a.doc.clientID)).toEqual({ cursor: { anchor: 1 }, user: a.user })
    // b replays a's client id
    const spoof = new Y.Doc()
    spoof.clientID = a.doc.clientID
    const sw = new Awareness(spoof)
    sw.setLocalState({ cursor: { anchor: 9 } })
    room.receive(b, awarenessMsg(encodeAwarenessUpdate(sw, [spoof.clientID])))
    expect(room.awareness.getStates().get(a.doc.clientID)).toEqual({ cursor: { anchor: 1 }, user: a.user })
    // a leaves: its state goes
    room.leave(a)
    expect(room.awareness.getStates().has(a.doc.clientID)).toBe(false)
    aw.destroy()
    sw.destroy()
  })

  test('an approved document: nothing is stored, senders get read-only (locked), everyone closes with 4409', async () => {
    const { room, storage, join, unloaded } = world({ groupCommitMs: 60_000 })
    const a = join(conn('a'))
    const b = join(conn('b'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'After the approval.')))
    storage.mode = 'locked'
    await room.flush()
    await tick(5)
    expect(storage.rows).toEqual([])
    expect(a.accessFrames).toContain('read-only:locked')
    expect(b.accessFrames).not.toContain('read-only:locked')
    expect(a.closedWith?.code).toBe(CLOSE.reload)
    expect(b.closedWith?.code).toBe(CLOSE.reload)
    expect(unloaded).toEqual([room])
  })

  test('a document that is gone closes every connection with 4404', async () => {
    const { room, storage, join } = world({ groupCommitMs: 60_000 })
    const a = join(conn('a'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Into the void.')))
    storage.mode = 'gone'
    await room.flush()
    await tick(5)
    expect(a.closedWith?.code).toBe(CLOSE.documentGone)
  })

  test('the database fails: updates are kept in order and stored once it is back', async () => {
    const { room, storage, join, buffered } = world({ groupCommitMs: 60_000 })
    const a = join(conn('a'))
    storage.mode = 'fail'
    room.receive(a, syncMsg(2, appendLine(a.doc, 'One.')))
    await room.flush()
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Two.')))
    await room.flush()
    expect(room.unstored).toBe(2)
    expect(buffered()).toBeGreaterThan(0)
    storage.mode = 'ok'
    await room.flush()
    expect(room.unstored).toBe(0)
    expect(buffered()).toBe(0)
    expect(md(storage.stored())).toBe(md(a.doc))
    expect(a.closedWith).toBeNull()
  })

  test('the database fails for more than 60 s: the room closes its connections with 4503', async () => {
    const { room, storage, join, clock } = world({ groupCommitMs: 60_000 })
    const a = join(conn('a'))
    storage.mode = 'fail'
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Waiting.')))
    await room.flush()
    expect(a.closedWith).toBeNull()
    clock.now += 61_000
    await room.flush()
    await tick(5)
    expect(a.closedWith?.code).toBe(CLOSE.unavailable)
  })

  test('the instance buffer past SPECS_COLLAB_MAX_BUFFERED_BYTES closes with 4503', async () => {
    const { room, storage, join } = world({ groupCommitMs: 60_000, maxBufferedBytes: 10 })
    const a = join(conn('a'))
    storage.mode = 'fail'
    room.receive(a, syncMsg(2, appendLine(a.doc, 'More than ten bytes.')))
    await room.flush()
    await tick(5)
    expect(a.closedWith?.code).toBe(CLOSE.unavailable)
  })

  test('the last connection leaves: the room stores what it holds and unloads after SPECS roomUnloadMs', async () => {
    const { room, storage, join, unloaded } = world({ groupCommitMs: 60_000, roomUnloadMs: 10 })
    const a = join(conn('a'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Kept.')))
    room.leave(a)
    await tick(40)
    expect(unloaded).toEqual([room])
    expect(md(storage.stored())).toContain('Kept.')
  })

  test('a connection that joins before the unload keeps the room', async () => {
    const { room, join, unloaded } = world({ roomUnloadMs: 30 })
    const a = join(conn('a'))
    room.leave(a)
    await tick(5)
    join(conn('b'))
    await tick(50)
    expect(unloaded).toEqual([])
    expect(room.closing).toBe(false)
  })

  test('compaction runs after more than compactAfterUpdates updates since the snapshot', async () => {
    const { room, storage, join } = world({ groupCommitMs: 60_000, compactAfterUpdates: 3 })
    const a = join(conn('a'))
    const b = join(conn('b'))
    for (let i = 0; i < 4; i++) room.receive(i % 2 ? a : b, syncMsg(2, appendLine(i % 2 ? a.doc : b.doc, `Line ${i}.`)))
    await room.flush()
    await tick(5)
    expect(storage.compactions).toBe(1)
  })

  test('an approved document opens read-only (locked)', () => {
    const { join } = world({}, { lock: 'approved' })
    const a = join(conn('a'))
    expect(a.access).toBe('read')
    expect(a.accessFrames).toEqual(['read-only:locked'])
  })

  test('setAccess turns a connection read-only and back', () => {
    const { room, join } = world()
    const a = join(conn('a'))
    room.setAccess(a, 'read', 'rights_changed')
    room.setAccess(a, 'write', 'granted')
    expect(a.accessFrames).toEqual(['write:granted', 'read-only:rights_changed', 'write:granted'])
  })
})
