/**
 * SPC-02 M3 (steps 6 and 10) with storage in memory: two rooms on one storage are two instances holding the same
 * document. What one stores reaches the other (through `catchUp`, and through the other's next group commit), never
 * stored twice; a compaction is read as its snapshot; a Markdown copy is never written from a state behind what is
 * stored; awareness goes out and comes in; a rights check turns connections read-only, back to write, or closes
 * them. The notifications themselves and two instances on PostgreSQL are in collab.integration.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { SPECS_COLLAB_CLOSE_CODES as CLOSE } from '@nexgile/platform-client'
import { Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import {
  encodeAwarenessPayload,
  encodeUpdatesPayload,
  MAX_AWARENESS_PAYLOAD,
  newInstanceId,
  parseAwarenessPayload,
  parseUpdatesPayload,
} from '../fanout.ts'
import { parseRightsPayload } from '../rights.ts'
import { appendLine, awarenessMsg, conn, DOC, md, ORG, PROJECT, syncMsg, tick, unloadRooms, world } from './room-helpers.ts'

afterEach(unloadRooms)

async function until(check: () => boolean, what: string, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(2)
  }
}

describe('notification payloads', () => {
  test('updates: document id, last id and the sender, ids only', () => {
    const me = newInstanceId()
    const payload = encodeUpdatesPayload(DOC, 123n, me)
    expect(payload).toBe(`${DOC}:123:${me}`)
    expect(parseUpdatesPayload(payload)).toEqual({ documentId: DOC, lastId: 123n, instanceId: me })
    // the issue's two-field form is read too
    expect(parseUpdatesPayload(`${DOC}:9`)).toEqual({ documentId: DOC, lastId: 9n, instanceId: null })
    for (const bad of ['', 'x:1', `${DOC}:0`, `${DOC}:-1`, `${DOC}:1:a b`, `${DOC}:1:a:b`, `${DOC}:12345678901234567890`]) expect(parseUpdatesPayload(bad)).toBeNull()
  })

  test('awareness: base64 under 6 KB, else not sent', () => {
    const me = newInstanceId()
    const update = new Uint8Array([1, 2, 3, 250])
    const payload = encodeAwarenessPayload(DOC, me, update) as string
    expect(parseAwarenessPayload(payload)).toEqual({ documentId: DOC, instanceId: me, update })
    expect(encodeAwarenessPayload(DOC, me, new Uint8Array(MAX_AWARENESS_PAYLOAD))).toBeNull()
    expect(parseAwarenessPayload(`${DOC}:${me}:not base64!`)).toBeNull()
    expect(parseAwarenessPayload(`nope:${me}:AAAA`)).toBeNull()
  })

  test('rights: a project id, or every project of an organisation', () => {
    expect(parseRightsPayload(PROJECT)).toEqual({ projectId: PROJECT })
    expect(parseRightsPayload(`org:${ORG}`)).toEqual({ orgId: ORG })
    for (const bad of [`${PROJECT}x`, 'org:', `org:${ORG}x`, `user:${ORG}`]) expect(parseRightsPayload(bad)).toBeNull()
  })
})

describe('two instances', () => {
  const FAST = { groupCommitMs: 5, materializeDebounceMs: 20, materializeMaxMs: 10_000 }

  test('what one instance stores reaches the other on catchUp: applied, broadcast, not stored again', async () => {
    const one = world(FAST)
    const two = world(FAST, {}, one.storage)
    const a = one.join(conn('a'))
    const b = two.join(conn('b'))
    one.room.receive(a, syncMsg(2, appendLine(a.doc, 'From instance one.')))
    await until(() => one.storage.rows.length === 1, 'stored')
    await two.room.catchUp()
    expect(md(b.doc)).toContain('From instance one.')
    expect(md(two.room.stored)).toContain('From instance one.')
    expect(two.room.lastStoredId).toBe(1n)
    await tick(20)
    expect(one.storage.rows).toHaveLength(1)
    // nothing new: a catch-up reads and changes nothing
    const frames = b.frames.length
    await two.room.catchUp()
    expect(b.frames.length).toBe(frames)
  })

  test('a group commit reads, under the row lock, what other instances stored before it', async () => {
    const one = world(FAST)
    const two = world(FAST, {}, one.storage)
    const a = one.join(conn('a'))
    const b = two.join(conn('b'))
    two.room.receive(b, syncMsg(2, appendLine(b.doc, 'From instance two.')))
    await until(() => one.storage.rows.length === 1, 'two stored')
    one.room.receive(a, syncMsg(2, appendLine(a.doc, 'From instance one.')))
    await until(() => one.storage.rows.length === 2, 'one stored')
    await tick(10)
    // no catch-up ran on instance one, yet its room holds both and its last id is a prefix
    expect(one.storage.reads).toBe(0)
    expect(one.room.lastStoredId).toBe(2n)
    expect(md(one.room.stored)).toContain('From instance two.')
    expect(md(a.doc)).toContain('From instance two.')
  })

  test('a compaction past the room’s last id is read as its snapshot', async () => {
    const one = world(FAST)
    const two = world(FAST, {}, one.storage)
    const a = one.join(conn('a'))
    const b = two.join(conn('b'))
    for (const line of ['First.', 'Second.', 'Third.']) {
      one.room.receive(a, syncMsg(2, appendLine(a.doc, line)))
      await tick(10)
    }
    await until(() => one.storage.rows.length >= 1 && md(one.storage.stored()).includes('Third.'), 'stored')
    one.storage.compactAll()
    expect(one.storage.rows).toEqual([])
    await two.room.catchUp()
    expect(two.room.lastStoredId).toBe(one.storage.nextId)
    for (const line of ['First.', 'Second.', 'Third.']) expect(md(b.doc)).toContain(line)
  })

  test('a Markdown copy is never written from a state behind what is stored: the room reads first', async () => {
    const one = world({ ...FAST, materializeDebounceMs: 60_000 })
    const two = world({ ...FAST, materializeDebounceMs: 60_000 }, {}, one.storage)
    const a = one.join(conn('a'))
    const b = two.join(conn('b'))
    one.room.receive(a, syncMsg(2, appendLine(a.doc, 'Older.')))
    await until(() => one.storage.rows.length === 1, 'one stored')
    two.room.receive(b, syncMsg(2, appendLine(b.doc, 'Newer.')))
    await until(() => one.storage.rows.length === 2, 'two stored')
    expect(one.room.lastStoredId).toBe(1n)
    await one.room.materialize()
    expect(one.storage.reads).toBe(1)
    expect(one.storage.materialized).toHaveLength(1)
    expect(one.storage.materialized[0]?.markdown).toContain('Older.')
    expect(one.storage.materialized[0]?.markdown).toContain('Newer.')
  })

  test('awareness: local changes are published, other instances’ states come in and cannot be taken over', async () => {
    const one = world(FAST)
    const two = world(FAST, {}, one.storage)
    const a = one.join(conn('a'))
    const b = two.join(conn('b'))
    const aw = new Awareness(a.doc)
    aw.setLocalState({ cursor: { anchor: 3 } })
    one.room.receive(a, awarenessMsg(encodeAwarenessUpdate(aw, [a.doc.clientID])))
    expect(one.published).toEqual([[a.doc.clientID]])
    // instance two receives the notification
    two.room.applyRemoteAwareness(encodeAwarenessUpdate(one.room.awareness, [a.doc.clientID]))
    expect(two.room.awareness.getStates().get(a.doc.clientID)).toEqual({ cursor: { anchor: 3 }, user: a.user })
    // not published again from instance two
    expect(two.published).toEqual([])
    // a connection of instance two cannot set the remote person's state
    const spoof = new Awareness(a.doc)
    spoof.setLocalState({ cursor: { anchor: 99 } })
    two.room.receive(b, awarenessMsg(encodeAwarenessUpdate(spoof, [a.doc.clientID])))
    expect(two.room.awareness.getStates().get(a.doc.clientID)).toEqual({ cursor: { anchor: 3 }, user: a.user })
    aw.destroy()
    spoof.destroy()
  })
})

describe('applyRights', () => {
  test('read-only for a person who may only read, closed for one who lost access, write again when promoted', () => {
    const { room, join } = world()
    const editor = join(conn('editor'))
    const owner = join(conn('owner'))
    const leaving = join(conn('leaving'))
    room.applyRights({ gone: false, lock: 'none', access: new Map([['editor', 'read'], ['owner', 'write'], ['leaving', 'none']]) })
    expect(editor.access).toBe('read')
    expect(editor.accessFrames.at(-1)).toBe('read-only:role')
    expect(owner.access).toBe('write')
    expect(leaving.closedWith?.code).toBe(CLOSE.accessLost)
    room.applyRights({ gone: false, lock: 'none', access: new Map([['editor', 'write'], ['owner', 'write']]) })
    expect(editor.access).toBe('write')
    expect(editor.accessFrames.at(-1)).toBe('write:granted')
  })

  test('an approved document turns everyone read-only (locked); unlocked, editors write again', () => {
    const { room, join } = world()
    const editor = join(conn('editor'))
    const viewer = join(conn('viewer', 'read'))
    room.applyRights({ gone: false, lock: 'approved', access: new Map([['editor', 'read'], ['viewer', 'read']]) })
    expect(room.lock).toBe('approved')
    expect(editor.accessFrames.at(-1)).toBe('read-only:locked')
    room.applyRights({ gone: false, lock: 'none', access: new Map([['editor', 'write'], ['viewer', 'read']]) })
    expect(editor.access).toBe('write')
    expect(viewer.access).toBe('read')
  })

  test('a person whose co-editing is turned off stays read-only when their role allows writing', () => {
    const { room, join } = world()
    const c = conn('editor', 'read')
    c.readReason = 'feature_disabled'
    join(c)
    room.applyRights({ gone: false, lock: 'none', access: new Map([['editor', 'write']]) })
    expect(c.access).toBe('read')
  })

  test('a deleted document closes every connection with 4404', async () => {
    const { room, join, unloaded } = world()
    const a = join(conn('a'))
    room.applyRights({ gone: true, lock: 'none', access: new Map() })
    await until(() => unloaded.length === 1, 'unloaded')
    expect(a.closedWith?.code).toBe(CLOSE.documentGone)
  })
})
