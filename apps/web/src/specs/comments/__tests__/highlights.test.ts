/**
 * SPC-05: comment highlights on `EditorState` (no DOM): which threads are drawn and where, that a highlight is an
 * underlined range plus a marker button (never colour alone), that the highlight keeps covering the same words while
 * text is typed before and inside it, the anchor a selection gives, and Ctrl/Cmd+Alt+M.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { ySyncPlugin, ySyncPluginKey } from '@tiptap/y-tiptap'
import { applyUpdate, encodeStateAsUpdate, XmlElement, XmlText, type XmlFragment } from 'yjs'
import { SPEC_COLLAB_FIELD, specSchema, yjsAdapter, type CollabDoc, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { fakeEditor } from '../../suggestions/__tests__/fake-editor'
import { commentDecorations, markerLabel, commentHighlightsKey, installCommentHighlights, isNewCommentShortcut, nextOnTheLine, placeThreads, selectionAnchor, settledPlaces, type RangeAnchor } from '../CommentHighlights'
import { createCommentStore } from '../store'
import { t, thread } from './fixtures'

const KIND: SpecDocumentKind = 'requirements'
const MARKDOWN = '# Requirements\n\n## Requirement 1: Sign in\n\nAfter five failed attempts the service must lock the account for 15 minutes.\n\nNothing else here.\n'

function shared(): { ydoc: CollabDoc; state: EditorState } {
  const ydoc = yjsAdapter.fromMarkdown(MARKDOWN, KIND)
  const state = EditorState.create({ schema: specSchema(KIND), doc: yjsAdapter.read(ydoc, KIND), plugins: [ySyncPlugin(ydoc.getXmlFragment(SPEC_COLLAB_FIELD))] })
  return { ydoc, state }
}

function rangeOf(state: EditorState, words: string): { from: number; to: number } {
  let found: { from: number; to: number } | null = null
  state.doc.descendants((node, pos) => {
    if (found || !node.isText) return !found
    const at = node.text!.indexOf(words)
    if (at >= 0) found = { from: pos + at, to: pos + at + words.length }
    return false
  })
  if (!found) throw new Error(`no ${words}`)
  return found
}

const textAt = (state: EditorState, r: { from: number; to: number }) => state.doc.textBetween(r.from, r.to)

function anchored(ydoc: CollabDoc, state: EditorState, words: string, extra: Partial<SpecCommentThread> = {}): SpecCommentThread {
  const { from, to } = rangeOf(state, words)
  const a = yjsAdapter.anchorAt(ydoc, KIND, from, to)
  return thread({ anchor: { type: 'range', start: a.start, end: a.end, quote: a.quote } as RangeAnchor, ...extra })
}

function storeWith(threads: SpecCommentThread[]) {
  const client = { call: async () => ({ items: threads, nextCursor: null }) } as never
  return createCommentStore({ client, orgId: 'o', documentId: 'd', subscribe: (() => () => undefined) as never })
}

/** What somebody types into the shared document in front of `words`, or `cut` letters that they take away there. */
function write(ydoc: CollabDoc, words: string, text: string, cut = 0): void {
  const texts: XmlText[] = []
  const walk = (node: XmlFragment | XmlElement) => {
    for (const one of node.toArray()) if (one instanceof XmlText) texts.push(one)
      else if (one instanceof XmlElement) walk(one)
  }
  walk(ydoc.getXmlFragment(SPEC_COLLAB_FIELD))
  const found = texts.find((one) => one.toString().includes(words))!
  const at = found.toString().indexOf(words)
  if (cut > 0) found.delete(at, cut)
  if (text) found.insert(at, text)
}

