/**
 * EDT-2: the review bar's stepping model with the filters, its keys, what it says aloud, Next document's query and
 * link, the filters it shares with the Suggestions panel, and the bar's markup with the real English strings.
 */
import { describe, expect, test } from 'bun:test'
import type { Suggestion } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { filterOptions } from '../panel-model'
import {
  afterDecision,
  currentIndex,
  describeForReview,
  NO_REVIEW_FILTERS,
  nextDocumentHref,
  optionsWithChosen,
  pendingDocumentsQuery,
  reviewAuthor,
  reviewFiltersOf,
  reviewKeyLabel,
  reviewKeyOf,
  reviewList,
  SPOKEN_CHARS,
  stepIndex,
  withReviewFilters,
  type ReviewFilters,
} from '../review-model'
import { createReviewStore } from '../review-state'
import { ReviewBarView, type ReviewBarViewProps } from '../ReviewBar'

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

  test('after a decision: the next one, else the one before, else none (AC2)', () => {
    const list = reviewList(NINE, NO_REVIEW_FILTERS, ALL)
    expect(afterDecision(list, 1)?.id).toBe(id(3))
    expect(afterDecision(list, 8)?.id).toBe(id(8))
    expect(afterDecision(list.slice(0, 1), 0)).toBeNull()
  })
})

