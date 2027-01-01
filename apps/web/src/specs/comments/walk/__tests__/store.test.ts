/**
 * RVW-5: the walk of a page: it goes on where it was and says what each press did; one press is one request however often it is pressed; what
 * somebody else does meanwhile stays on the card; a failure loses nothing that was typed; no answer is taken without a press.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type ReviewWalk } from '@nexgile/platform-client'
import { ANA, BEN, t, thread } from '../../__tests__/fixtures'
import { OFFER_REASON_WORDS } from '../../offers'
import { MADE_AT, finding, question, step, walk, world } from './walk-world'

const unavailable = () => new PlatformApiError({ status: 503, code: 'unavailable', message: 'down' } as never)
const [A, B, C] = [finding(), finding(), finding()]
const three = () => walk([step(A.id, { question: question() }), step(B.id, { question: question() }), step(C.id)])
/** The walk after `id` was answered, with what that settles too. */
const answered = (now: ReviewWalk, id: string, settles: string[] = []): ReviewWalk => ({
  ...now,
  steps: now.steps.map((one) => (one.threadId === id ? { ...one, state: 'answered', by: { id: ANA, name: 'Ana Silva' }, suggestionId: `s-${id}`, question: null } : settles.includes(one.threadId) ? { ...one, state: 'dropped', because: id, question: null } : one)),
})
const taken = (threadId: string, extra = {}) => ({ threadId, state: 'waits', reason: null, suggestionId: `s-${threadId}`, documentId: null, ...extra })

describe('going on', () => {
  test('Start asks the server once, and shows the first one that waits; its comment is the open one', async () => {
    const page = world([A, B, C], answered(three(), A.id))
    const pressed = [page.store.start(), page.store.start()]
    expect(page.store.snapshot().busy).toBe('start')
    await Promise.all(pressed)
    expect(page.calls).toHaveLength(1)
    expect(page.calls[0]!.input.body).toEqual({ again: false, write: 'missing' })
    expect(page.store.snapshot()).toMatchObject({ isOpen: true, at: B.id, busy: null, said: null })
    expect(page.comments.selected()).toBe(B.id)
  })

  test('the address says that it is open, but never the one of another page that the person went to meanwhile', async () => {
    const before = globalThis.window
    const location = { pathname: '/o/acme/specs/projects/SHO/documents/1', search: '', hash: '' }
    const written: string[] = []
    globalThis.window = { location, history: { state: null, replaceState: (_state: unknown, _title: string, path: string) => written.push(path) } } as unknown as Window & typeof globalThis
    try {
      await world([A, B, C], three()).store.start()
      expect(written).toEqual(['/o/acme/specs/projects/SHO/documents/1?walk=1'])
      const late = world([A, B, C], three()).store.start()
      location.pathname = '/o/acme/specs/projects/SHO/items'
      await late
      expect(written).toHaveLength(1)
    } finally {
      globalThis.window = before
    }
  })

  test('by the address it goes on where it was, without having the agent write anything', async () => {
    const page = world([A, B, C], answered(three(), A.id))
    expect(page.store.openByAddress('?findings=missing')).toBe(false)
    expect(page.store.openByAddress('?walk=1')).toBe(true)
    await Bun.sleep(1)
    expect(page.routes()).toEqual(['reviewWalk.get'])
    expect(page.store.snapshot()).toMatchObject({ isOpen: true, at: B.id })
    // back on the page without it
    page.store.openByAddress('')
    expect(page.store.snapshot().isOpen).toBe(false)
  })

  test('the address of a walk that nobody began shows the list; Start on another page begins it here', async () => {
    const none = walk([], { id: null, others: 3 })
    const page = world([A, B, C], none, ({ route }) => (route === 'specs.reviewWalk.start' ? three() : none))
    page.store.openByAddress('?walk=1')
    await Bun.sleep(1)
    expect([page.routes(), page.store.snapshot().isOpen]).toEqual([['reviewWalk.get'], false])
    page.store.want()
    page.store.openByAddress('?walk=1')
    await Bun.sleep(1)
    expect(page.routes()).toEqual(['reviewWalk.get', 'reviewWalk.start'])
    expect(page.store.snapshot()).toMatchObject({ isOpen: true, at: A.id })
    // once: a reload of that page goes on
    page.store.stop()
    page.store.openByAddress('?walk=1')
    await Bun.sleep(1)
    expect(page.routes().at(-1)).toBe('reviewWalk.get')
  })

  test('Stop here closes it and its comment; what was typed is there when it goes on', async () => {
    const page = world([A, B, C], three())
    await page.store.start()
    page.store.setDraft(A.id, 'It stays for 30 days')
    page.store.stop()
    expect([page.store.snapshot().isOpen, page.comments.selected()]).toEqual([false, null])
    await page.store.start()
    expect([page.store.snapshot().at, page.store.draftOf(A.id)]).toEqual([A.id, 'It stays for 30 days'])
  })

  test('a first read that fails can be tried again; a later one leaves what is there', async () => {
    let isDown = true
    const page = world([A, B, C], three(), () => (isDown ? unavailable() : undefined))
    page.store.openByAddress('?walk=1')
    await Bun.sleep(1)
    expect(page.store.snapshot()).toMatchObject({ walk: null, hasFailed: true })
    isDown = false
    await page.store.load()
    expect(page.store.snapshot()).toMatchObject({ hasFailed: false, at: A.id })
    isDown = true
    await page.store.load()
    expect(page.store.snapshot()).toMatchObject({ hasFailed: false, at: A.id })
    expect(page.store.snapshot().walk?.steps).toHaveLength(3)
  })
})

