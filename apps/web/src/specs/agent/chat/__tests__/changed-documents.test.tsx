/**
 * The agent's box on the new screens (LIV-5), without a browser: which documents are being written, how each one stands, the lines
 * while the agent works and after it, the numbers of the open document from its text, what a decision about every document did for Undo,
 * and the box as drawn for people who decide and who do not. How it fills while the agent works is in `e2e/specs/specs-review-dock.e2e.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatChangedDocument, AgentChatChanges, DecideAgentChatChangesResult } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { changedDocumentName } from '../../../suggestions/dock-model'
import { AgentChangesCardView, documentState, linesOf, type AgentChangesCardViewProps } from '../AgentChangesCard'
import { counted, createChangesStore, decidedParts, outcomeWords, withOpenDocument, type ChangesClient } from '../changes'
import { changesStoreFor, LIVE_SETTLE_MS, resetLiveChanges, watchChanges } from '../changes-live'
import { writtenNow, writtenOf } from '../written-documents'
import { ANSWER, answer, at, helper, PLACE, readDocument, searchCode, step } from './progress-fixtures'

const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const docId = (n: number) => `01a2273d-97a2-7000-9e62-0000000000d${n}`
const write = (position: number, n: number, over: Parameters<typeof step>[1] = {}) => readDocument(position, n, { kind: 'write', ...over })
const counts = (over: Partial<AgentChatChangedDocument['suggestions']> = {}) => ({ pending: 0, accepted: 0, rejected: 0, withdrawn: 0, outdated: 0, ...over })
const changed = (n: number, over: Partial<AgentChatChangedDocument> = {}): AgentChatChangedDocument => ({
  documentId: docId(n), specId: docId(9), specSlug: `document-${n}`, specName: `Document ${n}`, kind: 'requirements', name: null, title: 'Requirements', locked: false,
  suggestions: counts({ pending: 4 }), comments: 0, adds: 3, takes: 1, firstChangeAt: at(1), lastChangeAt: at(2), ...over,
})
const all = (...documents: AgentChatChangedDocument[]): AgentChatChanges => ({ chatId: CHAT, documents, truncated: false, canDecide: true, canComment: true }) as AgentChatChanges

describe('which documents the agent writes now', () => {
  test('the one that it is writing; it stays until the agent begins something else', () => {
    expect(writtenNow([write(1, 1, { state: 'running' })]).map((d) => d.id)).toEqual([docId(1)])
    expect(writtenNow([write(1, 1)]).map((d) => d.id)).toEqual([docId(1)])
    expect(writtenNow([write(1, 1), write(2, 2)]).map((d) => d.id)).toEqual([docId(2)])
    expect(writtenNow([write(1, 1), searchCode(2, { state: 'running' })])).toEqual([])
    expect(writtenNow([readDocument(1, 1)])).toEqual([])
    expect(writtenNow([])).toEqual([])
  })
  test('the order is the one of the steps, not of the answer; a write that failed is none', () => {
    expect(writtenNow([searchCode(2), write(1, 1)])).toEqual([])
    expect(writtenNow([write(1, 1, { state: 'failed' })])).toEqual([])
  })
  test('helpers write at the same time, each document once', () => {
    const [a, b] = [helper(1).id, helper(2).id]
    expect(writtenNow([write(1, 1, { helper: a }), write(2, 2, { helper: b }), searchCode(3)]).map((d) => d.id)).toEqual([docId(1), docId(2)])
    expect(writtenNow([write(1, 1, { helper: a }), write(2, 1, { helper: b })])).toHaveLength(1)
    expect(writtenNow([write(1, 1, { helper: a }), write(2, 2, { helper: b }), searchCode(3, { helper: a })]).map((d) => d.id)).toEqual([docId(2)])
  })
  test('of an answer that goes on only; how many were written makes the box read them again', () => {
    const items = [write(1, 1), write(2, 2), write(3, 2, { state: 'running' })]
    const steps = { [ANSWER]: { items, reading: false, failed: false } }
    expect(writtenOf([answer()], steps)).toEqual({ now: writtenNow(items), count: 2 })
    expect(writtenOf([answer({ status: 'done' })], steps)).toEqual({ now: [], count: 0 })
    expect(writtenOf([answer()], undefined)).toEqual({ now: [], count: 0 })
    expect(writtenOf([], steps)).toEqual({ now: [], count: 0 })
  })
})

test('how a document stands', () => {
  const none = new Set<string>()
  const state = (over: Partial<AgentChatChangedDocument>, writing: ReadonlySet<string> = none) => documentState(changed(1, over), writing)
  expect(state({}, new Set([docId(1)]))).toBe('writing')
  expect(state({}, new Set([docId(2)]))).toBe('waits')
  expect(state({ suggestions: counts({ pending: 1, accepted: 3 }) })).toBe('waits')
  expect(state({ suggestions: counts({ accepted: 1 }) })).toBe('decided')
  expect(state({ suggestions: counts({ rejected: 1, withdrawn: 2 }), comments: 1 })).toBe('decided')
  expect(state({ suggestions: counts(), comments: 1 })).toBe('commented')
  expect(state({ suggestions: counts({ withdrawn: 2 }) })).toBe('none')
})

describe('the lines of the box', () => {
  const name = (d: Parameters<typeof changedDocumentName>[0]) => changedDocumentName(d, t)
  test('the documents that changed, then one whose first change is being written, which is not twice there', () => {
    const changes = all(changed(1), changed(2, { kind: 'design', title: 'Design', adds: 0, takes: 2 }))
    const lines = linesOf(changes, writtenNow([write(1, 2, { helper: 'a' }), write(2, 3, { helper: 'b' })]), PLACE, name)
    expect(lines.map((l) => [l.name, l.state, l.adds, l.takes])).toEqual([['Document 1', 'waits', 3, 1], ['Document 2 (design)', 'writing', 0, 2], ['Document 3', 'writing', 0, 0]])
    expect(lines.map((l) => l.href)).toEqual([`/o/acme/specs/SHOP/s/document-1/requirements?chat=${CHAT}`, `/o/acme/specs/SHOP/s/document-2/design?chat=${CHAT}`, null])
    expect(lines[1]!.full).toBe('Document 2 › Design')
  })
  test('before the first change is there, the document that is written stands alone; with nothing there is no line', () => {
    expect(linesOf(null, writtenNow([write(1, 1)]), PLACE, name).map((l) => l.state)).toEqual(['writing'])
    expect(linesOf(null, [], PLACE, name)).toEqual([])
  })
  test('the open document counts as its text says it, the others as the server does', () => {
    const open = { documentId: docId(1), changes: [{ id: 'a', isAdding: true, chatId: CHAT }, { id: 'b', isAdding: false, chatId: CHAT }, { id: 'c', isAdding: true, chatId: null }] }
    const lines = linesOf(withOpenDocument(all(changed(1), changed(2)), open), [], PLACE, name)
    expect(lines.map((l) => [l.adds, l.takes])).toEqual([[1, 1], [3, 1]])
    // the last one went from the text: all is decided there, before the server says so
    const last = withOpenDocument(all(changed(1, { suggestions: counts({ pending: 1, accepted: 3 }) })), { documentId: docId(1), changes: [] })
    expect(linesOf(last, [], PLACE, name)[0]!.state).toBe('decided')
    const same = all(changed(1))
    expect(withOpenDocument(same, null)).toBe(same)
  })
})

test('a decision about every document: the documents where something was decided, each with one of its changes, for Undo', () => {
  const result = { decision: 'accept', documents: [
    { documentId: docId(1), outcome: 'decided', code: null, decided: ['s1', 's2'], skipped: [] },
    { documentId: docId(2), outcome: 'decided', code: null, decided: [], skipped: [{ id: 's3', reason: 'already_decided' }] },
    { documentId: docId(8), outcome: 'decided', code: null, decided: ['s9'], skipped: [] },
  ] } as unknown as DecideAgentChatChangesResult
  expect(decidedParts(result, [changed(1), changed(2)], { name: (d) => d.specName!, href: () => null })).toEqual([{ documentId: docId(1), name: 'Document 1', href: null, id: 's1', count: 2 }])
})

test('the numbers in a sentence are words of their language, and an outcome is one sentence and what was left', () => {
  expect(counted(t, 'en', { suggestions: 1200, documents: 1 })).toEqual({ suggestions: '1,200 suggestions', documents: '1 document' })
  expect(outcomeWords({ decision: 'accept', summary: { key: 'specs.agent.chat.changes.outcome.requestFailed', values: {} }, lines: [] }, t, 'en')).toHaveLength(1)
})

test('deciding answers with what the server decided, and with nothing when it failed or nothing could be decided', async () => {
  const store = (decide: () => unknown, changes = all(changed(1))) => {
    const client = { call: async (id: string) => (id === 'specs.agentChats.decideChanges' ? decide() : changes) } as unknown as ChangesClient
    return createChangesStore(client, { orgId: 'o', chatId: CHAT })
  }
  const answered = { decision: 'accept', documents: [] }
  const good = store(() => answered)
  await good.reload()
  expect(await good.decide('accept', null)).toEqual(answered as unknown as DecideAgentChatChangesResult)
  const broken = store(() => { throw new Error('no answer') })
  await broken.reload()
  expect(await broken.decide('accept', null)).toBeNull()
  expect(broken.snapshot().outcome).not.toBeNull()
  const nothing = store(() => answered, all(changed(1, { locked: true })))
  await nothing.reload()
  expect(await nothing.decide('accept', null)).toBeNull()
})

describe('kept up to date', () => {
  /** The project's event stream and the window of a page, as far as the reading needs them. */
  class Stream {
    static made: Stream[] = []
    readyState = 0
    onopen: ((ev: unknown) => void) | null = null
    onmessage: ((ev: { data: string; lastEventId?: string }) => void) | null = null
    onerror: ((ev: unknown) => void) | null = null
    constructor() {
      Stream.made.push(this)
    }
    close() {
      this.readyState = 2
    }
    says(id: number, type: string) {
      this.onmessage?.({ data: JSON.stringify({ id: String(id), type, verb: 'specs.suggestion.created', objectType: 'suggestion', objectId: docId(1), at: at(1) }), lastEventId: String(id) })
    }
  }
  const before = { EventSource: Object.getOwnPropertyDescriptor(globalThis, 'EventSource'), window: Object.getOwnPropertyDescriptor(globalThis, 'window') }
  let page: EventTarget
  beforeEach(() => {
    page = new EventTarget()
    Stream.made = []
    Object.defineProperty(globalThis, 'EventSource', { value: Stream, configurable: true, writable: true })
    Object.defineProperty(globalThis, 'window', { value: page, configurable: true, writable: true })
  })
  afterEach(() => {
    resetLiveChanges()
    for (const [name, was] of Object.entries(before)) {
      if (was) Object.defineProperty(globalThis, name, was)
      else Reflect.deleteProperty(globalThis, name)
    }
  })
  const start = () => {
    let reads = 0
    const client = { call: async () => (reads++, all(changed(1, { suggestions: counts({ pending: reads }) }))) } as unknown as ChangesClient
    const target = { orgId: 'o', chatId: CHAT }
    const store = changesStoreFor(client, target)
    return { store, target, reads: () => reads, waiting: () => store.snapshot().changes?.documents[0]?.suggestions.pending ?? null }
  }
  const settled = () => Bun.sleep(LIVE_SETTLE_MS + 60)

  test('an event about a change is read soon; several of one decision are one read; an event about something else is none', async () => {
    const box = start()
    const stop = watchChanges(box.target, 'p')
    await settled()
    expect([box.reads(), box.waiting()]).toEqual([1, 1])
    const stream = Stream.made[0]!
    stream.says(11, 'suggestion.changed')
    stream.says(12, 'suggestion.changed')
    stream.says(13, 'comment.changed')
    await settled()
    expect([box.reads(), box.waiting()]).toEqual([2, 2])
    stream.says(14, 'work_item.changed')
    await settled()
    expect(box.reads()).toBe(2)
    stop()
  })

  test('read again when the window gets the focus back, and when the stream comes back after a drop', async () => {
    const box = start()
    const stop = watchChanges(box.target, 'p')
    const stream = Stream.made[0]!
    stream.readyState = 1
    stream.onopen?.({})
    await settled()
    expect(box.reads()).toBe(1)
    page.dispatchEvent(new Event('focus'))
    await settled()
    expect(box.reads()).toBe(2)
    stream.readyState = 0
    stream.onerror?.({})
    await settled()
    expect(box.reads()).toBe(2)
    stream.readyState = 1
    stream.onopen?.({})
    await settled()
    expect(box.reads()).toBe(3)
    stop()
  })

  test('the box and the bar read once for both; when the last of them goes nothing is read any more', async () => {
    const box = start()
    const [first, second] = [watchChanges(box.target, 'p'), watchChanges(box.target, 'p')]
    await settled()
    expect([box.reads(), Stream.made.length]).toEqual([1, 1])
    first()
    Stream.made[0]!.says(21, 'suggestion.changed')
    await settled()
    expect(box.reads()).toBe(2)
    Stream.made[0]!.says(22, 'suggestion.changed')
    second()
    page.dispatchEvent(new Event('focus'))
    await settled()
    expect(box.reads()).toBe(2)
    expect(watchChanges({ orgId: 'o', chatId: 'nobody asked for it' }, 'p')()).toBeUndefined()
  })
})

