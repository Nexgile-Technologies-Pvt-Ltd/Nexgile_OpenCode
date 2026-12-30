/**
 * SPC-02 M2 (step 9) with storage in memory: a server change is one CRDT transaction, stored once as `server`,
 * broadcast to every connection and materialized at once; one that cannot be stored reaches no connection (SPC-04). The service and the database side are in
 * collab.integration.ts; a change seen by another instance is in fanout.test.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { ServerChangeStoredError } from '../room.ts'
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

  test('each new text of the document is of whoever wrote it: the one who typed, the person whom the change is for, the program', async () => {
    const { room, storage, join } = world(FAST)
    const a = join(conn('a'))
    const append = (source: Parameters<typeof room.applyServer>[0], text: string) => room.applyServer(source, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\n${text}\n`, kind, 'ignored'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Typed by A.')))
    await append({ kind: 'suggestions', actorUserId: 'b' }, 'Accepted by B.')
    await append({ kind: 'restore', actorUserId: 'c' }, 'Restored by C.')
    await append({ kind: 'mcp', actorUserId: 'b' }, 'Written by a program of B.')
    await append({ kind: 'system' }, 'Written by nobody.')
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Typed by A again.')))
    await room.flush()
    await room.materialize()
    expect(storage.materialized.map(({ actorUserId, program }) => [actorUserId, program])).toEqual([['a', undefined], ['b', undefined], ['c', undefined], ['b', 'mcp'], [null, undefined], ['a', undefined]])
    // what A typed is not in the text that counts as B's change
    expect(storage.materialized[0]!.markdown).toContain('Typed by A.')
    expect(storage.materialized[0]!.markdown).not.toContain('Accepted by B.')
  })

  test('somebody who types all the time stops no change, and loses no letter', async () => {
    const { room, storage, join } = world(FAST)
    const a = join(conn('a'))
    const store = storage.store.bind(storage)
    let typed = 0
    storage.store = (...args) => {
      // the next letters come while these are stored
      if (typed < 6) room.receive(a, syncMsg(2, appendLine(a.doc, `Typed ${++typed}.`)))
      return store(...args)
    }
    room.receive(a, syncMsg(2, appendLine(a.doc, `Typed ${++typed}.`)))
    for (const text of ['One.', 'Two.']) expect((await room.applyServer({ kind: 'suggestions' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\n${text}\n`, kind, 'ignored'))).changed).toBe(true)
    await room.flush()
    await room.flush()
    for (const text of ['One.', 'Two.', ...Array.from({ length: 6 }, (_, i) => `Typed ${i + 1}.`)]) {
      expect(md(room.doc)).toContain(text)
      expect(md(a.doc)).toContain(text)
    }
  })

  test('what runs before a change sees all that was typed, and nothing is stored between it and the change', async () => {
    const { room, storage, join } = world({ ...FAST, groupCommitMs: 5 })
    const a = join(conn('a'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Typed first.')))
    let seen = ''
    const out = await room.applyServer({ kind: 'restore' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, 'Restored.\n', kind, 'ignored'), async () => {
      seen = storage.markdown
      room.receive(a, syncMsg(2, appendLine(a.doc, 'Typed meanwhile.')))
      await tick(40)
      expect(storage.rows).toHaveLength(1)
    })
    expect(out.changed).toBe(true)
    expect(seen).toContain('Typed first.')
    expect(storage.rows[1]!.source).toBe('server')
    await tick(40)
    expect(storage.rows.map((r) => r.source)).toEqual(['person', 'server', 'person'])
    // the one who typed keeps the words
    expect(md(a.doc)).toBe(md(room.doc))
    expect(md(a.doc)).toContain('Restored.')
    expect(md(a.doc)).toContain('Typed meanwhile.')
    expect(md(a.doc)).not.toContain('Typed first.')
    // it refuses the change by throwing, and what people type is stored again after it
    await expect(room.applyServer({ kind: 'restore' }, () => { throw new Error('not reached') }, () => Promise.reject(new Error('refused')))).rejects.toThrow('refused')
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Typed after.')))
    await tick(40)
    expect(storage.rows).toHaveLength(4)
  })

  test('a change that changes nothing stores nothing and keeps the revision', async () => {
    const { room, storage } = world(FAST)
    const out = await room.applyServer({ kind: 'system' }, () => undefined)
    expect(out).toEqual({ revision: 1, changed: false })
    expect(storage.rows).toEqual([])
    expect(storage.materialized).toEqual([])
  })

  test('a change that cannot be stored reaches no connection and leaves the document as it was (SPC-04)', async () => {
    const { room, storage, join } = world(FAST)
    const a = join(conn('a'))
    const before = md(room.doc)
    storage.mode = 'fail'
    await expect(room.applyServer({ kind: 'suggestions' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nNot stored.\n`, kind, 'ignored'))).rejects.toMatchObject({ code: 'unavailable' })
    expect(md(room.doc)).toBe(before)
    expect(md(a.doc)).toBe(before)
    expect(storage.rows).toEqual([])
    expect(storage.materialized).toEqual([])
    storage.mode = 'ok'
    const out = await room.applyServer({ kind: 'suggestions' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nStored.\n`, kind, 'ignored'))
    expect(out.changed).toBe(true)
    expect(md(a.doc)).toContain('Stored.')
    expect(md(a.doc)).not.toContain('Not stored.')
    expect(storage.rows).toHaveLength(1)
  })

  test('a change that would grow the document past its size limit is refused before it is stored; a deleting change is not (SPC-08)', async () => {
    const limit = md(world(FAST).room.doc).length + 200
    const { room, storage, join } = world({ ...FAST, maxDocumentBytes: limit })
    const a = join(conn('a'))
    const before = md(room.doc)
    const err = await room.applyServer({ kind: 'suggestions', ref: 's-big' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\n${'x'.repeat(400)}\n`, kind, 'ignored')).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'limit_reached', details: { limit: 'document_bytes', max: limit } })
    // nothing stored, seen by no connection, no Markdown copy written
    expect(storage.rows).toEqual([])
    expect(storage.materialized).toEqual([])
    expect(md(room.doc)).toBe(before)
    expect(md(a.doc)).toBe(before)
    // a change within the limit still goes through
    const small = await room.applyServer({ kind: 'suggestions', ref: 's-small' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nShort.\n`, kind, 'ignored'))
    expect(small.changed).toBe(true)
    expect(storage.markdown).toContain('Short.')
    // a document already over its limit (the limit was lowered) may still lose text
    const over = world({ ...FAST, maxDocumentBytes: 10 })
    const shorter = md(over.room.doc).split('\n').slice(0, -2).join('\n')
    const out = await over.room.applyServer({ kind: 'suggestions', ref: 's-delete' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${shorter}\n`, kind, 'ignored'))
    expect(out.changed).toBe(true)
    expect(over.storage.rows).toHaveLength(1)
  })

  test('a change whose mutate throws changes nothing', async () => {
    const { room, storage, join } = world(FAST)
    const a = join(conn('a'))
    const before = md(room.doc)
    await expect(
      room.applyServer({ kind: 'suggestions' }, ({ doc, adapter, kind }) => {
        adapter.applyMarkdown(doc, `${md(doc)}\nHalf.\n`, kind, 'ignored')
        throw new Error('refused after writing')
      }),
    ).rejects.toThrow('refused after writing')
    expect(md(room.doc)).toBe(before)
    expect(md(a.doc)).toBe(before)
    expect(storage.rows).toEqual([])
  })

  test('a change stored before its Markdown copy is written rejects with ServerChangeStoredError, and every connection has it', async () => {
    const { room, storage, join } = world(FAST)
    const a = join(conn('a'))
    storage.materializeMode = 'fail'
    const err = await room.applyServer({ kind: 'suggestions', ref: 's-1' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nStored, not copied.\n`, kind, 'ignored')).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerChangeStoredError)
    expect(err).toMatchObject({ code: 'unavailable' })
    expect(storage.rows).toHaveLength(1)
    expect(md(a.doc)).toContain('Stored, not copied.')
    // the copy follows once the database answers again
    storage.materializeMode = 'ok'
    expect(await room.materialize()).toBeGreaterThan(1)
    expect(storage.markdown).toContain('Stored, not copied.')
  })

  test('a held room does not unload while a change runs; released, it unloads after the idle time (SPC-04)', async () => {
    const { room, storage, unloaded } = world({ ...FAST, roomUnloadMs: 20 })
    // the idle unload was due (no connection), then a server change took the room
    room.releaseIfUnused()
    room.hold()
    await tick(60)
    expect(room.closing).toBe(false)
    expect(unloaded).toEqual([])
    const out = await room.applyServer({ kind: 'suggestions', ref: 's-2' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nHeld.\n`, kind, 'ignored'))
    expect(out.changed).toBe(true)
    expect(storage.markdown).toContain('Held.')
    // a second holder keeps it too
    room.hold()
    room.release()
    await tick(60)
    expect(unloaded).toEqual([])
    room.release()
    await tick(60)
    expect(unloaded).toEqual([room])
  })

  test('a change stored while the room starts closing still gets its Markdown copy', async () => {
    const { room, storage } = world(FAST)
    const store = storage.store.bind(storage)
    let open!: () => void
    const gate = new Promise<void>((resolve) => (open = resolve))
    storage.store = async (...args: Parameters<typeof store>) => {
      await gate
      return store(...args)
    }
    const change = room.applyServer({ kind: 'suggestions' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${md(doc)}\nStored while closing.\n`, kind, 'ignored'))
    await tick(5)
    const unloading = room.unload('idle')
    open()
    await change
    await unloading
    expect(storage.rows).toHaveLength(1)
    expect(storage.markdown).toContain('Stored while closing.')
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
