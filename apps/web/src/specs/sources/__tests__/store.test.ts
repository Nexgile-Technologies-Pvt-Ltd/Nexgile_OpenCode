/**
 * TRC-1.3: the sources of an open document: read page by page, again after an event of this document only, a decision
 * about a suggestion, a stored text a source moved in and the window's focus; a person's own change before the event;
 * a refusal that shows nothing, a failure that keeps what is shown; and the marks that follow the text.
 */
import { describe, expect, test } from 'bun:test'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { PlatformApiError, type RequirementSource } from '@nexgile/platform-client'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { en } from '../../__tests__/fixtures'
import { groupSources } from '../model'
import { sourceMarksKey } from '../source-marks'
import { createSourcesStore, type SourcesClient, type SourcesStore } from '../store'
import { followSources, startAddingSource, type SourcesEditor } from '../useRequirementSources'
import { A, B, DOCUMENT, markdownOf, ORG, places, PROJECT, source, stateOf, text } from './fixtures'

const tick = (ms = 5) => new Promise((done) => setTimeout(done, ms))

type Answer = RequirementSource[] | Error | (() => Promise<RequirementSource[]>)

/** A service whose list is what `answer` says now, `page` to a page. */
function service(answer: { now: Answer }, page = 500) {
  const calls: Array<Record<string, unknown>> = []
  const client = {
    call: async (id: string, input: { query: Record<string, unknown> }) => {
      calls.push({ id, ...input.query })
      const now = typeof answer.now === 'function' ? await answer.now() : answer.now
      if (now instanceof Error) throw now
      const from = Number(input.query.cursor ?? 0)
      return { items: now.slice(from, from + page), nextCursor: from + page < now.length ? String(from + page) : null }
    },
  } as unknown as SourcesClient
  return { client, calls }
}

function watched(answer: { now: Answer }, page?: number) {
  const { client, calls } = service(answer, page)
  let listener: ((event: ProjectEvent) => void) | null = null
  const focus: Array<() => void> = []
  const store = createSourcesStore({
    client,
    orgId: ORG,
    documentId: DOCUMENT,
    settleMs: 1,
    onEvent: (_org, _project, l) => {
      listener = l
      return () => (listener = null)
    },
    win: { addEventListener: (_: string, l: () => void) => focus.push(l), removeEventListener: () => focus.splice(0) } as unknown as Window,
  })
  const event = (type: string, documentId: string | null = DOCUMENT) => listener?.({ type, documentId } as unknown as ProjectEvent)
  return { store, calls, event, focus, listening: () => listener !== null }
}

const refused = (status: number, code: 'feature_disabled' | 'not_found' | 'internal') => new PlatformApiError({ status, code, message: code, requestId: 'r' })

describe('the list', () => {
  test('all of it, page by page, what counts apart from what waits with a suggestion', async () => {
    const all = [source(), source({ anchor: '1.2', anchorText: B }), source({ state: 'proposed', suggestionId: '00000000-0000-4000-8000-000000000001' })]
    const { store, calls } = watched({ now: all }, 2)
    await store.refresh()
    expect(calls.map((c) => [c.id, c.state, c.cursor ?? null])).toEqual([['specs.sources.list', 'all', null], ['specs.sources.list', 'all', '2']])
    expect([store.snapshot().status, store.snapshot().active.length, store.snapshot().proposed.length]).toEqual(['ready', 2, 1])
  })

  test('read again for events of this document, once for several, not for another document or a comment; and on focus', async () => {
    const { store, calls, event, focus, listening } = watched({ now: [source()] })
    const stop = store.watch(PROJECT)
    await store.refresh()
    for (const type of ['requirement_source.changed', 'suggestion.changed', 'requirement_source.changed']) event(type)
    await tick()
    expect(calls).toHaveLength(2)
    event('requirement_source.changed', '00000000-0000-4000-8000-0000000000ff')
    event('comment.changed')
    event('document.changed')
    await tick()
    expect(calls).toHaveLength(2)
    focus[0]!()
    await tick()
    expect(calls).toHaveLength(3)
    stop()
    expect([listening(), focus.length]).toEqual([false, 0])
  })

  test('read again when a text is stored in which a source has moved, until the service says so too', async () => {
    const own = source({ anchor: '1.1', anchorText: B })
    const answer: { now: Answer } = { now: [own] }
    const { store, calls, event } = watched(answer)
    store.watch(PROJECT)
    store.setText(places(text([1, B])))
    await store.refresh()
    event('document.changed')
    await tick()
    expect(calls).toHaveLength(1)
    store.setText(places(text([1, A], [2, B])))
    expect(store.snapshot().places.get(own.id)?.anchor).toBe('1.2')
    event('document.changed')
    await tick()
    expect(calls).toHaveLength(2)
    answer.now = [{ ...own, anchor: '1.2' }]
    event('document.changed')
    await tick()
    event('document.changed')
    await tick()
    expect(calls).toHaveLength(3)
  })

  test("this person's own change shows at once, and a list that was on its way does not undo it", async () => {
    const [first, second] = [source(), source({ anchor: '1.2', anchorText: B })]
    const answer: { now: Answer } = { now: [first] }
    const { store } = watched(answer)
    store.setText(places(text([1, A], [2, B])))
    await store.refresh()
    let send: (items: RequirementSource[]) => void = () => undefined
    answer.now = () => new Promise((done) => (send = done))
    const reading = store.refresh()
    await tick()
    store.put(second)
    expect(store.snapshot().active.map((s) => s.id)).toEqual([first.id, second.id])
    expect(store.snapshot().places.get(second.id)?.anchor).toBe('1.2')
    answer.now = [first, second]
    send([first])
    await reading
    expect(store.snapshot().active.map((s) => s.id)).toEqual([first.id, second.id])
    store.drop(first.id)
    expect(store.snapshot().active.map((s) => s.id)).toEqual([second.id])
  })

  test('the kill switch or no right: nothing is shown; a failure before the first list is one, after it keeps what is shown', async () => {
    const answer: { now: Answer } = { now: refused(500, 'internal') }
    const { store } = watched(answer)
    await store.refresh()
    expect(store.snapshot().status).toBe('error')
    answer.now = [source()]
    await store.refresh()
    expect([store.snapshot().status, store.snapshot().error]).toEqual(['ready', null])
    answer.now = new TypeError('offline')
    await store.refresh()
    expect([store.snapshot().status, store.snapshot().active.length]).toEqual(['ready', 1])
    for (const error of [refused(403, 'feature_disabled'), refused(404, 'not_found')]) {
      answer.now = error
      await store.refresh()
      expect([store.snapshot().status, store.snapshot().active.length]).toEqual(['off', 0])
    }
  })
})