describe('which threads are highlighted, and where', () => {
  test('open threads on a range, placed in one read; resolved, whole-document and missing ones are not', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account')
    const resolved = anchored(ydoc, state, 'five failed attempts', { status: 'resolved' })
    const whole = thread({ anchor: { type: 'document' } })
    const gone = thread({ anchor: { type: 'range', start: { item: null, assoc: 0 }, end: { item: null, assoc: -1 }, quote: { exact: 'not in the document', prefix: '', suffix: '' } } })
    let calls = 0
    const placed = placeThreads([lock, resolved, whole, gone], state.doc, (on) => {
      calls++
      return yjsAdapter.resolveAnchors(ydoc, KIND, on.map((x) => x.anchor) as never)
    })
    expect(calls).toBe(1)
    expect([...placed.keys()]).toEqual([lock.id])
    expect(textAt(state, placed.get(lock.id)!)).toBe('lock the account')
    // the settled one that the person reads is there too
    const read = placeThreads([lock, resolved, whole], state.doc, (on) => yjsAdapter.resolveAnchors(ydoc, KIND, on.map((x) => x.anchor) as never), resolved.id)
    expect([...read.keys()]).toEqual([lock.id, resolved.id])
    expect(textAt(state, read.get(resolved.id)!)).toBe('five failed attempts')
    // a place outside the document (a stale answer) is left out
    expect(placeThreads([lock], state.doc, () => [{ from: 1, to: state.doc.content.size + 5 }]).size).toBe(0)
  })

  test('the settled ones have their place for the list, with what stands there today; open ones and those whose text is gone are left out', () => {
    const { ydoc, state } = shared()
    const settled = { status: 'resolved' } as const
    const [later, minutes, open, gone] = [anchored(ydoc, state, 'Nothing else', settled), anchored(ydoc, state, '15 minutes', settled), anchored(ydoc, state, 'lock the account'), anchored(ydoc, state, 'five failed attempts', settled)]
    write(ydoc, '15', '5', 2)
    write(ydoc, 'five failed attempts', '', 'five failed attempts'.length)
    const now = EditorState.create({ schema: specSchema(KIND), doc: yjsAdapter.read(ydoc, KIND), plugins: [ySyncPlugin(ydoc.getXmlFragment(SPEC_COLLAB_FIELD))] })
    const places = settledPlaces(now, KIND, [later, minutes, open, gone])
    expect([...places.keys()]).toEqual([later.id, minutes.id])
    expect(places.get(minutes.id)!.textNow).toBe('5 minutes')
    expect(places.get(later.id)!.textNow).toBeUndefined()
    expect(places.get(minutes.id)!.from).toBeLessThan(places.get(later.id)!.from)
    // an editor that no shared text is behind
    expect(settledPlaces(EditorState.create({ schema: specSchema(KIND) }), KIND, [later]).size).toBe(0)
  })

  test('a highlight is an underlined range and a marker button named after who wrote it; the open thread is drawn stronger', () => {
    const { ydoc, state } = shared()
    const a = anchored(ydoc, state, 'lock the account')
    const b = anchored(ydoc, state, 'Nothing else', { comments: [] })
    a.comments.push({ ...a.comments[0]!, id: `${a.comments[0]!.id}-2` })
    const placed = placeThreads([a, b], state.doc, (on) => yjsAdapter.commentPlaces(ydoc, KIND, on.map((x) => x.anchor) as never) as never)
    const opened: string[] = []
    const set = commentDecorations(state.doc, placed, new Map([a, b].map((x) => [x.id, x])), a.id, t, (id) => opened.push(id))
    const all = set.find()
    const inline = all.filter((d) => (d as unknown as { type: { attrs?: Record<string, string> } }).type.attrs)
    const attrs = inline.map((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs)
    expect(attrs).toEqual([
      { class: 'spec-comment-range spec-comment-range-active', 'data-comment-thread': a.id },
      { class: 'spec-comment-range', 'data-comment-thread': b.id },
    ])
    expect(inline.map((d) => textAt(state, d))).toEqual(['lock the account', 'Nothing else'])
    const markers = all.filter((d) => d.from === d.to)
    expect(markers.map((d) => d.from)).toEqual([placed.get(a.id)!.from, placed.get(b.id)!.from])
    expect(markers.map((d) => d.spec.key)).toEqual([`comment-marker-${a.id}-a-2`, `comment-marker-${b.id}-i-0`])
    // two comments: the first one's author and one more
    expect([a, b, { ...a, comments: a.comments.slice(0, 1) }].map((x) => markerLabel(x, t))).toEqual(['Comment by Ana Silva and 1 more. Open the thread.', 'Comment. Open the thread.', 'Comment by Ana Silva. Open the thread.'])
  })

  test('while text is typed before and inside it, the highlight keeps covering the same words; deleted words drop it', () => {
    const { ydoc, state: start } = shared()
    const lock = anchored(ydoc, start, 'lock the account')
    const store = storeWith([lock])
    store.upsert(lock)
    const { editor, view } = fakeEditor(start)
    // the plugin places with the shared document behind the state
    const off = installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
    const placed = () => commentHighlightsKey.getState(view.state)!.placed.get(lock.id)
    expect(textAt(view.state, placed()!)).toBe('lock the account')
    let random = 7
    const next = () => (random = (random * 48271) % 2147483647) / 2147483647
    const pick = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo))
    for (let i = 0; i < 50; i++) {
      const r = placed()!
      const line = view.state.doc.resolve(r.from).start()
      const op = next()
      // typed before it, typed inside it, or a letter before it deleted
      if (op < 0.4) view.dispatch(view.state.tr.insertText('x', pick(line, r.from + 1)))
      else if (op < 0.7) view.dispatch(view.state.tr.insertText('x', pick(r.from + 1, r.to)))
      else if (r.from - line > 5) {
        const at = pick(line, r.from - 1)
        view.dispatch(view.state.tr.delete(at, at + 1))
      }
    }
    expect(textAt(view.state, placed()!).replace(/x/g, '')).toBe('lock the account')
    view.dispatch(view.state.tr.delete(placed()!.from, placed()!.to))
    expect(placed()).toBeUndefined()
    off()
    expect(commentHighlightsKey.getState(view.state)).toBeUndefined()
  })

  test('what somebody else writes comes as a whole block in the place of the one before: the highlight stays at its words', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account')
    const store = storeWith([lock])
    store.upsert(lock)
    const { editor, view } = fakeEditor(state)
    installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
    write(ydoc, 'five failed', 'the first ')
    const now = yjsAdapter.read(ydoc, KIND)
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, now.content).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    const { placed, decorations } = commentHighlightsKey.getState(view.state)!
    expect(view.state.doc.textContent).toContain('After the first five failed')
    expect(textAt(view.state, placed.get(lock.id)!)).toBe('lock the account')
    expect(decorations.find().filter((one) => one.from < one.to).map((one) => textAt(view.state, one))).toEqual(['lock the account'])
  })

  test('when the mode changes the whole text is drawn anew before the highlights watch it again: they find their places', async () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account')
    const store = storeWith([lock])
    store.upsert(lock)
    const { editor, view, plugins } = fakeEditor(state)
    installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
    // what ProseMirror does when a plugin is registered: the views are made again, the shared document's first, which
    // replaces the text with the same text: nothing moves
    const before = commentHighlightsKey.getState(view.state)!.placed
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, view.state.doc.content))
    expect(commentHighlightsKey.getState(view.state)!.placed).toEqual(before)
    const highlights = plugins().find((p) => p.spec.key === commentHighlightsKey)!
    const drawn = highlights.spec.view!(view as never)
    await Promise.resolve()
    const placed = commentHighlightsKey.getState(view.state)!.placed.get(lock.id)
    expect(placed && textAt(view.state, placed)).toBe('lock the account')
    drawn.update!(view as never, state)
    expect(store.placed().get(lock.id)).toEqual(placed)
    drawn.destroy!()
  })

  test('who opens a settled thread sees its text marked; who settles the open one in front of them does not', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account')
    const store = storeWith([lock])
    store.upsert({ ...lock, status: 'resolved' })
    const { editor, view } = fakeEditor(state)
    installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
    const isMarked = () => {
      view.dispatch(view.state.tr.setMeta(commentHighlightsKey, true))
      return commentHighlightsKey.getState(view.state)!.placed.has(lock.id)
    }
    expect(isMarked()).toBe(false)
    store.select(lock.id)
    expect(isMarked()).toBe(true)
    store.upsert({ ...lock, status: 'open' })
    expect(isMarked()).toBe(true)
    store.upsert({ ...lock, status: 'resolved' })
    expect(isMarked()).toBe(false)
    // closed and opened again: it is an old one now
    store.select(null)
    expect(isMarked()).toBe(false)
    store.select(lock.id)
    expect(isMarked()).toBe(true)
  })

  test('a resolved thread loses its highlight when the threads are read again; reopened, it is back', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account')
    const store = storeWith([lock])
    store.upsert(lock)
    const { editor, view } = fakeEditor(state)
    installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
    const rebuild = () => view.dispatch(view.state.tr.setMeta(commentHighlightsKey, true))
    expect(commentHighlightsKey.getState(view.state)!.placed.has(lock.id)).toBe(true)
    store.upsert({ ...lock, status: 'resolved' })
    rebuild()
    expect(commentHighlightsKey.getState(view.state)!.placed.size).toBe(0)
    expect(commentHighlightsKey.getState(view.state)!.decorations.find()).toEqual([])
    store.upsert({ ...lock, status: 'open' })
    rebuild()
    expect(commentHighlightsKey.getState(view.state)!.placed.has(lock.id)).toBe(true)
  })
})

