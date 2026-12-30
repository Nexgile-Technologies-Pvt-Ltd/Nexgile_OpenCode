/**
 * EDT-2: stepping through the suggestions with the filters, the keys, whose a suggestion is, Next document's query and link, and the
 * filters as the panel and the address share them.
 */
import { describe, expect, test } from 'bun:test'
import type { Suggestion } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import {
  currentIndex,
  NO_REVIEW_FILTERS,
  nextDocumentHref,
  pendingDocumentsQuery,
  reviewAuthor,
  reviewFiltersOf,
  reviewKeyLabel,
  reviewKeyOf,
  reviewList,
  stepIndex,
  withReviewFilters,
  type ReviewFilters,
} from '../review-model'
import { createReviewStore } from '../review-state'

const BEN = '01a2273d-97a2-7000-9e62-0000000000b1'
const ANN = '01a2273d-97a2-7000-9e62-0000000000b2'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000c1'
const DRIFT = '01a2273d-97a2-7000-9e62-0000000000d1'
const JOB = '01a2273d-97a2-7000-9e62-0000000000e1'
const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

function record(n: number, extra: Partial<Suggestion> = {}): Suggestion {
  return {
    id: id(n),
    projectId: '01a2273d-97a2-7000-9e62-0000000000a1',
    documentId: '01a2273d-97a2-7000-9e62-0000000000a2',
    authorUserId: BEN,
    authorName: 'Ben Editor',
    source: 'person',
    sourceRef: {},
    kind: 'replace',
    quote: { exact: '15 minutes', prefix: '', suffix: '' },
    beforeText: '15 minutes',
    afterText: '30 minutes',
    truncated: false,
    note: null,
    status: 'pending',
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    decisionNote: null,
    answersThreadId: null,
    createdAt: `2026-12-02T10:0${n % 10}:00.000Z`,
    updatedAt: `2026-12-02T10:0${n % 10}:00.000Z`,
    ...extra,
  }
}

const agent = (n: number, extra: Partial<Suggestion> = {}) => record(n, { source: 'agent', authorUserId: ANN, authorName: 'Ann Owner', sourceRef: { agentRunId: `run_${n}`, model: 'deepseek-chat' }, ...extra })
const fromChat = (n: number) => agent(n, { sourceRef: { agentChatId: CHAT } })
const fromDrift = (n: number) => record(n, { source: 'automation', authorUserId: ANN, authorName: 'Ann Owner', sourceRef: { driftCheckId: DRIFT, prNumber: '12', automationName: 'Drift' } })

/** Nine pending suggestions in document order: Ben's, the spec agent's, a chat's and a drift check's. */
const NINE: Suggestion[] = [record(1), agent(2), record(3), agent(4), fromChat(5), record(6), fromDrift(7), agent(8), record(9)]
const ALL = new Set(NINE.map((r) => r.id))
const positions = new Map(NINE.map((r, i) => [r.id, (i + 1) * 10]))
const filters = (patch: Partial<ReviewFilters> = {}): ReviewFilters => ({ ...NO_REVIEW_FILTERS, ...patch })

