/**
 * SPC-02 M2 (step 9) with storage in memory: a server change is one CRDT transaction, stored once as `server`,
 * broadcast to every connection and materialized at once; an update another instance stored is applied and
 * broadcast but not stored again. The service and the database side are in collab.integration.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import * as Y from 'yjs'
import { appendLine, conn, md, syncMsg, tick, unloadRooms, world } from './room-helpers.ts'

afterEach(unloadRooms)

const FAST = { groupCommitMs: 60_000, materializeDebounceMs: 60_000, materializeMaxMs: 60_000 }

describe('applyServer', () => {
  test('one stored update of source server, seen by every connection, materialized at once', async () => {
    const { room, storage, join, revisions } = world(FAST)
    const a = join(conn('a'))
    const b = join(conn('b'))
    const out = await room.applyServer({ kind: 'work_items', actorUserId: 'a', ref: 'WI-7' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nFrom the server.\n`, kind, 'ignored'))
    expect(out).toEqual({ revision: 2, changed: true })
    expect(storage.rows).toHaveLength(1)
    expect(storage.rows[0]).toMatchObject({ source: 'server', actorUserId: 'a', sourceRef: { kind: 'work_items', ref: 'WI-7' } })
    for (const c of [a, b]) expect(md(c.doc)).toContain('From the server.')
    expect(storage.markdown).toBe(md(room.doc))
    expect(revisions.map((r) => r.revision)).toEqual([2])
  })

  test('a person’s queued update is stored before the change; the change is never merged into it', async () => {
    const { room, storage, join } = world(FAST)
    const a = join(conn('a'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Typed first.')))
    await room.applyServer({ kind: 'suggestions' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nAccepted.\n`, kind, 'ignored'))
    expect(storage.rows.map((r) => r.source)).toEqual(['person', 'server'])
    expect(storage.markdown).toContain('Typed first.')
    expect(storage.markdown).toContain('Accepted.')
  })

  test('a change that changes nothing stores nothing and keeps the revision', async () => {
    const { room, storage } = world(FAST)
    const out = await room.applyServer({ kind: 'system' }, () => undefined)
    expect(out).toEqual({ revision: 1, changed: false })
    expect(storage.rows).toEqual([])
    expect(storage.materialized).toEqual([])
  })

  test('a room that is unloading refuses a change (503 unavailable)', async () => {
    const { room } = world(FAST)
    void room.unload('idle')
    await expect(room.applyServer({ kind: 'system' }, ({ doc }) => doc.getText('x').insert(0, 'x'))).rejects.toMatchObject({ code: 'unavailable' })
  })

  test('a room a change loaded without connections unloads after roomUnloadMs', async () => {
    const { room, unloaded } = world({ ...FAST, roomUnloadMs: 10 })
    await room.applyServer({ kind: 'system' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nAlone.\n`, kind, 'ignored'))
    room.releaseIfUnused()
    await tick(60)
    expect(unloaded).toEqual([room])
  })
})

describe('applyRemote', () => {
  test('an update stored elsewhere is applied and broadcast, not stored again', async () => {
    const { room, storage, join } = world({ ...FAST, groupCommitMs: 5 })
    const a = join(conn('a'))
    // a client of another instance, with the same document
    const elsewhere = conn('x')
    elsewhere.send(syncMsg(1, Y.encodeStateAsUpdate(room.doc)))
    const u = appendLine(elsewhere.doc, 'From another instance.')
    room.applyRemote(u)
    await tick(30)
    expect(md(a.doc)).toContain('From another instance.')
    expect(storage.rows).toEqual([])
  })
})