describe('the answer to a comment changes the text', () => {
  function drawn() {
    const { ydoc, state } = shared()
    const wait = anchored(ydoc, state, '15 minutes')
    const store = storeWith([wait])
    store.upsert(wait)
    const { editor, view, plugins } = fakeEditor(state)
    installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
    const highlights = plugins().find((p) => p.spec.key === commentHighlightsKey)!.spec.view!(view as never)
    /** What somebody does in the shared document, as this page shows it. */
    const change = (what: (tr: EditorState['tr']) => void) => {
      const before = view.state
      yjsAdapter.edit(ydoc, KIND, what, 'somebody')
      view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, yjsAdapter.read(ydoc, KIND).content).setMeta(ySyncPluginKey, { isChangeOrigin: true, binding: null }))
      view.dispatch(view.state.tr.setMeta(commentHighlightsKey, true))
      highlights.update!(view as never, before)
    }
    const place = () => store.placed().get(wait.id)
    return { change, place, on: () => { const at = place(); return at && textAt(view.state, at) }, view, store, wait }
  }
  const find = (tr: EditorState['tr'], words: string) => rangeOf({ doc: tr.doc } as EditorState, words)

  test('it stands on the new words, and the thread learns which those are', () => {
    const { change, place, on } = drawn()
    expect([on(), place()!.textNow]).toEqual(['15 minutes', undefined])
    change((tr) => { const { from, to } = find(tr, '15 minutes'); tr.insertText('an hour', from, to) })
    expect([on(), place()!.textNow]).toEqual(['an hour', 'an hour'])
    change((tr) => { const { from, to } = find(tr, 'an hour'); tr.insertText('15 minutes', from, to) })
    expect([on(), place()!.textNow]).toEqual(['15 minutes', undefined])
    change((tr) => { const { from, to } = find(tr, ' for 15 minutes'); tr.delete(from, to) })
    expect(place()).toBeUndefined()
  })

  test('words that moved to another line are followed there, so that they may change there too', () => {
    const { change, place, on } = drawn()
    change((tr) => {
      const line = tr.doc.child(2)
      const at = tr.doc.child(0).nodeSize + tr.doc.child(1).nodeSize
      tr.insert(tr.doc.content.size, line)
      tr.delete(at, at + line.nodeSize)
    })
    expect([on(), place()!.textNow]).toEqual(['15 minutes', undefined])
    change((tr) => { const { from, to } = find(tr, '15 minutes'); tr.insertText('one day', from, to) })
    expect([on(), place()!.textNow]).toEqual(['one day', 'one day'])
  })
})

