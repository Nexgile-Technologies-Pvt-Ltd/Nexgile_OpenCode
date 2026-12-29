import { describe, expect, test } from 'bun:test'
import * as Y from 'yjs'
import { StoredState } from '../stored-state.ts'

const text = (d: Y.Doc) => d.getText('t').toString()

function edits(): { doc: Y.Doc; updates: Uint8Array[] } {
  const doc = new Y.Doc()
  const updates: Uint8Array[] = []
  doc.on('update', (u: Uint8Array) => updates.push(u))
  return { doc, updates }
}

describe('StoredState (SPC-02)', () => {
  test('reads the state plus the updates applied since, and folds them into one state', () => {
    const { doc, updates } = edits()
    doc.getText('t').insert(0, 'Stored.')
    const s = new StoredState(Y.encodeStateAsUpdate(doc))
    doc.getText('t').insert(7, ' More.')
    doc.getText('t').delete(0, 1)
    for (const u of updates.slice(1)) s.apply(u)
    expect(s.read(text)).toBe(text(doc))
    // folded: read again from one state
    expect(s.read(text)).toBe('tored. More.')
    expect(s.bytes).toBe(Y.encodeStateAsUpdate(doc).byteLength)
  })

  test('an update whose dependency comes later waits in the state, as in a Y.Doc', () => {
    const { doc, updates } = edits()
    doc.getText('t').insert(0, 'a')
    doc.getText('t').insert(1, 'b')
    doc.getText('t').insert(2, 'c')
    const s = new StoredState(Y.encodeStateAsUpdate(new Y.Doc()))
    s.apply(updates[0]!)
    s.apply(updates[2]!)
    expect(s.read(text)).toBe('a')
    s.apply(updates[1]!)
    expect(s.read(text)).toBe('abc')
  })

  test('folds at once past foldAfterBytes, and the document it reads is not kept', () => {
    const { doc, updates } = edits()
    const s = new StoredState(Y.encodeStateAsUpdate(new Y.Doc()), 64)
    for (let i = 0; i < 40; i++) doc.getText('t').insert(i, 'x')
    for (const u of updates) s.apply(u)
    // the 40 single-character updates are well over 64 bytes, folded into one state of far fewer
    expect(s.bytes).toBeLessThan(updates.reduce((n, u) => n + u.byteLength, 0))
    let seen: Y.Doc | null = null
    expect(s.read((d) => ((seen = d), text(d)))).toBe('x'.repeat(40))
    expect((seen as unknown as Y.Doc).isDestroyed).toBe(true)
  })

  test('loadInto makes a document of the state with the updates since; it can be changed without a trace in the state', () => {
    const { doc, updates } = edits()
    doc.getText('t').insert(0, 'Stored.')
    const s = new StoredState(Y.encodeStateAsUpdate(doc))
    doc.getText('t').insert(7, ' More.')
    doc.getText('t').insert(13, ' Last.')
    // the last one waits for the one before it
    s.apply(updates[2]!)
    const early = new Y.Doc()
    s.loadInto(early)
    expect(text(early)).toBe('Stored.')
    s.apply(updates[1]!)
    const origins: unknown[] = []
    const copy = new Y.Doc()
    copy.on('update', (_u: Uint8Array, origin: unknown) => origins.push(origin))
    s.loadInto(copy, 'load')
    expect(text(copy)).toBe('Stored. More. Last.')
    expect(new Set(origins)).toEqual(new Set(['load']))
    expect(Y.encodeStateAsUpdate(copy)).toEqual(Y.encodeStateAsUpdate(doc))
    copy.getText('t').insert(0, 'Changed. ')
    expect(s.read(text)).toBe('Stored. More. Last.')
  })
})
