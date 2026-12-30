/**
 * SPC-02 M2 (steps 7 and 8) with storage in memory: the Markdown copy follows the stored updates (debounced, at
 * most every max, never ahead of storage), the size limit, retries, a gone document, the handlers of new revisions
 * and the automatic versions. The database side is collab.integration.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { SPECS_COLLAB_CLOSE_CODES as CLOSE } from '@nexgile/platform-client'
import { SPEC_COLLAB_FIELD, yjsAdapter } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { offDocumentMaterialized, onDocumentMaterialized, runMaterializedHandlers, type DocumentMaterialized } from '../materialize.ts'
import { appendLine, conn, DOC, KIND, md, ORG, PROJECT, SEED, SPEC, syncMsg, tick, unloadRooms, updateOf, world } from './room-helpers.ts'

afterEach(unloadRooms)

async function until(check: () => boolean, what: string, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(2)
  }
}

/** Fast timers: commits every 5 ms, the copy 20 ms after the last stored update, versions after 50 ms idle. */
const FAST = { groupCommitMs: 5, materializeDebounceMs: 20, materializeMaxMs: 10_000, versionsAutoIdleSeconds: 60, versionsAutoMaxSeconds: 600 }

describe('the Markdown copy', () => {
  test('follows the stored updates once they stop, with the last writer as actor, and reports the new revision', async () => {
    const { room, storage, join, revisions } = world(FAST)
    const a = join(conn('a'))
    const b = join(conn('b'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'From A.')))
    room.receive(b, syncMsg(2, appendLine(b.doc, 'From B.')))
    await until(() => storage.materialized.length === 1, 'one copy')
    await tick(40)
    expect(storage.materialized.length).toBe(1)
    expect(storage.materialized[0]?.markdown).toBe(md(room.doc))
    expect(storage.materialized[0]?.actorUserId).toBe('b')
    expect(room.revision).toBe(2)
    expect(revisions).toEqual([{ orgId: ORG, projectId: PROJECT, specId: SPEC, documentId: DOC, kind: KIND, revision: 2 }])
  })

  test('while typing goes on, a copy is written at most every materializeMaxMs', async () => {
    const { room, storage, join } = world({ ...FAST, materializeDebounceMs: 1000, materializeMaxMs: 40 })
    const a = join(conn('a'))
    for (let i = 0; i < 20; i++) {
      room.receive(a, syncMsg(2, appendLine(a.doc, `Line ${i}.`)))
      await tick(10)
    }
    // 200 ms of typing without a 1 s pause: the max period wrote copies meanwhile
    expect(storage.materialized.length).toBeGreaterThanOrEqual(2)
    expect(storage.materialized.length).toBeLessThanOrEqual(8)
  })

  test('never holds text that is not stored: nothing is written while the database refuses the updates', async () => {
    const { room, storage, join } = world(FAST)
    const a = join(conn('a'))
    storage.mode = 'fail'
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Not stored yet.')))
    await tick(80)
    expect(storage.materialized).toEqual([])
    storage.mode = 'ok'
    await until(() => storage.materialized.length === 1, 'the copy after the store')
    expect(storage.materialized[0]?.markdown).toContain('Not stored yet.')
  })

  test('a room that starts with updates which nobody copied writes the copy itself, as whoever stored them would have (SOU-3)', async () => {
    const other = world(FAST)
    const a = other.join(conn('a'))
    other.storage.materializeMode = 'fail'
    other.room.receive(a, syncMsg(2, appendLine(a.doc, 'Typed before the end.')))
    await until(() => other.storage.rows.length === 1, 'the stored update')
    // its process ends here, without the copy; the next one finds the update and the old text
    await other.room.unload('unavailable')
    const { storage } = other
    storage.materializeMode = 'ok'
    const stored = () => storage.rows.map((r) => ({ id: r.id, update: r.update }))
    const uncopied = [
      { actorUserId: 'a', source: 'person' as const, sourceRef: null },
      { actorUserId: 'b', source: 'server' as const, sourceRef: { kind: 'suggestions', ref: 's1' } },
    ]
    const read = world(FAST, { updates: stored() }, storage)
    await tick(60)
    expect(storage.materialized).toEqual([])
    expect(read.revisions).toEqual([])
    const next = world(FAST, { updates: stored(), uncopied }, storage)
    await until(() => storage.materialized.length === 1, 'the copy')
    expect(storage.materialized[0]?.markdown).toContain('Typed before the end.')
    expect(storage.materialized[0]?.actorUserId).toBe('b')
    expect(next.revisions).toHaveLength(1)
    // a copy that has them all stays as it is, and a server change finds it up to date
    const third = world({ ...FAST, materializeDebounceMs: 60_000 }, { updates: stored(), uncopied }, storage)
    await third.room.applyServer({ kind: 'suggestions', actorUserId: 'c' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${adapter.toMarkdown(doc, kind)}\nFrom the server.\n`, kind, 'server'))
    expect(storage.materialized.map((m) => m.actorUserId)).toEqual(['b', 'c'])
  })

  test('a failing write is retried', async () => {
    const { room, storage, join, entries } = world({ ...FAST, materializeMaxMs: 30 })
    const a = join(conn('a'))
    storage.materializeMode = 'fail'
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Eventually.')))
    await until(() => entries().some((e) => e.event === 'specs.collab.materialize_failed'), 'a failure')
    storage.materializeMode = 'ok'
    await until(() => storage.materialized.length === 1, 'the retry')
  })

  test('over SPECS_MAX_DOCUMENT_BYTES: updates that add content close with 4413, deletions pass, and it lifts once small again', async () => {
    const { room, storage, join, rejected } = world(FAST)
    const a = join(conn('a'))
    const b = join(conn('b'))
    storage.materializeMode = 'too_large'
    room.receive(a, syncMsg(2, appendLine(a.doc, 'The straw.')))
    await until(() => room.tooLarge, 'too large')
    room.receive(a, syncMsg(2, appendLine(a.doc, 'One more.')))
    expect(a.closedWith?.code).toBe(CLOSE.tooLarge)
    expect(rejected).toEqual(['too_large'])
    // a deletion is taken
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(room.doc))
    const before = md(room.doc)
    const del = updateOf(b.doc, () => deleteLastBlock(b.doc))
    storage.materializeMode = 'ok'
    room.receive(b, syncMsg(2, del))
    expect(b.closedWith).toBeNull()
    expect(md(room.doc)).not.toBe(before)
    await until(() => !room.tooLarge, 'under the limit again')
  })

  test('over SPECS_MAX_DOCUMENT_BYTES: typing sent with a larger deletion is taken, typing that grows it is not', async () => {
    const { room, storage, join, rejected } = world(FAST)
    const a = join(conn('a'))
    room.receive(a, syncMsg(2, appendLine(a.doc, `A long paragraph to delete later: ${'x'.repeat(200)}`)))
    storage.materializeMode = 'too_large'
    room.receive(a, syncMsg(2, appendLine(a.doc, 'The straw.')))
    await until(() => room.tooLarge, 'too large')
    // what a browser sends after a 4413: what was typed meanwhile and the deletion, as one update
    const b = join(conn('b'))
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(room.doc))
    const before = md(room.doc)
    const both = updateOf(b.doc, () => yjsAdapter.applyMarkdown(b.doc, `${md(b.doc).replace(/A long paragraph[^\n]*\n/, '')}\nTyped while refused.\n`, KIND, 'editor'))
    room.receive(b, syncMsg(2, both))
    expect(b.closedWith).toBeNull()
    expect(rejected).toEqual([])
    expect(md(room.doc)).toContain('Typed while refused.')
    expect(md(room.doc)).not.toContain('A long paragraph')
    expect(md(room.doc).length).toBeLessThan(before.length)
    // typing that makes it larger, even with a deletion among it, is still refused
    const c = join(conn('c'))
    Y.applyUpdate(c.doc, Y.encodeStateAsUpdate(room.doc))
    const grows = updateOf(c.doc, () => yjsAdapter.applyMarkdown(c.doc, `${md(c.doc).replace('The straw.', '')}\n${'y'.repeat(300)}\n`, KIND, 'editor'))
    room.receive(c, syncMsg(2, grows))
    expect(c.closedWith?.code).toBe(CLOSE.tooLarge)
    expect(rejected).toEqual(['too_large'])
    expect(md(room.doc)).not.toContain('yyyy')
  })

  test('a document that is gone when the copy is written unloads the room (4404)', async () => {
    const { room, storage, join } = world(FAST)
    const a = join(conn('a'))
    storage.materializeMode = 'gone'
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Into the void.')))
    await until(() => a.closedWith !== null, 'closed')
    expect(a.closedWith?.code).toBe(CLOSE.documentGone)
  })
})

/** Deletes the last block of a document (an update with a delete set only). */
function deleteLastBlock(doc: Y.Doc): void {
  const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
  fragment.delete(fragment.length - 1, 1)
}

describe('onDocumentMaterialized', () => {
  test('a name is registered once; every handler runs and a failing one is logged, not thrown', async () => {
    const seen: string[] = []
    onDocumentMaterialized('test.first', async (e) => {
      seen.push(`first ${e.revision}`)
    })
    onDocumentMaterialized('test.broken', async () => {
      throw new Error('handler bug')
    })
    onDocumentMaterialized('test.last', async (e) => {
      seen.push(`last ${e.revision}`)
    })
    try {
      expect(() => onDocumentMaterialized('test.first', async () => undefined)).toThrow('registered twice')
      expect(() => onDocumentMaterialized('Not A Name', async () => undefined)).toThrow('is not a handler name')
      const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
      const e: DocumentMaterialized = { orgId: ORG, projectId: PROJECT, specId: SPEC, documentId: DOC, kind: KIND, revision: 9 }
      await runMaterializedHandlers(e, logger)
      expect(seen).toEqual(['first 9', 'last 9'])
      expect(entries().filter((l) => l.event === 'specs.collab.materialize_handler_failed').map((l) => l.handler)).toEqual(['test.broken'])
    } finally {
      for (const n of ['test.first', 'test.broken', 'test.last']) offDocumentMaterialized(n)
    }
  })

  test('stored updates that leave the Markdown as it was reach only the handlers registered with unchanged (SPC-04)', async () => {
    const seen: string[] = []
    onDocumentMaterialized('test.revisions', async (e) => {
      seen.push(`revisions ${e.revision} ${e.markdownChanged ?? 'new'}`)
    })
    onDocumentMaterialized(
      'test.every',
      async (e) => {
        seen.push(`every ${e.revision} ${e.markdownChanged ?? 'new'}`)
      },
      { unchanged: true },
    )
    try {
      const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
      const e: DocumentMaterialized = { orgId: ORG, projectId: PROJECT, specId: SPEC, documentId: DOC, kind: KIND, revision: 4 }
      await runMaterializedHandlers(e, logger)
      await runMaterializedHandlers({ ...e, markdownChanged: false }, logger)
      expect(seen).toEqual(['revisions 4 new', 'every 4 new', 'every 4 false'])
    } finally {
      for (const n of ['test.revisions', 'test.every']) offDocumentMaterialized(n)
    }
  })
})

describe('automatic versions', () => {
  test('exactly one `auto` version after the idle period following changes', async () => {
    const { room, storage, join } = world({ ...FAST, versionsAutoIdleSeconds: 0.05 })
    const a = join(conn('a'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'One.')))
    await tick(10)
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Two.')))
    await until(() => storage.versions.length === 1, 'a version')
    await tick(120)
    expect(storage.versions.length).toBe(1)
    expect(storage.versions[0]?.kind).toBe('auto')
    expect(storage.versions[0]?.markdown).toBe(md(room.doc))
  })

  test('continuous change gets a version at least every versionsAutoMaxSeconds', async () => {
    const { room, storage, join } = world({ ...FAST, versionsAutoIdleSeconds: 10, versionsAutoMaxSeconds: 0.06 })
    const a = join(conn('a'))
    for (let i = 0; i < 20; i++) {
      room.receive(a, syncMsg(2, appendLine(a.doc, `Line ${i}.`)))
      await tick(10)
    }
    expect(storage.versions.length).toBeGreaterThanOrEqual(2)
  })

  test('a room that unloads with changes since its last version writes one first', async () => {
    const { room, storage, join, unloaded } = world({ ...FAST, roomUnloadMs: 10 })
    const a = join(conn('a'))
    room.receive(a, syncMsg(2, appendLine(a.doc, 'Before the unload.')))
    room.leave(a)
    await until(() => unloaded.length === 1, 'unloaded')
    expect(storage.versions.map((v) => v.kind)).toEqual(['auto'])
    expect(storage.markdown).toContain('Before the unload.')
  })

  test('no change, no version', async () => {
    const { room, storage, join, unloaded } = world({ ...FAST, roomUnloadMs: 10 })
    const a = join(conn('a'))
    room.leave(a)
    await until(() => unloaded.length === 1, 'unloaded')
    expect(storage.versions).toEqual([])
    expect(storage.markdown).toBe(SEED)
  })
})