describe('RVW-4: a change whose words are others by now', () => {
  const offer = { change: 'replace' as const, text: 'warn the account', label: 'Warn first' }

  test('a letter typed inside its words makes it old, one typed beside them does not; taken away again it fits again', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account', { kind: 'unclear', offer })
    const plain = anchored(ydoc, state, 'five failed', { kind: 'unclear' })
    const settled = anchored(ydoc, state, 'Nothing else', { kind: 'unclear', offer, status: 'resolved' })
    const store = storeWith([lock, plain, settled])
    for (const one of [lock, plain, settled]) store.upsert(one)
    const old = () => {
      const now = EditorState.create({ schema: specSchema(KIND), doc: yjsAdapter.read(ydoc, KIND), plugins: [ySyncPlugin(ydoc.getXmlFragment(SPEC_COLLAB_FIELD))] })
      const { editor, view } = fakeEditor(now)
      installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
      return [...commentHighlightsKey.getState(view.state)!.outdated]
    }
    expect(old()).toEqual([])
    write(ydoc, 'the service must', 'then ')
    write(ydoc, ' for 15 minutes', ' at once')
    expect(old()).toEqual([])
    write(ydoc, 'failed attempts', 'x')
    write(ydoc, 'else here', 'x')
    expect(old()).toEqual([])
    write(ydoc, 'the account', 'x')
    expect(old()).toEqual([lock.id])
    write(ydoc, 'xthe account', '', 1)
    expect(old()).toEqual([])
    // words that are gone are no words to change
    write(ydoc, 'lock the account', '', 'lock the account'.length)
    expect(old()).toEqual([lock.id])
  })

  test('SOU-2: the answers of a flag are old as soon as its words are others, also those of a flag that offers nothing itself', () => {
    const { ydoc, state } = shared()
    const flag = (question: unknown) => ({ says: 'x', wrote: '', question, kept: false, alsoOn: [] }) as never
    const asks = anchored(ydoc, state, 'lock the account', { kind: 'contradicts', flag: flag({ madeAt: '2026-12-30T10:00:00.000Z', text: 'Which?', answers: [], recommended: null }) })
    const says = anchored(ydoc, state, 'failed attempts', { kind: 'missing', flag: flag(null) })
    const store = storeWith([asks, says])
    for (const one of [asks, says]) store.upsert(one)
    const old = () => {
      const now = EditorState.create({ schema: specSchema(KIND), doc: yjsAdapter.read(ydoc, KIND), plugins: [ySyncPlugin(ydoc.getXmlFragment(SPEC_COLLAB_FIELD))] })
      const { editor, view } = fakeEditor(now)
      installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
      return [...commentHighlightsKey.getState(view.state)!.outdated]
    }
    expect(old()).toEqual([])
    write(ydoc, 'the account', 'x')
    write(ydoc, 'attempts', 'x')
    expect(old()).toEqual([asks.id])
  })

  test('while the page still reads the text nothing is old: a passage that has not come yet, or half of it', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account', { kind: 'unclear', offer })
    const store = storeWith([lock])
    store.upsert(lock)
    const old = (doc: CollabDoc) => {
      const now = EditorState.create({ schema: specSchema(KIND), doc: yjsAdapter.read(doc, KIND), plugins: [ySyncPlugin(doc.getXmlFragment(SPEC_COLLAB_FIELD))] })
      const { editor, view } = fakeEditor(now)
      installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
      return [...commentHighlightsKey.getState(view.state)!.outdated]
    }
    const page = yjsAdapter.createDoc()
    expect(old(page), 'an empty page').toEqual([])
    // another person's line comes before the text
    const other = yjsAdapter.fromMarkdown('# Requirements\n\nA line.\n', KIND)
    applyUpdate(page, encodeStateAsUpdate(other))
    expect(old(page), 'a page with other text').toEqual([])
    applyUpdate(page, encodeStateAsUpdate(ydoc))
    expect(old(page), 'all of it').toEqual([])
    write(ydoc, 'the account', 'x')
    applyUpdate(page, encodeStateAsUpdate(ydoc))
    expect(old(page), 'and a change of its words').toEqual([lock.id])
  })

  test('the page is told once', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account', { kind: 'unclear', offer })
    const store = storeWith([lock])
    store.upsert(lock)
    let told = 0
    store.subscribe(() => told++)
    for (let i = 0; i < 3; i++) store.setPlaced(new Map(), new Set([lock.id]))
    expect([told, [...store.outdated()]]).toEqual([1, [lock.id]])
    store.setPlaced(new Map())
    expect([told, store.outdated().size]).toEqual([2, 0])
  })
})