describe('stepping through the suggestions (the model)', () => {
  test('with 9 pending suggestions the bar starts at 1 / 9; next is the second, and so on to the ninth; it does not wrap (AC1)', () => {
    const list = reviewList(NINE, NO_REVIEW_FILTERS, ALL)
    expect(list.length).toBe(9)
    const start = currentIndex(list, null, positions)
    expect(start).toBe(0)
    const second = stepIndex(list.length, start, 1)
    expect(second).toBe(1)
    expect(list[second!]!.id).toBe(id(2))
    expect(stepIndex(list.length, 8, 1)).toBeNull()
    expect(stepIndex(list.length, 0, -1)).toBeNull()
    expect(stepIndex(list.length, 4, -1)).toBe(3)
    expect(stepIndex(0, -1, 1)).toBeNull()
  })

  test('the filters: an author, a source, both, an agent chat, a drift check, an agent job; the order stays the document order', () => {
    const ids = (f: ReviewFilters) => reviewList(NINE, f, ALL).map((r) => r.id)
    expect(ids(filters({ author: BEN }))).toEqual([id(1), id(3), id(6), id(9)])
    expect(ids(filters({ source: 'agent' }))).toEqual([id(2), id(4), id(5), id(8)])
    expect(ids(filters({ author: ANN, source: 'automation' }))).toEqual([id(7)])
    expect(ids(filters({ author: BEN, source: 'agent' }))).toEqual([])
    expect(ids(filters({ chat: CHAT }))).toEqual([id(5)])
    expect(ids(filters({ drift: DRIFT }))).toEqual([id(7)])
    // DFT-6: what one answer for several differences made the agent write
    const written = [...NINE, agent(10, { sourceRef: { agentRunId: JOB } }), agent(11, { sourceRef: { agentRunId: JOB.toUpperCase() } }), record(12, { sourceRef: { agentRunId: JOB } })]
    const inText = new Set(written.map((r) => r.id))
    expect(reviewList(written, filters({ job: JOB }), inText).map((r) => r.id)).toEqual([id(10), id(11)])
    expect(reviewList(written, filters({ job: JOB, author: BEN }), inText)).toEqual([])
  })

  test("suggestions whose marks are not in the document, and the ones this page decided, are not stepped through", () => {
    const inDocument = new Set([...ALL].filter((x) => x !== id(3)))
    expect(reviewList(NINE, NO_REVIEW_FILTERS, inDocument, new Set([id(1), id(9)])).map((r) => r.id)).toEqual([id(2), id(4), id(5), id(6), id(7), id(8)])
  })

  test('the one shown: while listed it stays; when it goes, the next after where it was, else the last; none for an empty list', () => {
    const list = reviewList(NINE, NO_REVIEW_FILTERS, ALL)
    expect(currentIndex(list, { id: id(4), from: 40 }, positions)).toBe(3)
    // decided by someone else: the one after it
    const without4 = list.filter((r) => r.id !== id(4))
    expect(without4[currentIndex(without4, { id: id(4), from: 40 }, positions)]!.id).toBe(id(5))
    // the last went: the new last
    const without9 = list.filter((r) => r.id !== id(9))
    expect(without9[currentIndex(without9, { id: id(9), from: 90 }, positions)]!.id).toBe(id(8))
    expect(currentIndex([], { id: id(1), from: 10 }, positions)).toBe(-1)
  })

})

describe('whose a suggestion is', () => {
  test('who: a person by name (someone once the account is gone), a program by its source and name, a drift check by its pull request', () => {
    expect(reviewAuthor(record(1), t)).toBe('Ben Editor')
    expect(reviewAuthor(record(1, { authorName: null }), t)).toBe('someone')
    expect(reviewAuthor(agent(2), t)).toBe('Spec agent')
    expect(reviewAuthor(record(3, { source: 'mcp', sourceRef: { clientName: 'Test client', clientVersion: '1.0' } }), t)).toBe('MCP Test client 1.0')
    expect(reviewAuthor(record(3, { source: 'api', sourceRef: {} }), t)).toBe('API')
    expect(reviewAuthor(fromDrift(7), t)).toBe('Drift check on #12')
  })

})

describe('the keys', () => {
  const key = (code: string, extra: Partial<KeyboardEvent> = {}) => reviewKeyOf({ code, key: '', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...extra })
  test('Alt+] and Alt+[ move, Alt+Enter accepts, Alt+Backspace rejects, by the key (⌥ on a Mac types a character)', () => {
    expect([key('BracketRight', { key: '‘' }), key('BracketLeft', { key: '“' }), key('Enter'), key('NumpadEnter'), key('Backspace')]).toEqual(['next', 'previous', 'accept', 'accept', 'reject'])
  })
  test('nothing without Alt, with Ctrl (AltGr), ⌘ or Shift, while an input method composes, or for a bracket typed with ⌥ on another key', () => {
    expect([key('BracketRight', { altKey: false }), key('BracketRight', { ctrlKey: true }), key('Enter', { metaKey: true }), key('BracketRight', { shiftKey: true }), key('Enter', { isComposing: true }), key('Digit5', { key: '[' }), key('KeyJ')]).toEqual([null, null, null, null, null, null, null])
  })
  test('the hints follow the computer', () => {
    expect((['next', 'previous', 'accept', 'reject'] as const).map((k) => reviewKeyLabel(k, false))).toEqual(['Alt+]', 'Alt+[', 'Alt+Enter', 'Alt+Backspace'])
    expect((['next', 'previous', 'accept', 'reject'] as const).map((k) => reviewKeyLabel(k, true))).toEqual(['⌥]', '⌥[', '⌥↩', '⌥⌫'])
  })
})

