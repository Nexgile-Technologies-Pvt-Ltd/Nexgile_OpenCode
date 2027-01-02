/**
 * SPC-02 M1: a document room with storage in memory (the database side is collab.integration.ts): two writers,
 * read connections, the schema check, the state limit, awareness identities, group commits, a lock, a gone
 * document, a database that cannot be written, unload and compaction. Also the frames of protocol.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { SPECS_COLLAB_CLOSE_CODES as CLOSE, SPECS_COLLAB_MESSAGE } from '@nexgile/platform-client'
import { SPEC_COLLAB_FIELD } from '@nexgile/spec-editor'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { clientIdsOf, decodeAwareness, decodeClientMessage, encodeAccess, encodeAwarenessEntries, isEmptyUpdate, MAX_AWARENESS_STATE_BYTES } from '../protocol.ts'
import { STORED_LATE_MS } from '../room.ts'
import { appendLine, awarenessMsg, conn, md, msg, SEED, seedState, syncMsg, tick, unloadRooms, updateOf, world } from './room-helpers.ts'

afterEach(unloadRooms)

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

  test('awareness: a connection is one person on the page, whatever it sends, and says nothing for somebody it has not shown', () => {
    const { room, join } = world()
    const member = join(conn('member'))
    const guest = join(conn('guest', 'read', true))
    /** What a program of the guest's own could send: a page full of people, 64 of them in one message. */
    const crowd = (from: number, state: Record<string, unknown> | null) => awarenessMsg(encodeAwarenessEntries(Array.from({ length: 64 }, (_, i) => ({ clientId: from + i, clock: 1, state }))))
    const own = new Awareness(guest.doc)
    own.setLocalState({ cursor: { anchor: 1 } })
    room.receive(guest, awarenessMsg(encodeAwarenessUpdate(own, [guest.doc.clientID])))
    for (let i = 0; i < 20; i++) room.receive(guest, crowd(1_000 * (i + 1), { cursor: { anchor: i } }))
    expect([...room.awareness.getStates().keys()]).toEqual([guest.doc.clientID])
    // it goes on with its own place, also after it was away from the page
    own.setLocalState(null)
    room.receive(guest, awarenessMsg(encodeAwarenessUpdate(own, [guest.doc.clientID])))
    expect(room.awareness.getStates().size).toBe(0)
    own.setLocalState({ cursor: { anchor: 7 } })
    room.receive(guest, awarenessMsg(encodeAwarenessUpdate(own, [guest.doc.clientID])))
    expect(room.awareness.getStates().get(guest.doc.clientID)).toMatchObject({ cursor: { anchor: 7 } })
    // "gone" for somebody who has not come yet takes nobody's place: a page says it of whoever it did not hear of for 30 seconds
    room.receive(guest, awarenessMsg(encodeAwarenessEntries([{ clientId: member.doc.clientID, clock: 0, state: null }])))
    const theirs = new Awareness(member.doc)
    theirs.setLocalState({ cursor: { anchor: 3 } })
    room.receive(member, awarenessMsg(encodeAwarenessUpdate(theirs, [member.doc.clientID])))
    expect(room.awareness.getStates().get(member.doc.clientID)).toEqual({ cursor: { anchor: 3 }, user: member.user })
    own.destroy()
    theirs.destroy()
  })

  test('awareness: a guest sees that another guest is here, not who; members see everybody', () => {
    const { room, join } = world()
    const member = join(conn('member'))
    const ada = join(conn('ada', 'read', true))
    /** What each person was told last of whom, by the sender's client id. */
    const told = (to: ReturnType<typeof conn>, clientId: number) => {
      for (const frame of to.frames.toReversed()) {
        const d = decoding.createDecoder(frame)
        if (decoding.readVarUint(d) !== SPECS_COLLAB_MESSAGE.awareness) continue
        const entry = decodeAwareness(decoding.readVarUint8Array(d))?.find((e) => e.clientId === clientId)
        if (entry) return entry.state as { user: { id: string; name: string }; cursor: unknown } | null
      }
      return undefined
    }
    const show = (from: ReturnType<typeof conn>) => {
      const aw = new Awareness(from.doc)
      aw.setLocalState({ cursor: { anchor: 1 } })
      room.receive(from, awarenessMsg(encodeAwarenessUpdate(aw, [from.doc.clientID])))
      aw.destroy()
    }
    show(member)
    show(ada)
    const ben = join(conn('ben', 'read', true))
    show(ben)
    // told on joining, on a change, and when asked again
    expect(told(ben, ada.doc.clientID)).toMatchObject({ user: { name: 'Guest' }, cursor: { anchor: 1 } })
    expect(told(ada, ben.doc.clientID)).toMatchObject({ user: { name: 'Guest' } })
    ben.frames.length = 0
    room.receive(ben, msg((e) => encoding.writeVarUint(e, SPECS_COLLAB_MESSAGE.queryAwareness)))
    expect(told(ben, ada.doc.clientID)).toMatchObject({ user: { name: 'Guest' } })
    expect(JSON.stringify([told(ben, ada.doc.clientID), told(ada, ben.doc.clientID)])).not.toMatch(/\b(ada|ben)\b/)
    // themselves and the members they see, and a member sees both guests
    expect(told(ben, ben.doc.clientID)?.user.name).toBe('Person ben')
    expect(told(ben, member.doc.clientID)?.user.name).toBe('Person member')
    expect([told(member, ada.doc.clientID)?.user.name, told(member, ben.doc.clientID)?.user.name]).toEqual(['Person ada', 'Person ben'])
    // a guest who leaves is gone for the other one too
    room.leave(ada)
    expect(told(ben, ada.doc.clientID)).toBeNull()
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

  test('what was written waits more than 2 s to be stored: everybody in the room is told once, who comes meanwhile too, and again when it is stored', async () => {
    const { room, storage, join, clock } = world({ groupCommitMs: 60_000 })
    const a = join(conn('a'))
    const b = join(conn('b', 'read'))
    storage.mode = 'fail'
    // nobody wrote: nothing waits
    clock.now += 10_000
    await room.flush()
    room.receive(a, syncMsg(2, appendLine(a.doc, 'One.')))
    await room.flush()
    clock.now += STORED_LATE_MS
    await room.flush()
    expect([a.storedFrames, b.storedFrames]).toEqual([[], []])
    clock.now += 1
    await room.flush()
    await room.flush()
    expect([a.storedFrames, b.storedFrames]).toEqual([[false], [false]])
    const c = join(conn('c'))
    expect(c.storedFrames).toEqual([false])
    storage.mode = 'ok'
    await room.flush()
    for (const one of [a, b, c]) expect(one.storedFrames).toEqual([false, true])
    expect(join(conn('d')).storedFrames).toEqual([])
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Two.')))
    await room.flush()
    expect(a.storedFrames).toEqual([false, true])
  })

  test('a database that does not answer: it is told while the commit still waits, and a server change alone tells nobody', async () => {
    const { room, storage, join, clock } = world({ groupCommitMs: 60_000 })
    const a = join(conn('a'))
    let answers = () => {}
    const silent = () => void (storage.waits = new Promise((resolve) => (answers = resolve)))
    silent()
    room.receive(a, syncMsg(2, appendLine(a.doc, 'One.')))
    const commit = room.flush()
    clock.now += STORED_LATE_MS + 1
    void room.flush()
    expect(a.storedFrames).toEqual([false])
    answers()
    await commit
    expect(a.storedFrames).toEqual([false, true])

    silent()
    const change = room.applyServer({ kind: 'suggestions' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nBy the server.\n`, kind, 'server'))
    await tick(5)
    clock.now += STORED_LATE_MS + 1
    void room.flush()
    expect(a.storedFrames).toEqual([false, true])
    // a person's words wait behind it
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Two.')))
    clock.now += STORED_LATE_MS + 1
    void room.flush()
    expect(a.storedFrames).toEqual([false, true, false])
    answers()
    await change
    await room.flush()
    expect(a.storedFrames).toEqual([false, true, false, true])
    expect(md(storage.stored())).toBe(md(a.doc))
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
    // and its copy, which the search, the lists and the exports read, has it too
    expect(storage.markdown).toContain('Kept.')
    expect(storage.versions.map((v) => v.markdown)).toEqual([storage.markdown])
  })

  for (const reason of ['idle', 'shutdown'] as const) {
    test(`the copy has the last words also when they are still being stored as the room goes (${reason}, #2231)`, async () => {
      const { room, storage, join, unloaded } = world({ groupCommitMs: 1, roomUnloadMs: 10 })
      const store = storage.store.bind(storage)
      // a colleague's change holds the row of the document meanwhile
      storage.store = async (...args) => {
        await tick(40)
        return store(...args)
      }
      const a = join(conn('a'))
      room.receive(a, syncMsg(2, appendLine(a.doc, 'The last words.')))
      await tick(5)
      if (reason === 'idle') room.leave(a)
      else await room.unload('shutdown')
      await tick(80)
      expect(unloaded).toEqual([room])
      expect(md(storage.stored())).toContain('The last words.')
      expect(storage.markdown).toContain('The last words.')
    })
  }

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
    // the ticket of an approved document is one for reading, also an owner's: the reason is the approval, not the role
    expect(join(conn('b', 'read')).accessFrames).toEqual(['read-only:locked'])
  })

  test('setAccess turns a connection read-only and back', () => {
    const { room, join } = world()
    const a = join(conn('a'))
    room.setAccess(a, 'read', 'rights_changed')
    room.setAccess(a, 'write', 'granted')
    expect(a.accessFrames).toEqual(['write:granted', 'read-only:rights_changed', 'write:granted'])
  })

  test('specs.coediting off (OPS-16): a write ticket joins read-only, open writers turn read-only, then write again', async () => {
    const { room, entries, coeditingOff, rejected, join } = world()
    const a = join(conn('a'))
    const r = join(conn('r', 'read'))
    coeditingOff.add('b')
    const b = join(conn('b'))
    expect(b.access).toBe('read')
    expect(b.accessFrames).toEqual(['read-only:feature_disabled'])
    // every SPECS coeditingCheckMs: A's write connection turns read-only, the reader's does not change
    coeditingOff.add('a')
    coeditingOff.add('r')
    expect(room.checkCoediting()).toBe(false)
    expect(a.accessFrames).toEqual(['write:granted', 'read-only:feature_disabled'])
    expect(r.accessFrames).toEqual(['read-only:role'])
    expect(entries().filter((e) => e.event === 'specs.collab.rights_downgraded').map((e) => [e.user_id, e.reason])).toEqual([['a', 'feature_disabled']])
    // an edit A sent before the message reached it is not stored: A reloads the stored copy (4409)
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Sent while turning off.')))
    expect(md(room.doc)).toBe(SEED)
    expect(rejected).toEqual(['read_only'])
    expect(a.closedWith?.code).toBe(CLOSE.reload)
    // back on: checkCoediting says the rights must be read again, and they decide
    const c = join(conn('c'))
    coeditingOff.clear()
    expect(room.checkCoediting()).toBe(true)
    room.applyRights({ gone: false, lock: 'none', access: new Map([['b', 'write'], ['c', 'write'], ['r', 'read']]) })
    expect(b.accessFrames).toEqual(['read-only:feature_disabled', 'write:granted'])
    expect(c.accessFrames).toEqual(['write:granted'])
    expect(r.accessFrames).toEqual(['read-only:role'])
    room.receive(b, syncMsg(2, appendLine(b.doc, 'From B, on again.')))
    expect(md(room.doc)).toContain('From B, on again.')
    await room.flush()
  })
})