describe('somebody types in a text with comments', () => {
  test('a list of them is told once the places stand still, what stands beside a line at each key', async () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account')
    const store = storeWith([lock])
    store.upsert(lock)
    const { editor, view, plugins } = fakeEditor(state)
    installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
    const drawn = plugins()
      .find((p) => p.spec.key === commentHighlightsKey)!
      .spec.view!(view as never)
    const told = { list: 0, line: 0 }
    const off = [store.subscribe(() => told.list++), store.subscribePlaces(() => told.line++)]
    const version = store.version()
    const { from } = store.placed().get(lock.id)!
    const put = (tr: typeof view.state.tr) => {
      const before = view.state
      view.dispatch(tr)
      drawn.update!(view as never, before)
    }
    for (let i = 1; i <= 5; i++) {
      put(view.state.tr.insertText('x', 1))
      expect(store.placed().get(lock.id)!.from).toBe(from + i)
      expect([told.list, told.line]).toEqual([0, i])
    }
    // below the last comment nothing moves
    put(view.state.tr.insertText('x', view.state.doc.content.size - 1))
    expect([told.list, told.line, store.version()]).toEqual([0, 5, version])
    // what is read again says that they stand still: once, also where they are the same
    const all = commentHighlightsKey.getState(view.state)!
    store.setPlaced(all.placed, all.outdated, false)
    store.setPlaced(new Map(all.placed), all.outdated, false)
    expect([told.list, told.line, store.version()]).toEqual([1, 6, version + 1])
    // the words of a comment go: the list hears of it at once
    const { from: start, to } = store.placed().get(lock.id)!
    put(view.state.tr.delete(start, to))
    expect([told.list, store.placed().size]).toEqual([2, 0])
    for (const stop of off) stop()
    put(view.state.tr.insertText('x', 1))
    expect([told.list, told.line]).toEqual([2, 7])
    drawn.destroy!()
  })
})