describe('an answer', () => {
  test('names the question that was seen, goes on to the next one, and says what it did', async () => {
    const page = world([A, B, C], three(), ({ route }, now) => (route === 'specs.reviewWalk.answer' ? { item: taken(A.id), walk: answered(now, A.id) } : undefined))
    await page.store.start()
    const waiting: boolean[] = []
    page.comments.subscribe(() => waiting.push(page.comments.get(A.id)?.suggestion?.status === 'pending'))
    await page.store.answer(A.id, { answer: { madeAt: MADE_AT, n: 0 } }, false)
    expect(page.calls.at(-1)!.input.body).toEqual({ threadId: A.id, answer: { madeAt: MADE_AT, n: 0 }, accept: false })
    expect(page.store.snapshot()).toMatchObject({ at: B.id, busy: null, said: { kind: 'waits', dropped: 0, undo: { suggestionId: `s-${A.id}`, threadId: A.id } } })
    expect(page.comments.selected()).toBe(B.id)
    // the mark in the text says so at once, before the comments are read again
    expect(waiting[0]).toBe(true)
  })

  test('its change is accepted while the next card is there: it says so, whichever of the two is read first; refused, it says nothing any more', async () => {
    for (const isWalkFirst of [true, false]) {
      const page = world([A, B, C], three(), ({ route }, now) => (route === 'specs.reviewWalk.answer' ? { item: taken(A.id), walk: answered(now, A.id) } : undefined))
      await page.store.start()
      await page.store.answer(A.id, { answer: { madeAt: MADE_AT, n: 0 } }, false)
      page.becomes(answered(three(), A.id))
      await page.store.load()
      expect(page.store.snapshot().said?.kind).toBe('waits')
      const accepted = { ...page.comments.get(A.id)!, status: 'resolved' as const }
      if (!isWalkFirst) page.comments.upsert(accepted)
      await page.store.load()
      if (isWalkFirst) page.comments.upsert(accepted)
      expect(page.store.snapshot()).toMatchObject({ isOpen: true, at: B.id, said: { kind: 'accepted', undo: { suggestionId: `s-${A.id}` } } })
    }
    const page = world([A, B, C], three(), ({ route }, now) => (route === 'specs.reviewWalk.answer' ? { item: taken(A.id), walk: answered(now, A.id) } : undefined))
    await page.store.start()
    await page.store.answer(A.id, { answer: { madeAt: MADE_AT, n: 0 } }, false)
    page.becomes(three())
    await page.store.load()
    expect(page.store.snapshot()).toMatchObject({ at: B.id, said: null })
  })

  test('that settles others: they are passed over, and it says how many', async () => {
    const page = world([A, B, C], three(), ({ route }, now) => (route === 'specs.reviewWalk.answer' ? { item: taken(A.id, { state: 'accepted' }), walk: answered(now, A.id, [B.id]) } : undefined))
    await page.store.start()
    await page.store.answer(A.id, { own: { text: 'x', change: 'insert' } }, true)
    expect(page.store.snapshot()).toMatchObject({ at: C.id, said: { kind: 'accepted', dropped: 1 } })
  })

  test('pressed twice, or with Skip meanwhile, it is one request', async () => {
    const slow = Promise.withResolvers<void>()
    const page = world([A, B, C], three(), async ({ route }, now) => {
      if (route !== 'specs.reviewWalk.answer') return undefined
      await slow.promise
      return { item: taken(A.id), walk: answered(now, A.id) }
    })
    await page.store.start()
    const pressed = [page.store.answer(A.id, { answer: { madeAt: MADE_AT, n: 0 } }, false), page.store.answer(A.id, { answer: { madeAt: MADE_AT, n: 0 } }, false), page.store.skip(A.id), page.store.undo()]
    expect(page.store.snapshot()).toMatchObject({ busy: 'answer', at: A.id })
    // what is read meanwhile is older than the answer
    await page.store.load()
    expect(page.store.snapshot().at).toBe(A.id)
    slow.resolve()
    await Promise.all(pressed)
    expect(page.routes()).toEqual(['reviewWalk.start', 'reviewWalk.answer'])
    expect(page.store.snapshot().at).toBe(B.id)
  })

  test('refused: the card stays with the reason and with the words that were typed', async () => {
    const page = world([A, B, C], three(), ({ route }, now) => (route === 'specs.reviewWalk.answer' ? { item: taken(A.id, { state: 'refused', reason: 'changed', suggestionId: null }), walk: now } : undefined))
    await page.store.start()
    page.store.setDraft(A.id, 'My words')
    await page.store.answer(A.id, { own: { text: 'My words', change: 'insert' } }, false)
    expect(page.store.snapshot()).toMatchObject({ at: A.id, said: { kind: 'refused', reason: OFFER_REASON_WORDS.changed, undo: null } })
    expect(page.store.draftOf(A.id)).toBe('My words')
  })

  test('the server fails: said, nothing is lost, it can be pressed again, and what became of it is read', async () => {
    let isDown = true
    const page = world([A, B, C], three(), ({ route }, now) => (route !== 'specs.reviewWalk.answer' ? undefined : isDown ? unavailable() : { item: null, walk: answered(now, A.id) }))
    await page.store.start()
    page.store.setDraft(A.id, 'My words')
    await page.store.answer(A.id, { own: { text: 'My words', change: 'insert' } }, false)
    const { said, at, busy } = page.store.snapshot()
    expect([said?.kind, at, busy, page.store.draftOf(A.id)]).toEqual(['failed', A.id, null, 'My words'])
    expect(t(said!.reason!)).not.toBe(said!.reason!)
    expect(page.routes().at(-1)).toBe('reviewWalk.get')
    isDown = false
    await page.store.answer(A.id, { own: { text: 'My words', change: 'insert' } }, false)
    // an answer without a place in the text is a comment, which is not taken back
    expect(page.store.snapshot()).toMatchObject({ at: B.id, said: { kind: 'comment', undo: null } })
    expect(page.store.draftOf(A.id)).toBe('')
  })

  test('Skip or Start fails: it is not said that a change could not be applied, for there is none; an answer that fails says so', async () => {
    let fails = 'specs.reviewWalk.start'
    const page = world([A, B, C], three(), ({ route }) => (route === fails ? unavailable() : undefined))
    await page.store.start()
    expect(page.store.snapshot().said).toMatchObject({ kind: 'failed', reason: 'specs.comments.walk.failed' })
    fails = 'specs.reviewWalk.skip'
    await page.store.start()
    await page.store.skip(A.id)
    expect(page.store.snapshot()).toMatchObject({ at: A.id, busy: null, said: { kind: 'failed', reason: 'specs.comments.walk.failed' } })
    expect(t('specs.comments.walk.failed')).toBe('That did not work. Try again.')
    fails = 'specs.reviewWalk.answer'
    await page.store.answer(A.id, { own: { text: 'My words', change: 'insert' } }, false)
    expect(page.store.snapshot().said?.reason).toBe('specs.suggestions.errors.notApplied')
  })

  test('with the change that the finding offers itself: one press of that button, and the walk is read again', async () => {
    const offering = finding({ offer: { change: 'insert', text: ' x', label: 'Add x' } })
    const first = walk([step(offering.id), step(B.id)])
    let isRefused = true
    const page = world([offering, B], first, ({ route }, now) => {
      if (route === 'specs.offers.take') return { items: [isRefused ? taken(offering.id, { state: 'refused', reason: 'full', suggestionId: null }) : taken(offering.id)] }
      return route === 'specs.reviewWalk.get' && !isRefused ? answered(now, offering.id) : undefined
    })
    await page.store.start()
    const change = { side: 'here' as const, offer: offering.offer!, before: 'lock the account', place: null }
    await page.store.takeOffer(offering, change, false)
    expect(page.store.snapshot()).toMatchObject({ at: offering.id, said: { kind: 'refused', reason: OFFER_REASON_WORDS.full } })
    isRefused = false
    await page.store.takeOffer(offering, change, false)
    expect(page.store.snapshot()).toMatchObject({ at: B.id, said: { kind: 'waits', undo: { suggestionId: `s-${offering.id}`, threadId: offering.id } } })
  })

  test('Undo goes back to its card; what cannot be taken back says why', async () => {
    let reason: string | null = 'changed'
    const page = world([A, B, C], three(), ({ route }, now) => {
      if (route === 'specs.reviewWalk.answer') return { item: taken(A.id), walk: answered(now, A.id) }
      return route === 'specs.offers.takeBack' ? { items: [{ suggestionId: `s-${A.id}`, state: reason ? 'refused' : 'taken_back', reason }] } : undefined
    })
    await page.store.start()
    await page.store.answer(A.id, { answer: { madeAt: MADE_AT, n: 0 } }, false)
    await page.store.undo()
    expect(page.store.snapshot()).toMatchObject({ at: B.id, said: { kind: 'refused', undo: null } })
    await page.store.undo()
    expect(page.routes().filter((route) => route === 'offers.takeBack')).toHaveLength(1)
    page.store.goTo(A.id)
    reason = null
    await page.store.answer(A.id, { answer: { madeAt: MADE_AT, n: 1 } }, false)
    await page.store.undo()
    expect(page.store.snapshot()).toMatchObject({ at: A.id, said: { kind: 'back' } })
    expect(page.comments.selected()).toBe(A.id)
  })
})