/** An editor as far as the marks need one. */
function standIn(markdown: string) {
  let state: EditorState = stateOf(markdown)
  const listeners = new Set<() => void>()
  let dispatched = 0
  const dispatch = (tr: Transaction) => {
    dispatched++
    state = state.apply(tr)
    if (tr.docChanged) for (const l of [...listeners]) l()
  }
  const editor = {
    get state() {
      return state
    },
    view: { dispatch },
    isDestroyed: false,
    on: (_: string, l: () => void) => listeners.add(l),
    off: (_: string, l: () => void) => listeners.delete(l),
  } as unknown as SourcesEditor
  const marks = () => sourceMarksKey.getState(state)!.decorations.find().map((d) => [d.spec.sourceAnchor, d.spec.count])
  return { editor, dispatch, marks, state: () => state, listeners, dispatched: () => dispatched }
}

describe('the marks follow the text', () => {
  const t = (key: string, values?: Record<string, unknown>) => en(key, values)
  const follow = (at: ReturnType<typeof standIn>, store: SourcesStore, report: (error: unknown) => void = () => undefined) => followSources(at.editor, store, 'requirements', { t, report, open: () => undefined, debounceMs: 1 })

  test('no source: the text is not read; the first one, a new one and one taken away', async () => {
    const answer: { now: Answer } = { now: [] }
    const { store } = watched(answer)
    const at = standIn(text([1, A], [2, B]))
    const stop = follow(at, store)
    await store.refresh()
    await tick()
    expect([store.snapshot().anchors, at.dispatched()]).toEqual([null, 0])
    const own = source({ anchor: '1.2', anchorText: B })
    store.put(own)
    await tick()
    expect(at.marks()).toEqual([['1.2', 1]])
    store.put(source())
    await tick()
    expect(at.marks()).toEqual([['1.1', 1], ['1.2', 1]])
    store.drop(own.id)
    await tick()
    expect(at.marks()).toEqual([['1.1', 1]])
    expect(markdownOf(at.state())).toBe(text([1, A], [2, B]))
    stop()
    expect([at.marks(), at.listeners.size]).toEqual([[], 0])
  })

  test('a criterion written above it: the mark stays with its words, under the new number', async () => {
    const { store } = watched({ now: [source({ anchor: '1.1', anchorText: B })] })
    const at = standIn(text([1, B]))
    follow(at, store)
    await store.refresh()
    await tick()
    expect(at.marks()).toEqual([['1.1', 1]])
    const next = stateOf(text([1, A], [2, B])).doc
    at.dispatch(at.state().tr.replaceWith(0, at.state().doc.content.size, next.content))
    await tick()
    expect(at.marks()).toEqual([['1.2', 1]])
    expect(groupSources(store.snapshot().active, store.snapshot().places, store.snapshot().anchors!).map((g) => g.place?.text)).toEqual([B])
  })

  test('Add source reads the text, and starts at the place of the caret, or at none when it was never put anywhere', () => {
    const { store } = watched({ now: [] })
    const at = standIn(text([1, A], [2, B]))
    startAddingSource(at.editor, store, 'requirements')
    expect([store.snapshot().adding?.anchor, store.snapshot().anchors?.length]).toEqual([null, 6])
    const pos = at.state().doc.textBetween(0, at.state().doc.content.size, '\0', '\0').length
    expect(pos).toBeGreaterThan(0)
    let inB = 0
    at.state().doc.descendants((node, p) => {
      if (node.isText && node.text!.includes('gift')) inB = p + 5
    })
    const editor = { state: { ...at.editor.state, doc: at.state().doc, selection: { from: inB } } } as unknown as SourcesEditor
    startAddingSource(editor, store, 'requirements')
    expect(store.snapshot().adding?.anchor).toBe('1.2')
    store.stopAdding()
    expect(store.snapshot().adding).toBeNull()
  })
})