describe('RVW-5: the answer that a person looks at, drawn where it would go', () => {
  const change = { change: 'replace' as const, text: 'warn first' }
  const world = (ydoc: CollabDoc, threads: SpecCommentThread[], preview: Parameters<ReturnType<typeof storeWith>['setPreview']>[0]) => {
    const store = storeWith(threads)
    for (const one of threads) store.upsert(one)
    store.setPreview(preview)
    return () => {
      const now = EditorState.create({ schema: specSchema(KIND), doc: yjsAdapter.read(ydoc, KIND), plugins: [ySyncPlugin(ydoc.getXmlFragment(SPEC_COLLAB_FIELD))] })
      const { editor, view } = fakeEditor(now)
      installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
      const value = commentHighlightsKey.getState(view.state)!
      const drawn = value.decorations.find().filter((one) => String((one as never as { type: { attrs?: { class?: string } } }).type.attrs?.class ?? '').includes('spec-answer-old'))
      return { old: value.isPreviewOld, struck: drawn.map((one) => textAt(view.state, one)) }
    }
  }

  test('an answer of the agent stands at the words that it was written for, until they are others', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account', { kind: 'unclear' })
    // the question was written for more words than the comment marks
    const wide = anchored(ydoc, state, 'must lock the account').anchor
    const draw = world(ydoc, [lock], { threadId: lock.id, anchor: wide, change, isOwn: false })
    expect(draw()).toEqual({ old: false, struck: ['must lock the account'] })
    write(ydoc, 'the account', 'x')
    expect(draw()).toEqual({ old: true, struck: [] })
  })

  test('own words are for what stands there now, also when the answers of the agent fit no more: all of the new words', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account', { kind: 'unclear' })
    const draw = world(ydoc, [lock], { threadId: lock.id, anchor: lock.anchor, change, isOwn: true })
    expect(draw()).toEqual({ old: false, struck: ['lock the account'] })
    // typed anew, as an editor writes it: what the old and the new words share stays, here one letter
    write(ydoc, 'ock the account', '', 'ock the account'.length)
    write(ydoc, ' for 15 minutes', 'et nobody in')
    expect(draw()).toEqual({ old: true, struck: ['let nobody in'] })
  })

  test('nothing is drawn while no answer is chosen, and for a comment on the whole page', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account', { kind: 'unclear' })
    const whole = thread({ kind: 'missing', anchor: { type: 'document' } })
    expect(world(ydoc, [lock], { threadId: lock.id, anchor: lock.anchor, change: null, isOwn: false })().struck).toEqual([])
    expect(world(ydoc, [whole], { threadId: whole.id, anchor: null, change, isOwn: true })().struck).toEqual([])
  })
})

describe('several comments on one line', () => {
  /** Markers as the browser draws them: `top` is where each stands, and those of one line stand at the same place. */
  const drawn = (tops: Record<string, number>, open: string | null) => {
    const content = { querySelectorAll: () => markers }
    const markers = Object.entries(tops).map(([id, top]) => ({
      dataset: { commentMarker: id },
      getAttribute: (name: string) => (name === 'aria-pressed' ? String(id === open) : null),
      getBoundingClientRect: () => ({ top }),
      closest: () => content,
    }))
    return (id: string) => nextOnTheLine(markers.find((m) => m.dataset.commentMarker === id) as unknown as HTMLElement)
  }

  test('a click on their markers, which lie on each other, opens the first and then the next', () => {
    const tops = { a: 100, b: 100.4, c: 100, elsewhere: 126 }
    // the mouse always lands on the topmost one, which is the last
    expect([null, 'a', 'b', 'c'].map((open) => drawn(tops, open)('c'))).toEqual(['a', 'b', 'c', 'a'])
    expect(drawn(tops, 'elsewhere')('c')).toBe('a')
  })

  test('a comment that is alone on its line is opened, whatever is open elsewhere', () => {
    expect([null, 'a', 'elsewhere'].map((open) => drawn({ a: 100, elsewhere: 126 }, open)('elsewhere'))).toEqual(['elsewhere', 'elsewhere', 'elsewhere'])
  })
})