describe('the filters in the address, and Next document (AC3)', () => {
  test('?author=, ?source=, ?chat=, ?drift=, ?job= and ?recovery= are read when they are ids and sources; anything else is no filter', () => {
    expect(reviewFiltersOf(`?author=${BEN.toUpperCase()}&source=agent&chat=${CHAT}&drift=${DRIFT}&thread=x`)).toEqual({ author: BEN, source: 'agent', chat: CHAT, drift: DRIFT, job: null, recovery: null })
    expect(reviewFiltersOf('?author=ben&source=robot&chat=1&drift=&job=1&recovery=run')).toEqual(NO_REVIEW_FILTERS)
    expect(reviewFiltersOf(`?job=${JOB.toUpperCase()}`)).toEqual(filters({ job: JOB }))
    expect(reviewFiltersOf(`?for=old-system&source=agent&recovery=${JOB.toUpperCase()}`)).toEqual(filters({ source: 'agent', recovery: JOB }))
    expect(reviewFiltersOf('')).toEqual(NO_REVIEW_FILTERS)
  })

  test('writing them keeps the other parameters and removes the ones turned off', () => {
    expect(withReviewFilters('?thread=t1&author=old', filters({ source: 'agent', chat: CHAT }))).toBe(`?thread=t1&source=agent&chat=${CHAT}`)
    expect(withReviewFilters(`?author=${BEN}`, NO_REVIEW_FILTERS)).toBe('')
    expect(withReviewFilters('?job=old&view=text', filters({ job: JOB }))).toBe(`?job=${JOB}&view=text`)
  })

  test("Next document asks for the next one after this document under the same filter", () => {
    expect(pendingDocumentsQuery(NO_REVIEW_FILTERS, id(42))).toEqual({ after: id(42), limit: 1 })
    expect(pendingDocumentsQuery(filters({ author: BEN, source: 'agent', chat: CHAT, drift: DRIFT }), id(42))).toEqual({ source: 'agent', author: BEN, chat: CHAT, drift: DRIFT, after: id(42), limit: 1 })
    expect(pendingDocumentsQuery(filters({ job: JOB }), id(42))).toEqual({ job: JOB, after: id(42), limit: 1 })
    expect(pendingDocumentsQuery(filters({ source: 'agent', recovery: JOB }), id(42))).toEqual({ source: 'agent', recovery: JOB, after: id(42), limit: 1 })
  })

  test('its link: the document of the spec or the project, with the filter in the address; none outside a project', () => {
    const place = { orgSlug: 'acme-dev', projectKey: 'REV' }
    const spec = { documentId: id(50), specSlug: 'sign-in', kind: 'design' as const, name: null }
    expect(nextDocumentHref(spec, place, filters({ source: 'agent', chat: CHAT }))).toBe(`/o/acme-dev/specs/REV/s/sign-in/design?source=agent&chat=${CHAT}`)
    expect(nextDocumentHref({ documentId: id(51), specSlug: null, kind: 'steering', name: 'tech' }, place, NO_REVIEW_FILTERS)).toBe('/o/acme-dev/specs/REV/product/tech')
    expect(nextDocumentHref({ documentId: id(52), specSlug: null, kind: 'requirements', name: null }, place, NO_REVIEW_FILTERS)).toBeNull()
    expect(nextDocumentHref(spec, null, NO_REVIEW_FILTERS)).toBeNull()
    // whoever came for an old system is still on that way in the next document
    expect(nextDocumentHref(spec, place, filters({ source: 'agent' }), '?for=old-system&system=s1')).toBe('/o/acme-dev/specs/REV/s/sign-in/design?for=old-system&system=s1&source=agent')
  })

})

describe('the filters the panel and the address share', () => {
  test('a change is written to the address and told to both; the same filters again change nothing', () => {
    const written: ReviewFilters[] = []
    const store = createReviewStore(filters({ chat: CHAT }), { write: (f) => written.push(f) })
    let told = 0
    store.subscribe(() => told++)
    store.set({ author: BEN }, 'Ben Editor')
    expect(store.get()).toEqual({ filters: filters({ chat: CHAT, author: BEN }), authorName: 'Ben Editor' })
    store.set({ source: 'person' })
    expect(store.get().authorName).toBe('Ben Editor')
    store.set({ source: 'person' })
    store.set({ author: null })
    expect(store.get()).toEqual({ filters: filters({ chat: CHAT, source: 'person' }), authorName: null })
    expect({ told, written: written.length }).toEqual({ told: 3, written: 3 })
  })

  test('it lives while somebody holds it', () => {
    let released = 0
    const store = createReviewStore(NO_REVIEW_FILTERS, { onRelease: () => released++ })
    const panel = store.retain()
    const bar = store.retain()
    panel()
    panel()
    expect(released).toBe(0)
    bar()
    expect(released).toBe(1)
  })
})