describe('the box as drawn', () => {
  const lines = linesOf(all(changed(1), changed(2, { suggestions: counts({ accepted: 2 }), adds: 0, takes: 0 }), changed(3, { locked: true, adds: 2, takes: 0 })), [], PLACE, (d) => changedDocumentName(d, t))
  const entry = (id: string) => ({ id, label: id, onSelect: () => undefined })
  const box = (over: Partial<AgentChangesCardViewProps> = {}) => render(createElement(AgentChangesCardView, { lines, chatId: CHAT, isTruncated: false, whoDecides: false, menu: [{ id: 'everywhere', label: 'All', entries: [entry('accept-everywhere')] }], outcome: [], undo: null, isUndoing: false, onUndo: () => undefined, ...over }))

  test('how many documents and changes, and each line with its name, its numbers and its state in words', () => {
    const html = box()
    const words = textOf(html)
    expect(words).toContain('3 documents changed')
    expect(html).toContain('data-changed-total="6"')
    expect(words).toContain('6 changes')
    expect(html.match(/data-changed-state="[a-z]+"/g)).toEqual(['data-changed-state="waits"', 'data-changed-state="decided"', 'data-changed-state="waits"'])
    for (const said of ['waits for you, 3 added, 1 replaced or removed', 'all decided', '2 added']) expect(words).toContain(said)
    expect(words).toContain('+3')
    expect(words).toContain('−1')
    expect(html).toContain('data-changed-locked')
    expect(html).toContain('data-changed-menu')
  })

  test('who may not decide reads who can, and has no menu', () => {
    const html = box({ whoDecides: true, menu: [{ id: 'everywhere', label: 'All', entries: [] }] })
    expect(html).not.toContain('data-changed-menu')
    expect(html).toContain('data-changed-who-decides')
    expect(textOf(html)).toContain('waits for a decision')
    expect(textOf(html)).not.toContain('waits for you')
  })

  test('while a document is written there is no "All changes decided"; it can not be opened before it has a change', () => {
    const writing = linesOf(null, writtenNow([write(1, 1)]), PLACE, (d) => changedDocumentName(d, t))
    const html = box({ lines: writing })
    expect(textOf(html)).toContain('being written')
    expect(html).not.toContain('data-changed-sum')
    expect(html).not.toContain('data-changed-link')
  })

  test('all decided, what came of it and Undo; the box goes when nothing is left to say', () => {
    const html = box({ lines: [lines[1]!], outcome: ['Accepted 4 suggestions.', 'One was changed.'], undo: 'Undo: 4 changes accepted in Document 1' })
    expect(textOf(html)).toContain('All changes decided')
    expect(textOf(html)).toContain('One was changed.')
    expect(html).toContain('title="Undo: 4 changes accepted in Document 1"')
    expect(box({ outcome: ['x'], undo: 'Undo', isUndoing: true })).toContain('aria-busy="true"')
    expect(box({ lines: [] })).toBe('')
    expect(textOf(box({ lines: [], outcome: ['2 changes in Document 1 wait again.'] }))).toContain('wait again')
  })

  test('more documents than fit are said as more than; a long list can be scrolled with the keyboard', () => {
    expect(textOf(box({ isTruncated: true }))).toContain('More than 3 documents changed')
    const many = Array.from({ length: 9 }, (_, i) => ({ ...lines[0]!, documentId: docId(i) }))
    expect(box({ lines: many })).toMatch(/<ul[^>]*tabindex="0"/)
    expect(box()).not.toMatch(/<ul[^>]*tabindex="0"/)
  })
})