describe('what the bar says aloud (AC4)', () => {
  test('"Suggestion 2 of 9, by Spec agent, replaces …"; an insertion and a deletion say so', () => {
    expect(describeForReview(agent(2), 1, 9, t)).toBe('Suggestion 2 of 9, by Spec agent, replaces “15 minutes” with “30 minutes”.')
    expect(describeForReview(record(1, { kind: 'insert', beforeText: '', afterText: ' within one hour' }), 0, 3, t)).toBe('Suggestion 1 of 3, by Ben Editor, inserts “within one hour”.')
    expect(describeForReview(record(1, { kind: 'delete', beforeText: 'obsolete line', afterText: '' }), 2, 3, t)).toBe('Suggestion 3 of 3, by Ben Editor, deletes “obsolete line”.')
  })

  test('who: a person by name (someone once the account is gone), a program by its source and name, a drift check by its pull request', () => {
    expect(reviewAuthor(record(1), t)).toBe('Ben Editor')
    expect(reviewAuthor(record(1, { authorName: null }), t)).toBe('someone')
    expect(reviewAuthor(agent(2), t)).toBe('Spec agent')
    expect(reviewAuthor(record(3, { source: 'mcp', sourceRef: { clientName: 'Test client', clientVersion: '1.0' } }), t)).toBe('MCP Test client 1.0')
    expect(reviewAuthor(record(3, { source: 'api', sourceRef: {} }), t)).toBe('API')
    expect(reviewAuthor(fromDrift(7), t)).toBe('Drift check on #12')
  })

  test('long texts, line breaks, other scripts and emoji: cut to 120 characters on one line, never inside an emoji', () => {
    const long = '漢字🙂'.repeat(100)
    // a picture has no words of its own
    expect(describeForReview(record(1, { kind: 'delete', beforeText: 'The seal \ufffc here', afterText: '' }), 0, 1, t)).toBe('Suggestion 1 of 1, by Ben Editor, deletes “The seal [picture] here”.')
    const said = describeForReview(record(1, { beforeText: `line one\n\nline two`, afterText: long }), 0, 1, t)
    expect(said).toContain('replaces “line one line two” with “')
    const after = /with “(.*)”\.$/u.exec(said)![1]!
    expect(Array.from(after).length).toBe(SPOKEN_CHARS + 1)
    expect(after.endsWith('…')).toBe(true)
    expect(after.includes('\uFFFD')).toBe(false)
    // #1121: two long texts that begin alike are told apart: what they share stays out, but for the last words of it
    const alike = 'the same words '.repeat(20)
    expect(describeForReview(record(1, { beforeText: `${alike}end here`, afterText: `${alike}go on` }), 0, 1, t)).toMatch(/replaces “…[^”]{10,60}end here” with “…[^”]{10,60}go on”\.$/u)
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

  test('a chosen author with nothing pending here stays chosen, with their name (or words that say so)', () => {
    const options = filterOptions([agent(2)], t)
    expect(optionsWithChosen(options, { author: ANN, source: null }, null, t)).toBe(options)
    expect(optionsWithChosen(options, { author: BEN, source: 'person' }, 'Ben Editor', t)).toEqual({ authors: [...options.authors, { id: BEN, name: 'Ben Editor' }], sources: ['agent', 'person'] })
    expect(optionsWithChosen(options, { author: BEN, source: null }, null, t).authors.at(-1)).toEqual({ id: BEN, name: 'The chosen person' })
  })
})

describe('the filters the panel and the bar share', () => {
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

  test('it lives while a panel or a bar holds it', () => {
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

function props(overrides: Partial<ReviewBarViewProps> = {}): ReviewBarViewProps {
  return {
    index: 0,
    started: false,
    total: 9,
    hidden: 0,
    filters: NO_REVIEW_FILTERS,
    options: filterOptions(NINE, t),
    canDecide: true,
    busy: false,
    mac: false,
    lockedFile: null,
    confirming: false,
    error: null,
    retryable: false,
    announcement: '',
    next: { status: 'some', name: 'Sign-in › Design', total: 2 },
    nextBusy: false,
    approveFile: null,
    onApprove: () => undefined,
    onStep: () => undefined,
    onDecide: () => undefined,
    onConfirmed: () => undefined,
    onCancel: () => undefined,
    onFilter: () => undefined,
    onClearChat: () => undefined,
    onClearDrift: () => undefined,
    onClearJob: () => undefined,
    onNextDocument: () => undefined,
    onRetry: () => undefined,
    ...overrides,
  }
}

describe('the bar', () => {
  test('"1 / 9" with "Suggestion 1 of 9" for screen readers, the moves with their keys, Accept and Reject, the filters and Next document', () => {
    const markup = render(<ReviewBarView {...props()} />)
    expect(markup).toContain('data-review-counter=""')
    expect(textOf(markup)).toContain('1 / 9')
    expect(textOf(markup)).toContain('Suggestion 1 of 9')
    expect(markup).toMatch(/aria-label="Next suggestion" title="Next suggestion \(Alt\+\]\)" aria-keyshortcuts="Alt\+\]"/)
    expect(markup).toMatch(/aria-label="Accept this suggestion" aria-keyshortcuts="Alt\+Enter" title="Accept this suggestion \(Alt\+Enter\)"/)
    expect(markup).toContain('aria-label="Reject this suggestion"')
    expect(markup).toContain('aria-label="Next document with suggestions: Sign-in › Design"')
    expect(markup).toContain('id="spec-review-author"')
    expect(markup).toContain('id="spec-review-source"')
    expect(markup).toContain('role="status"')
  })

  test('Approve shows once nothing is left to review, to who may approve, and not under a filter', () => {
    const done = { index: -1, total: 0, next: { status: 'none' as const, name: null, total: 0 } }
    const complete = render(<ReviewBarView {...props({ ...done, approveFile: 'requirements.md' })} />)
    expect(complete).toContain('data-review-complete="true"')
    expect(complete.match(/data-review-no-next/g)).toHaveLength(1)
    expect(complete).toMatch(/data-review-approve="">Approve requirements\.md</)
    expect(render(<ReviewBarView {...props(done)} />)).not.toContain('data-review-approve')
    // suggestions left, here or behind a filter
    expect(render(<ReviewBarView {...props({ approveFile: 'requirements.md' })} />)).not.toContain('data-review-approve')
    expect(render(<ReviewBarView {...props({ ...done, hidden: 2, approveFile: 'requirements.md' })} />)).not.toContain('data-review-approve')
    expect(render(<ReviewBarView {...props({ ...done, approveFile: 'requirements.md', filters: { ...NO_REVIEW_FILTERS, source: 'agent' } })} />)).not.toContain('data-review-approve')
  })

  test('before anything is shown Previous shows the first; then it is off at the first and Next at the last (off, not disabled: the focus stays)', () => {
    expect(render(<ReviewBarView {...props()} />)).not.toMatch(/aria-label="Previous suggestion"[^>]*aria-disabled/)
    expect(render(<ReviewBarView {...props({ started: true })} />)).toMatch(/aria-label="Previous suggestion"[^>]*aria-disabled="true"/)
    const last = render(<ReviewBarView {...props({ index: 8, started: true })} />)
    expect(last).toMatch(/aria-label="Next suggestion"[^>]*aria-disabled="true"/)
    expect(last).not.toContain('disabled=""')
  })

  test('people who may not decide get no Accept or Reject; a decision on its way turns them off', () => {
    const viewer = render(<ReviewBarView {...props({ canDecide: false })} />)
    expect(viewer).not.toContain('data-review-accept')
    expect(viewer).not.toContain('data-review-reject')
    expect(render(<ReviewBarView {...props({ busy: true })} />)).toMatch(/aria-disabled="true"[^>]*aria-label="Accept this suggestion"/)
  })

  test('nothing here: "0 / 0" with why; no other document says so; on a shared document there is no Next document', () => {
    const none = render(<ReviewBarView {...props({ index: -1, total: 0, next: { status: 'none', name: null, total: 0 } })} />)
    expect(textOf(none)).toContain('0 / 0')
    expect(textOf(none)).toContain('No suggestions to review here.')
    expect(textOf(none)).toContain('No other document has suggestions to review.')
    expect(none).not.toContain('data-review-next-document')
    const filtered = render(<ReviewBarView {...props({ index: -1, total: 0, hidden: 3, filters: filters({ source: 'mcp' }) })} />)
    expect(textOf(filtered)).toContain('None here matches the filter.')
    expect(filtered).not.toContain('data-review-complete')
    expect(render(<ReviewBarView {...props({ next: null })} />)).not.toContain('data-review-next-document')
  })

  test("a chat's, a drift check's or an agent job's filter shows with Show all", () => {
    const ofJob = render(<ReviewBarView {...props({ filters: filters({ job: JOB }) })} />)
    expect(ofJob).toContain(`data-review-job="${JOB}"`)
    expect(ofJob).toContain('data-review-job-clear')
    expect(textOf(ofJob)).toContain(t('specs.suggestions.review.jobOnly'))
    expect(render(<ReviewBarView {...props({})} />)).not.toContain('data-review-job')
    const markup = render(<ReviewBarView {...props({ filters: filters({ chat: CHAT, drift: DRIFT }) })} />)
    expect(markup).toContain(`data-review-chat="${CHAT}"`)
    expect(textOf(markup)).toContain("This chat's suggestions only")
    expect(markup).toContain('data-review-drift-clear')
  })

  test('accepting on an approved document asks first, naming the file; a failure shows its sentence, with Retry only where trying again can work', () => {
    const asking = render(<ReviewBarView {...props({ lockedFile: 'requirements.md', confirming: true })} />)
    expect(textOf(asking)).toContain('requirements.md is approved. Accepting reopens it')
    expect(textOf(asking)).toContain('Reopen and accept')
    // two tabs decided the same suggestion: the second is told, and Retry would only be refused again
    const decided = render(<ReviewBarView {...props({ error: 'specs.suggestions.errors.alreadyDecided' })} />)
    expect(decided).toContain('role="alert"')
    expect(textOf(decided)).toContain('Someone already decided this suggestion.')
    expect(decided).not.toContain('data-review-retry')
    const failed = render(<ReviewBarView {...props({ error: 'specs.suggestions.errors.notApplied', retryable: true })} />)
    expect(textOf(failed)).toContain('This change could not be applied. Try again.')
    expect(failed).toContain('data-review-retry')
  })

  test('the hints on a Mac', () => {
    expect(render(<ReviewBarView {...props({ mac: true })} />)).toContain('title="Accept this suggestion (⌥↩)"')
  })
})
