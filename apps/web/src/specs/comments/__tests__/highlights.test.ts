/**
 * SPC-05: comment highlights on `EditorState` (no DOM): which threads are drawn and where, that a highlight is an
 * underlined range plus a marker button (never colour alone), that the highlight keeps covering the same words while
 * text is typed before and inside it, the anchor a selection gives, and Ctrl/Cmd+Alt+M.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { ySyncPlugin } from '@tiptap/y-tiptap'
import { SPEC_COLLAB_FIELD, specSchema, yjsAdapter, type CollabDoc, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { fakeEditor } from '../../suggestions/__tests__/fake-editor'
import { commentDecorations, markerLabel, commentHighlightsKey, installCommentHighlights, isNewCommentShortcut, nextOnTheLine, placeThreads, selectionAnchor, type RangeAnchor } from '../CommentHighlights'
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

describe('which threads are highlighted, and where', () => {
  test('open threads on a range, placed in one read; resolved, whole-document and missing ones are not', () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account')
    const resolved = anchored(ydoc, state, 'five failed attempts', { status: 'resolved' })
    const whole = thread({ anchor: { type: 'document' } })
    const gone = thread({ anchor: { type: 'range', start: { item: null, assoc: 0 }, end: { item: null, assoc: -1 }, quote: { exact: 'not in the document', prefix: '', suffix: '' } } })
    let calls = 0
    const placed = placeThreads([lock, resolved, whole, gone], state.doc, (anchors) => {
      calls++
      return yjsAdapter.resolveAnchors(ydoc, KIND, anchors as never)
    })
    expect(calls).toBe(1)
    expect([...placed.keys()]).toEqual([lock.id])
    expect(textAt(state, placed.get(lock.id)!)).toBe('lock the account')
    // a place outside the document (a stale answer) is left out
    expect(placeThreads([lock], state.doc, () => [{ from: 1, to: state.doc.content.size + 5 }]).size).toBe(0)
  })

  test('a highlight is an underlined range and a marker button named after who wrote it; the open thread is drawn stronger', () => {
    const { ydoc, state } = shared()
    const a = anchored(ydoc, state, 'lock the account')
    const b = anchored(ydoc, state, 'Nothing else', { comments: [] })
    a.comments.push({ ...a.comments[0]!, id: `${a.comments[0]!.id}-2` })
    const placed = placeThreads([a, b], state.doc, (anchors) => yjsAdapter.resolveAnchors(ydoc, KIND, anchors as never))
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

  test('when the mode changes the whole text is drawn anew before the highlights watch it again: they find their places', async () => {
    const { ydoc, state } = shared()
    const lock = anchored(ydoc, state, 'lock the account')
    const store = storeWith([lock])
    store.upsert(lock)
    const { editor, view, plugins } = fakeEditor(state)
    installCommentHighlights(editor as never, { store, kind: KIND, t, onOpen: () => undefined, keys: null })
    // what ProseMirror does when a plugin is registered: the views are made again, the shared document's first, which
    // replaces the text with the same text
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, view.state.doc.content))
    expect(commentHighlightsKey.getState(view.state)!.placed.size).toBe(0)
    const highlights = plugins().find((p) => p.spec.key === commentHighlightsKey)!
    const drawn = highlights.spec.view!(view as never)
    await Promise.resolve()
    const placed = commentHighlightsKey.getState(view.state)!.placed.get(lock.id)
    expect(placed && textAt(view.state, placed)).toBe('lock the account')
    drawn.update!(view as never, state)
    expect(store.placed().get(lock.id)).toEqual(placed)
    drawn.destroy!()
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