describe('starting a comment', () => {
  test('a selection gives an anchor of the shared document with its quote; none gives the whole document', () => {
    const { state } = shared()
    const { from, to } = rangeOf(state, 'lock the account')
    const draft = selectionAnchor(KIND, state, from, to)
    expect(draft).not.toBe('tooLong')
    expect(draft && draft !== 'tooLong' && draft.quote).toBe('lock the account')
    expect(draft && draft !== 'tooLong' && draft.anchor.type).toBe('range')
    expect(selectionAnchor(KIND, state, from, from)).toEqual({ anchor: { type: 'document' }, quote: '' })
    // an editor not bound to a shared document has nothing to anchor to
    const plain = EditorState.create({ schema: specSchema(KIND), doc: state.doc })
    expect(selectionAnchor(KIND, plain, from, to)).toBeNull()
  })

  test('more text than a quote holds is refused with a reason', () => {
    const long = `# Requirements\n\n${'word '.repeat(1200)}\n`
    const ydoc = yjsAdapter.fromMarkdown(long, KIND)
    const state = EditorState.create({ schema: specSchema(KIND), doc: yjsAdapter.read(ydoc, KIND), plugins: [ySyncPlugin(ydoc.getXmlFragment(SPEC_COLLAB_FIELD))] })
    expect(selectionAnchor(KIND, state, 1, state.doc.content.size - 1)).toBe('tooLong')
  })

  test('Ctrl+Alt+M, or Cmd+Option+M on macOS, whatever character Option makes', () => {
    const key = (o: Partial<KeyboardEvent>) => ({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, code: 'KeyM', key: 'm', ...o })
    expect(isNewCommentShortcut(key({ ctrlKey: true, altKey: true }), false)).toBe(true)
    expect(isNewCommentShortcut(key({ metaKey: true, altKey: true, key: 'µ' }), true)).toBe(true)
    expect(isNewCommentShortcut(key({ ctrlKey: true, altKey: true }), true)).toBe(false)
    expect(isNewCommentShortcut(key({ ctrlKey: true, altKey: true, shiftKey: true }), false)).toBe(false)
    expect(isNewCommentShortcut(key({ ctrlKey: true }), false)).toBe(false)
    expect(isNewCommentShortcut(key({ ctrlKey: true, altKey: true, code: 'KeyN', key: 'n' }), false)).toBe(false)
  })

  test('the shortcut starts a comment on the selection for people who may comment, and not from a text box', () => {
    const { state: start } = shared()
    const { from, to } = rangeOf(start, 'lock the account')
    const { editor, view } = fakeEditor(start.apply(start.tr.setSelection(TextSelection.create(start.doc, from, to))))
    Object.defineProperty(editor, 'state', { get: () => view.state })
    const listeners = new Map<string, (e: unknown) => void>()
    const keys = { addEventListener: (type: string, fn: (e: unknown) => void) => void listeners.set(type, fn), removeEventListener: (type: string) => void listeners.delete(type) }
    const drafts: unknown[] = []
    const store = storeWith([])
    const off = installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, onNewComment: (d) => drafts.push(d), keys: keys as never })
    let prevented = 0
    const press = (target: unknown) => listeners.get('keydown')!({ ctrlKey: true, altKey: true, metaKey: false, shiftKey: false, code: 'KeyM', key: 'm', target, preventDefault: () => prevented++ })
    press({ tagName: 'DIV' })
    expect(drafts).toHaveLength(1)
    expect((drafts[0] as { quote: string }).quote).toBe('lock the account')
    expect(prevented).toBe(1)
    press({ tagName: 'TEXTAREA' })
    expect(drafts).toHaveLength(1)
    off()
    expect(listeners.size).toBe(0)
    // without the right to comment the shortcut does nothing
    const offViewer = installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: keys as never })
    press({ tagName: 'DIV' })
    expect(drafts).toHaveLength(1)
    offViewer()
  })
})