describe('other ways on', () => {
  test('Skip goes on without a word; after the last one nothing waits, and the skipped ones come again when they are asked for', async () => {
    const skipped = (now: ReviewWalk, id: string): ReviewWalk => ({ ...now, steps: now.steps.map((one) => (one.threadId === id ? { ...one, state: 'skipped' } : one)) })
    const page = world([A], walk([step(A.id)]), ({ route }, now) => (route === 'specs.reviewWalk.skip' ? skipped(now, A.id) : undefined))
    await page.store.start()
    await page.store.skip(A.id)
    expect(page.store.snapshot()).toMatchObject({ isOpen: true, at: null, said: null })
    expect(page.comments.selected()).toBeNull()
    await page.store.start({ again: true })
    expect(page.calls.at(-1)!.input.body).toEqual({ again: true, write: 'missing' })
    expect(page.store.snapshot().at).toBe(A.id)
  })

  test('asking somebody goes on; whoever cannot read the document is not asked, and the form says so', async () => {
    let mayRead = false
    const page = world([A, B], walk([step(A.id), step(B.id)]), ({ route }, now) => {
      if (route !== 'specs.reviewWalk.ask') return undefined
      if (!mayRead) return new PlatformApiError({ status: 422, code: 'mention_not_member', message: 'no' } as never)
      return { ...now, steps: [{ ...now.steps[0]!, state: 'asked', by: { id: ANA, name: null }, asked: { id: BEN, name: 'Ben', hasAnswered: false } }, now.steps[1]!] }
    })
    await page.store.start()
    expect(await page.store.ask(A.id, { id: BEN, name: 'Ben' }, ' ')).toBe('specs.comments.walk.ask.cannotRead')
    expect(page.store.snapshot()).toMatchObject({ at: A.id, busy: null, said: null })
    mayRead = true
    expect(await page.store.ask(A.id, { id: BEN, name: 'Ben' }, ' Do you know? ')).toBeNull()
    expect(page.calls.at(-1)!.input.body).toEqual({ threadId: A.id, userId: BEN, note: 'Do you know?' })
    expect(page.store.snapshot()).toMatchObject({ at: B.id, busy: null, said: { kind: 'asked', name: 'Ben' } })
  })

  test('somebody else answers the finding of the card: it stays with what was typed, and Go on leads to the next one', async () => {
    const page = world([A, B, C], three())
    await page.store.start()
    page.store.setDraft(A.id, 'My words')
    page.becomes(answered(three(), A.id))
    await page.store.load()
    expect(page.store.snapshot().at).toBe(A.id)
    expect(page.store.draftOf(A.id)).toBe('My words')
    page.store.goOn()
    expect(page.store.snapshot().at).toBe(B.id)
  })

  test('a finding that is gone from the walk gives way to the first one that waits', async () => {
    const page = world([A, B, C], three())
    await page.store.start()
    page.becomes(walk([step(B.id), step(C.id)]))
    await page.store.load()
    expect(page.store.snapshot().at).toBe(B.id)
  })

  test('a mark in the text leads to its card; a comment that is no question, or a new one, closes the walk', async () => {
    const plain = thread()
    const page = world([A, B, C, plain], answered(three(), B.id))
    await page.store.start()
    page.comments.select(C.id)
    expect(page.store.snapshot()).toMatchObject({ isOpen: true, at: C.id })
    page.comments.select(B.id)
    expect([page.store.snapshot().isOpen, page.comments.selected()]).toEqual([false, B.id])
    await page.store.start()
    page.comments.select(plain.id)
    expect([page.store.snapshot().isOpen, page.comments.selected()]).toEqual([false, plain.id])
    await page.store.start()
    page.comments.select(null)
    page.comments.startNewThread({ anchor: { type: 'document' }, quote: '' })
    expect([page.store.snapshot().isOpen, page.comments.newThread() !== null]).toEqual([false, true])
  })

  test('the questions of a second job are asked for once, before the walk gets there', async () => {
    const writing = { state: 'done', jobId: 'j1', startedAt: null, left: 1, problem: null } as const
    const page = world([A, B, C], { ...three(), writing })
    await page.store.start()
    await Bun.sleep(1)
    expect(page.routes()).toEqual(['reviewWalk.start', 'reviewWalk.start'])
    await page.store.load()
    page.store.goTo(B.id)
    await Bun.sleep(1)
    expect(page.routes()).toEqual(['reviewWalk.start', 'reviewWalk.start', 'reviewWalk.get'])
    // the next job left some too
    page.becomes({ ...three(), writing: { ...writing, jobId: 'j2' } })
    await page.store.load()
    await Bun.sleep(1)
    expect(page.routes().filter((route) => route === 'reviewWalk.start')).toHaveLength(3)
  })

  test('nothing is ever answered by itself: starting, waiting and going on send no answer', async () => {
    const page = world([A, B, C], three())
    await page.store.start()
    await page.store.load()
    page.store.goOnWithout()
    page.store.goOn()
    page.store.goTo(C.id)
    page.store.stop()
    expect(page.routes().filter((route) => route !== 'reviewWalk.start' && route !== 'reviewWalk.get')).toEqual([])
  })
})
