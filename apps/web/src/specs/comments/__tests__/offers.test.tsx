/**
 * RVW-4: the change that a finding offers: which place the main button changes, what each answer of the server does to the page (settled,
 * waiting, refused, failed, taken back), that a press is one request however often it is pressed, and what the buttons say to whom.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { OFFER_REASONS, PlatformApiError, TAKE_BACK_REASONS, type CommentOffer, type CommentPlace, type SpecCommentThread, type TakenBack, type TakenOffer } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { ALL_FINDINGS } from '../findings-view'
import { FindingCards } from '../FindingCards'
import { countKinds } from '../kinds'
import { buttonWords, changeWords, hasOfferActions, OfferActions, SettledLine, WaitingLine } from '../OfferActions'
import { changeOn, createOfferDesk, insteadChange, mainChange, OFFER_REASON_WORDS, TAKE_BACK_REASON_WORDS, type OfferPick, type OfferStep } from '../offers'
import { OffersSaid } from '../OffersSaid'
import { createCommentStore } from '../store'
import { againRequest, nextOf, type Offers } from '../useOffers'
import { ANA, BEN, comment, DOCUMENT, ORG, t, thread } from './fixtures'

const OTHER_DOCUMENT = '01a2273d-97a2-7000-9e62-0000000000d2'
const HERE: CommentOffer = { change: 'replace', text: 'keep the higher number', label: 'Use the higher number' }
const THERE: CommentOffer = { change: 'replace', text: 'add the numbers', label: 'Add them' }
const place = (offer: CommentOffer | null, extra: Partial<Extract<CommentPlace, { readable: true }>> = {}): CommentPlace => ({
  readable: true,
  type: 'document',
  name: 'Saved basket',
  document: { id: OTHER_DOCUMENT, projectKey: 'SC', specSlug: 'saved', kind: 'requirements', docName: null },
  anchor: null,
  fileId: null,
  code: null,
  quote: 'keep the higher number',
  offer,
  ...extra,
})
const finding = (extra: Partial<SpecCommentThread> = {}) => thread({ kind: 'missing', offer: HERE, byAgent: true, ...extra })
type SettledBy = NonNullable<SpecCommentThread['suggestion']>
const suggestion = (extra: Partial<SettledBy> = {}): SettledBy => ({ id: 's1', documentId: DOCUMENT, status: 'pending', side: 'here', authorUserId: ANA, authorName: 'Ana Silva', canUndo: false, ...extra })

describe('which place a finding changes', () => {
  test('this document first; the other one where only that change is offered; the menu holds the other of two', () => {
    const both = finding({ other: place(THERE) })
    expect([mainChange(both)?.side, insteadChange(both)?.side]).toEqual(['here', 'there'])
    expect(mainChange(both)).toMatchObject({ offer: HERE, before: 'lock the account', place: null })
    expect(insteadChange(both)).toMatchObject({ offer: THERE, before: 'keep the higher number', place: { name: 'Saved basket' } })
    const onlyThere = finding({ offer: null, other: place(THERE) })
    expect([mainChange(onlyThere)?.side, insteadChange(onlyThere)]).toEqual(['there', null])
    const onlyHere = finding({ other: place(null) })
    expect([mainChange(onlyHere)?.side, insteadChange(onlyHere)]).toEqual(['here', null])
  })

  test('none for a normal comment, a resolved finding, the mark of a difference, a place that the person may not read, a file, or a comment on the whole document', () => {
    for (const none of [
      finding({ kind: null }),
      finding({ status: 'resolved' }),
      finding({ difference: { projectKey: 'SC', number: 12, state: 'open' }, other: place(THERE) }),
      finding({ offer: null, other: { readable: false, type: 'document' } }),
      finding({ offer: null, other: place(THERE, { type: 'file', document: null, fileId: ANA }) }),
      finding({ anchor: { type: 'document' } }),
      finding({ offer: null }),
    ])
      expect(mainChange(none)).toBeNull()
    expect(changeOn(finding(), 'there')).toBeNull()
  })

  test('what the change does, in one line, for each of the three', () => {
    const words = (offer: CommentOffer) => changeWords({ side: 'here', offer, before: 'fast  enough', place: null }, t)
    expect(words({ change: 'replace', text: 'within\n2 seconds', label: 'x' })).toBe('“fast enough” becomes “within 2 seconds”.')
    expect(words({ change: 'insert', text: '\n4. THE SYSTEM SHALL wait', label: 'x' })).toBe(t('specs.comments.offers.what.insert', { before: 'fast enough', after: '4. THE SYSTEM SHALL wait' }))
    expect(words({ change: 'delete', text: '', label: 'x' })).toBe(t('specs.comments.offers.what.delete', { before: 'fast enough', after: '' }))
    expect(buttonWords(mainChange(finding())!, t)).toBe('Use the higher number')
    expect(buttonWords(mainChange(finding({ offer: null, other: place(THERE) }))!, t)).toContain('Saved basket')
  })

  test('every reason of the server has a sentence of its own', () => {
    const said = [...OFFER_REASONS.map((reason) => t(OFFER_REASON_WORDS[reason])), ...TAKE_BACK_REASONS.map((reason) => t(TAKE_BACK_REASON_WORDS[reason]))]
    expect(said.filter((words) => words.startsWith('specs.'))).toEqual([])
    expect(new Set(OFFER_REASONS.map((reason) => t(OFFER_REASON_WORDS[reason]))).size).toBe(OFFER_REASONS.length)
    expect(new Set(TAKE_BACK_REASONS.map((reason) => t(TAKE_BACK_REASON_WORDS[reason]))).size).toBe(TAKE_BACK_REASONS.length)
  })
})

type Answer = Partial<TakenOffer> | Error
interface Call {
  route: string
  input: { params: unknown; body: Record<string, unknown> }
}

/** A desk with a store of `threads`; `answers` is what the server says of each finding, or of the whole request. */
function world(threads: SpecCommentThread[], answers: Record<string, Answer> | Error = {}, back: (id: string) => TakenBack['items'][number] | Error = (suggestionId) => ({ suggestionId, state: 'taken_back', reason: null })) {
  const calls: Call[] = []
  let reads = 0
  let hold: Promise<void> | null = null
  let there: SpecCommentThread[] | null = null
  const client = {
    call: async (route: string, input: Call['input']) => {
      if (route === 'specs.comments.listThreads') {
        // the page must not wait for it: what is read here never comes, but where a test says what is there
        reads++
        return there ? { items: there, nextCursor: null, reviewedAt: null } : new Promise(() => {})
      }
      calls.push({ route, input })
      if (hold) await hold
      if (route === 'specs.offers.takeBack') {
        const items = (input.body.suggestionIds as string[]).map(back)
        const failed = items.find((item) => item instanceof Error)
        if (failed) throw failed
        return { items }
      }
      if (answers instanceof Error) throw answers
      const items = (input.body.threadIds as string[]).map((threadId) => {
        const answer = answers[threadId]
        if (answer instanceof Error) throw answer
        return { threadId, state: 'accepted', reason: null, suggestionId: `s-${threadId}`, documentId: DOCUMENT, ...answer }
      })
      return { items }
    },
  }
  const store = createCommentStore({ client: client as never, orgId: ORG, documentId: DOCUMENT, subscribe: (() => ({ close: () => {} })) as never })
  for (const one of threads) store.upsert(one)
  const desk = createOfferDesk({ client: client as never, store, me: () => ({ id: BEN, name: 'Ben' }) })
  return {
    calls,
    store,
    desk,
    reads: () => reads,
    nowThere(threads: SpecCommentThread[]) {
      there = threads
    },
    holding(until: Promise<void> | null) {
      hold = until
    },
  }
}
const pick = (one: SpecCommentThread, name = 'Missing, 1 of 1', change = mainChange(one)!): OfferPick => ({ thread: one, change, name })
const unavailable = () => new PlatformApiError({ status: 503, code: 'unavailable' as never, message: 'x' })

describe('a press', () => {
  test('a change that waited and that somebody decided on since does not wait any more: accepted in the text, or taken away', async () => {
    const [one, two, three] = [finding(), finding(), finding()]
    const waits: Answer = { state: 'waits' }
    const { desk, store } = world([one, two, three], { [one.id]: waits, [two.id]: waits, [three.id]: waits })
    await desk.take([pick(one), pick(two), pick(three)], false)
    expect(desk.step()).toMatchObject({ accepted: 0, waits: 3 })
    const first = store.get(one.id)!
    store.change([{ ...first, status: 'resolved', suggestion: { ...first.suggestion!, status: 'accepted', canUndo: true } }])
    expect(desk.step()).toMatchObject({ accepted: 1, waits: 2, undo: [`s-${one.id}`, `s-${two.id}`, `s-${three.id}`] })
    // rejected: the finding is open again, without a change that waits
    store.change([{ ...store.get(two.id)!, suggestion: null }])
    expect(desk.step()).toMatchObject({ accepted: 1, waits: 1, undo: [`s-${one.id}`, `s-${three.id}`] })
    // what Undo takes back is what is left of the step
    await desk.undo()
    expect(desk.step()).toMatchObject({ back: 2, accepted: 0, waits: 0, undo: [] })
    // the only one was rejected: there is nothing to say any more
    await desk.take([pick(store.get(two.id)!)], false)
    expect(desk.step()).toMatchObject({ waits: 1 })
    store.change([{ ...store.get(two.id)!, suggestion: null }])
    expect(desk.step()).toBeNull()
  })
  test('accepted: the finding is settled at once, by this change and this person, and Undo knows the suggestion', async () => {
    const one = finding()
    const { desk, store, calls } = world([one])
    expect(await desk.take([pick(one)], true)).toEqual([one.id])
    expect(calls).toEqual([{ route: 'specs.offers.take', input: { params: { orgId: ORG, documentId: DOCUMENT }, body: { threadIds: [one.id], texts: [HERE.text], side: 'here', accept: true } } }])
    expect(store.get(one.id)).toMatchObject({ status: 'resolved', resolvedBy: BEN, resolvedByName: 'Ben', suggestion: { id: `s-${one.id}`, status: 'accepted', side: 'here', authorUserId: BEN, canUndo: true } })
    expect(desk.step()).toEqual({ accepted: 1, waits: 0, back: 0, kept: 0, elsewhere: 0, notElsewhere: 0, notes: [], isOfSeveral: false, undo: [`s-${one.id}`], failed: null })
  })

  test('it waits: the finding stays open with the suggestion, and why it waits is said', async () => {
    const one = finding()
    const { desk, store } = world([one], { [one.id]: { state: 'waits', reason: 'may_not_accept' } })
    await desk.take([pick(one)], true)
    expect(store.get(one.id)).toMatchObject({ status: 'open', resolvedBy: null, suggestion: { status: 'pending', authorUserId: BEN, authorName: 'Ben', canUndo: false } })
    expect(desk.step()).toMatchObject({ accepted: 0, waits: 1, undo: [`s-${one.id}`], notes: [{ key: OFFER_REASON_WORDS.may_not_accept }] })
  })

  test('accepting what somebody else suggested keeps its author', async () => {
    const one = finding({ suggestion: suggestion({ id: 's9', authorUserId: ANA }) })
    const { desk, store } = world([one], { [one.id]: { suggestionId: 's9' } })
    await desk.take([pick(one)], true)
    expect(store.get(one.id)?.suggestion).toMatchObject({ id: 's9', status: 'accepted', authorUserId: ANA, authorName: 'Ana Silva' })
  })

  test('refused: the finding is as before and nothing can be undone', async () => {
    const one = finding()
    const { desk, store } = world([one], { [one.id]: { state: 'refused', reason: 'full', suggestionId: null, documentId: null } })
    expect(await desk.take([pick(one)], true)).toEqual([])
    expect(store.get(one.id)).toEqual(one)
    expect(desk.step()).toMatchObject({ accepted: 0, waits: 0, undo: [], notes: [{ key: OFFER_REASON_WORDS.full }] })
  })

  test('pressed again while it is being taken it is one request; afterwards it can be pressed again', async () => {
    const one = finding()
    const { desk, calls, holding } = world([one], { [one.id]: { state: 'refused', reason: 'full', suggestionId: null } })
    const answered = Promise.withResolvers<void>()
    holding(answered.promise)
    const first = desk.take([pick(one)], true)
    expect(desk.isBusy(one.id)).toBe(true)
    expect(await Promise.all([desk.take([pick(one)], true), desk.take([pick(one)], false)])).toEqual([[], []])
    answered.resolve()
    await first
    expect([calls.length, desk.isBusy(one.id)]).toEqual([1, false])
    await desk.take([pick(one)], true)
    expect(calls).toHaveLength(2)
  })

  test('several with both places are two requests and one step; the notes name their finding', async () => {
    const [here, there, refused] = [finding(), finding({ offer: null, other: place(THERE) }), finding()]
    const { desk, calls } = world([here, there, refused], { [there.id]: { documentId: OTHER_DOCUMENT, state: 'waits' }, [refused.id]: { state: 'refused', reason: 'settled', suggestionId: null } })
    expect(await desk.take([pick(here, 'A'), pick(there, 'B'), pick(refused, 'C')], true)).toEqual([here.id, there.id])
    expect(calls.map(({ input }) => [input.body.side, input.body.threadIds])).toEqual([
      ['here', [here.id, refused.id]],
      ['there', [there.id]],
    ])
    expect(desk.step()).toEqual({ accepted: 1, waits: 1, back: 0, kept: 0, elsewhere: 0, notElsewhere: 0, notes: [{ name: 'C', key: OFFER_REASON_WORDS.settled }], isOfSeveral: true, undo: [`s-${here.id}`, `s-${there.id}`], failed: null })
  })

  test('the server fails: said, the finding is as before, it can be pressed again, and the comments are read again', async () => {
    const one = finding()
    const { desk, store, reads } = world([one], unavailable())
    expect(await desk.take([pick(one)], true)).toEqual([])
    expect(store.get(one.id)).toEqual(one)
    expect(desk.step()?.failed).toStartWith('specs.')
    expect(t(desk.step()!.failed!)).not.toStartWith('specs.')
    expect([desk.isBusy(one.id), desk.step()?.undo]).toEqual([false, []])
    await Bun.sleep(0)
    expect(reads()).toBeGreaterThan(0)
  })

  test('the second of two requests fails: what the first one did is told and can be undone', async () => {
    const [here, there] = [finding(), finding({ offer: null, other: place(THERE) })]
    const { desk } = world([here, there], { [there.id]: unavailable() })
    expect(await desk.take([pick(here), pick(there)], true)).toEqual([here.id])
    expect(desk.step()).toMatchObject({ accepted: 1, undo: [`s-${here.id}`] })
    expect(desk.step()?.failed).not.toBeNull()
  })

  test('words that are others by now: that place is old until the finding is written again, the other place is not', async () => {
    const one = finding({ other: place(THERE) })
    const { desk, store } = world([one], { [one.id]: { state: 'refused', reason: 'changed', suggestionId: null } })
    expect(desk.isOld(one, 'here')).toBe(false)
    await desk.take([pick(one)], true)
    expect([desk.isOld(one, 'here'), desk.isOld(one, 'there')]).toEqual([true, false])
    expect(desk.isOld({ ...one, updatedAt: '2026-12-28T10:00:00.000Z' }, 'here')).toBe(false)
    // and the text itself says it, for this document only
    const other = finding()
    store.setPlaced(new Map(), new Set([other.id]))
    expect([desk.isOld(other, 'here'), desk.isOld(other, 'there')]).toEqual([true, false])
  })
})

describe('accepting what waits', () => {
  test('it names the suggestion that the person saw, also where the finding itself offers nothing; settled, and Undo knows it', async () => {
    const one = finding({ offer: null, suggestion: suggestion({ id: 's-of-ana', authorUserId: ANA }) })
    const { desk, store, calls } = world([one], { [one.id]: { suggestionId: 's-of-ana' } })
    expect(await desk.accept(one, 'Missing, 1 of 1')).toEqual([one.id])
    expect(calls.map((call) => call.input.body)).toEqual([{ threadIds: [one.id], waiting: ['s-of-ana'], side: 'here', accept: true }])
    expect(store.get(one.id)).toMatchObject({ status: 'resolved', resolvedBy: BEN, suggestion: { id: 's-of-ana', status: 'accepted', authorUserId: ANA } })
    expect(desk.step()).toMatchObject({ accepted: 1, undo: ['s-of-ana'] })
  })

  test('somebody took it back meanwhile: that is said, and the finding is as before', async () => {
    const one = finding({ suggestion: suggestion() })
    const { desk, store } = world([one], { [one.id]: { state: 'refused', reason: 'not_waiting', suggestionId: null, documentId: null } })
    expect(await desk.accept(one, 'x')).toEqual([])
    expect(desk.step()!.notes.map((note) => t(note.key))).toEqual(['It does not wait any more: somebody took it back or rejected it.'])
    expect(store.get(one.id)!.status).toBe('open')
  })

  test('nothing is asked where nothing waits, or where the person cannot see which one', async () => {
    const all = [finding(), finding({ suggestion: suggestion({ status: 'accepted' }) }), finding({ suggestion: suggestion({ id: null }) }), finding({ suggestion: suggestion({ side: null }) })]
    const { desk, calls } = world(all)
    for (const one of all) expect(await desk.accept(one, 'x')).toEqual([])
    expect(calls).toEqual([])
  })
})

describe('the way back', () => {
  test('Undo takes back all of the step in one request, and the findings are open again', async () => {
    const [a, b] = [finding(), finding()]
    const { desk, store, calls } = world([a, b])
    await desk.take([pick(a), pick(b)], true)
    expect(await desk.undo()).toEqual([a.id, b.id])
    expect(calls[1]).toEqual({ route: 'specs.offers.takeBack', input: { params: { orgId: ORG, documentId: DOCUMENT }, body: { suggestionIds: [`s-${a.id}`, `s-${b.id}`] } } })
    for (const one of [a, b]) expect(store.get(one.id)).toMatchObject({ status: 'open', resolvedBy: null, resolvedAt: null, suggestion: null })
    expect(desk.step()).toMatchObject({ back: 2, accepted: 0, undo: [], notes: [] })
    // there is nothing left to undo
    expect(await desk.undo()).toEqual([])
    expect(calls).toHaveLength(2)
  })

  test('one that somebody wrote into meanwhile stays settled, with its name and why', async () => {
    const [a, b] = [finding(), finding()]
    const { desk, store } = world([a, b], {}, (suggestionId) => (suggestionId === `s-${b.id}` ? { suggestionId, state: 'refused', reason: 'changed' } : { suggestionId, state: 'taken_back', reason: null }))
    await desk.take([pick(a, 'Missing, 1 of 2'), pick(b, 'Missing, 2 of 2')], true)
    expect(await desk.undo()).toEqual([a.id])
    expect([store.get(a.id)?.status, store.get(b.id)?.status]).toEqual(['open', 'resolved'])
    expect(desk.step()).toMatchObject({ back: 1, isOfSeveral: true, notes: [{ name: 'Missing, 2 of 2', key: TAKE_BACK_REASON_WORDS.changed }] })
  })

  test('pressed twice it is one request; when the server fails it can be pressed again', async () => {
    const one = finding()
    let isBroken = true
    const { desk, calls, store } = world([one], {}, (suggestionId) => (isBroken ? unavailable() : { suggestionId, state: 'taken_back', reason: null }))
    await desk.take([pick(one)], true)
    const [first, second] = [desk.undo(), desk.undo()]
    expect(desk.isUndoing()).toBe(true)
    expect(await Promise.all([first, second])).toEqual([[], []])
    expect(calls).toHaveLength(2)
    expect([desk.isUndoing(), store.get(one.id)?.status, desk.step()?.undo]).toEqual([false, 'resolved', [`s-${one.id}`]])
    expect(desk.step()?.failed).not.toBeNull()
    isBroken = false
    expect(await desk.undo()).toEqual([one.id])
    expect(desk.step()).toMatchObject({ back: 1, failed: null, undo: [] })
  })

  test('pressed twice it is one request also for a finding that somebody deleted meanwhile', async () => {
    const one = finding()
    const { desk, calls, store, nowThere } = world([one])
    nowThere([])
    await desk.take([pick(one)], true)
    await store.refresh()
    expect(store.list()).toEqual([])
    expect(await Promise.all([desk.undo(), desk.undo()])).toEqual([[], []])
    expect(calls.map((call) => call.route)).toEqual(['specs.offers.take', 'specs.offers.takeBack'])
    expect(desk.step()).toMatchObject({ back: 1, notes: [], failed: null })
  })

  test('Take it back on a finding works without a step, and not while its change is being taken', async () => {
    const one = finding({ suggestion: suggestion({ id: 's9' }) })
    const { desk, calls, holding } = world([one], { [one.id]: { suggestionId: 's9' } })
    const answered = Promise.withResolvers<void>()
    holding(answered.promise)
    const taking = desk.take([pick(one)], true)
    expect(await desk.takeBack(['s9'])).toEqual([])
    answered.resolve()
    await taking
    expect(calls.map(({ route }) => route)).toEqual(['specs.offers.take'])
    expect(await desk.takeBack(['s9'])).toEqual([one.id])
  })

  test('each change of the desk is told, and the message is put away', async () => {
    const one = finding()
    const { desk } = world([one])
    let told = 0
    const stop = desk.subscribe(() => told++)
    await desk.take([pick(one)], true)
    expect(told).toBe(2)
    desk.putAway()
    expect([desk.step(), told]).toEqual([null, 3])
    stop()
    desk.putAway()
    expect(told).toBe(3)
  })
})

describe('what comes after a press', () => {
  test('the focus goes to the next finding, at the end to the last one before, and nowhere when none is left', () => {
    const list = ['a', 'b', 'c', 'd']
    expect(nextOf(list, ['b'])).toBe('c')
    expect(nextOf(list, ['d'])).toBe('c')
    expect(nextOf(list, ['a', 'c'])).toBe('d')
    expect(nextOf(list, ['b', 'd'])).toBe('c')
    expect(nextOf(list, ['c', 'd'])).toBe('b')
    expect(nextOf(list, list)).toBeNull()
    // one that is not in the list (its thread was open from a link)
    expect(nextOf(list, ['x'])).toBe('a')
    expect(nextOf([], ['x'])).toBeNull()
  })

  test('Write it again asks with the finding, the words it was about and those of now', () => {
    const one = finding({ comments: [comment({ body: '"Fast enough" can mean <anything> & more.' })] })
    const asked = againRequest(one, mainChange(one)!, 'lock it', t)
    for (const part of ['"Fast enough" can mean <anything> & more.', 'lock the account', 'lock it']) expect(asked).toContain(part)
    expect(asked).not.toContain('specs.comments')
    expect(againRequest(one, mainChange(one)!, null, t)).not.toContain('lock it')
    expect(againRequest(one, mainChange(one)!, 'x'.repeat(2000), t).length).toBeLessThan(1200)
    const other = finding({ offer: null, other: place(THERE) })
    expect(againRequest(other, mainChange(other)!, null, t)).toContain('Saved basket')
  })
})

function offersFor(extra: Partial<Offers> = {}): Offers {
  return {
    userId: ANA,
    maySuggest: true,
    right: 'yes',
    isApproved: false,
    atOnce: false,
    onAtOnce: () => {},
    isNotSaved: false,
    step: null,
    isUndoing: false,
    isBusy: () => false,
    isOld: () => false,
    onTake: async () => [],
    onAccept: async () => [],
    onDecide: async () => [],
    onTakeBack: () => {},
    onUndo: () => {},
    onPutAway: () => {},
    mayWriteAgain: () => true,
    onWriteAgain: () => {},
    shownAt: () => null,
    ...extra,
  }
}
const actions = (one: SpecCommentThread, extra: Partial<Offers> = {}, isGone = false) => render(createElement(OfferActions, { finding: one, name: 'Missing, 1 of 2', offers: offersFor(extra), isGone }))

describe('the buttons of a finding', () => {
  test('the words of the change, which finding, and the menu beside it', () => {
    const html = actions(finding())
    expect(textOf(html)).toBe('Use the higher number')
    expect(html).toContain('aria-label="Use the higher number: Missing, 1 of 2"')
    expect(html).toContain('data-offer-main="here"')
    expect(html).toContain('title="“lock the account” becomes “keep the higher number”."')
    expect(html).toContain('data-offer-menu')
    expect(actions(finding({ offer: null, other: place(THERE) }))).toContain('data-offer-main="there"')
  })

  test('none for who may not suggest, whose text is gone, or without a change', () => {
    expect(actions(finding(), { maySuggest: false })).toBe('')
    expect(actions(finding(), {}, true)).toBe('')
    expect(actions(finding({ offer: null }))).toBe('')
    expect(hasOfferActions({ finding: finding({ suggestion: suggestion({ status: 'accepted' }) }), offers: offersFor(), isGone: false })).toBe(false)
  })

  test('while it is being taken it says so and is locked', () => {
    const html = actions(finding(), { isBusy: () => true })
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('role="status"')
    expect(html.match(/disabled/g)!.length).toBeGreaterThanOrEqual(2)
  })

  test('old: Write it again in its place; the other place can still be changed from the menu', () => {
    const isOld: Offers['isOld'] = (_, change) => change.side === 'here'
    const alone = actions(finding(), { isOld })
    expect(textOf(alone)).toBe(t('specs.comments.offers.again.action'))
    expect(alone).not.toContain('data-offer-main')
    expect(alone).not.toContain('data-offer-menu')
    expect(actions(finding({ other: place(THERE) }), { isOld })).toContain('data-offer-menu')
    expect(actions(finding({ other: place(THERE) }), { isOld: () => true })).not.toContain('data-offer-menu')
  })

  test('old, and nobody can write it again: that is said, and the change of the other place becomes the button', () => {
    const extra: Partial<Offers> = { isOld: (_, change) => change.side === 'here', mayWriteAgain: () => false }
    const alone = actions(finding(), extra)
    expect(alone).toContain('data-offer-old')
    expect(alone).not.toContain('<button')
    const both = actions(finding({ other: place(THERE) }), extra)
    expect(both).toContain('data-offer-old')
    expect(both).toContain('data-offer-main="there"')
    expect(actions(finding({ other: place(THERE) }), { ...extra, isOld: () => true })).not.toContain('<button')
  })

  test('it waits: whoever may accepts it here, its author takes it back, others only read', () => {
    const waiting = finding({ suggestion: suggestion() })
    const own = actions(waiting)
    expect([own.includes('data-offer-accept'), own.includes('data-offer-take-back'), own.includes('data-offer-main')]).toEqual([true, true, false])
    const other = actions(waiting, { userId: BEN })
    expect([other.includes('data-offer-accept'), other.includes('data-offer-take-back')]).toEqual([true, false])
    expect(actions(waiting, { userId: BEN, right: 'no' })).toBe('')
    expect(actions(waiting, { right: 'no' })).not.toContain('data-offer-accept')
    // RVW-5: an answer to its question waits, and the finding itself offers nothing
    expect(actions(finding({ offer: null, suggestion: suggestion() }))).toContain('data-offer-accept')
    expect(actions(finding({ suggestion: suggestion({ id: null }) }))).not.toContain('data-offer-accept')
  })

  test('a suggestion that was written otherwise, and one of an approved document, are accepted where they stand, not here', () => {
    expect(actions(finding({ suggestion: suggestion({ side: null }) }))).not.toContain('data-offer-accept')
    expect(actions(finding({ suggestion: suggestion() }), { isApproved: true })).not.toContain('data-offer-accept')
    // the other document is not the approved one
    expect(actions(finding({ other: place(THERE), suggestion: suggestion({ side: 'there', documentId: OTHER_DOCUMENT }) }), { isApproved: true })).toContain('data-offer-accept')
  })

  test('who suggested it, with the way to it', () => {
    const line = (extra: Partial<SettledBy>, offers: Partial<Offers> = {}) => render(createElement(WaitingLine, { finding: finding({ suggestion: suggestion(extra) }), offers: offersFor(offers) }))
    const words = (html: string) => textOf(html).trim()
    expect(new Set([words(line({})), words(line({ authorUserId: BEN, authorName: 'Ben' })), words(line({ authorUserId: null, authorName: null }))]).size).toBe(3)
    expect(words(line({ authorUserId: BEN, authorName: 'Ben' }))).toContain('Ben')
    expect(line({})).not.toContain('<a')
    expect(line({}, { shownAt: () => ({ href: '/o/acme/x?suggestion=s1', onShow: null }) })).toContain('href="/o/acme/x?suggestion=s1"')
    expect(line({ status: 'accepted' })).toBe('')
  })

  test('settled by this change: Take it back only for who may, and only while it can be undone', () => {
    const line = (extra: Partial<SettledBy>, offers: Partial<Offers> = {}) =>
      render(createElement(SettledLine, { finding: finding({ status: 'resolved', suggestion: suggestion({ status: 'accepted', canUndo: true, ...extra }) }), offers: offersFor(offers) }))
    expect(line({})).toContain('data-offer-take-back')
    for (const html of [line({ canUndo: false }), line({}, { right: 'no' }), line({}, { maySuggest: false }), line({ id: null })]) {
      expect(html).toContain('data-offer-settled')
      expect(html).not.toContain('data-offer-take-back')
    }
    expect(textOf(line({ id: null }))).not.toBe(textOf(line({ canUndo: false })))
    expect(line({ status: 'pending' })).toBe('')
  })
})

describe('what the last press did', () => {
  const said = (step: Partial<OfferStep> | null, isUndoing = false) =>
    render(createElement(OffersSaid, { offers: { step: step && { accepted: 0, waits: 0, back: 0, kept: 0, elsewhere: 0, notElsewhere: 0, notes: [], isOfSeveral: false, undo: [], failed: null, ...step }, isUndoing, onUndo: () => {}, onPutAway: () => {} } }))

  test('the place for it is always there for who hears the page, and empty without a press', () => {
    expect(said(null)).toMatch(/sr-only[^>]*data-offers-said/)
    expect(textOf(said(null))).toBe('')
    expect(said(null)).toContain('role="status"')
  })

  test('how many are in the text, how many wait, and why, each with its finding where there were several', () => {
    const html = said({ accepted: 5, waits: 1, notes: [{ name: 'Unclear, 1 of 2', key: OFFER_REASON_WORDS.approved }], isOfSeveral: true, undo: ['a'] })
    expect(textOf(html)).toContain(t('specs.comments.offers.accepted', { count: 5 }))
    expect(textOf(html)).toContain(t('specs.comments.offers.waits', { count: 1 }))
    expect(textOf(html)).toContain('Unclear, 1 of 2')
    expect(html).toContain('data-offers-undo')
    expect(textOf(said({ waits: 1, notes: [{ name: 'Unclear, 1 of 2', key: OFFER_REASON_WORDS.approved }] }))).not.toContain('Unclear, 1 of 2')
  })

  test('nothing to undo: no Undo; while it is undone both buttons are locked', () => {
    expect(said({ notes: [{ name: '', key: OFFER_REASON_WORDS.full }] })).not.toContain('data-offers-undo')
    expect(said({ accepted: 1, undo: ['a'] }, true).match(/disabled/g)!.length).toBeGreaterThanOrEqual(2)
    expect(said({ failed: 'specs.comments.offers.close' })).toContain('data-offers-failed')
  })
})

describe('the list of findings with their changes', () => {
  function cards(threads: SpecCommentThread[], offers: Partial<Offers> | null = {}, active: string | null = null): string {
    return render(
      createElement(FindingCards, {
        threads,
        counts: countKinds(threads),
        view: ALL_FINDINGS,
        positions: new Map(threads.filter((one) => !one.orphanedAt).map((one, i) => [one.id, 10 * (i + 1)])),
        reviewedAt: null,
        active,
        placeAt: () => null,
        mayReply: true,
        mayDecide: () => true,
        offers: offers && offersFor(offers),
        hasSheet: true,
        onView: () => {},
        onOpen: () => {},
        onReply: () => {},
        onNotAProblem: async () => null,
        onAsk: () => {},
      }),
    )
  }
  const count = (html: string, what: string) => html.split(what).length - 1

  test('the change is the first button of a card, before Reply and Not a problem', () => {
    const html = cards([finding()])
    expect(html.indexOf('data-offer-main')).toBeLessThan(html.indexOf('data-finding-reply'))
    expect(html.indexOf('data-finding-reply')).toBeLessThan(html.indexOf('data-finding-dismiss'))
  })

  test('Choose several stands there for two that can be taken, not for one, nor for those that wait, are old, gone, or offer none', () => {
    expect(cards([finding(), finding()])).toContain('data-offers-choose=')
    const none = [finding({ offer: null }), finding({ suggestion: suggestion() }), finding({ orphanedAt: '2026-12-27T10:00:00.000Z' })]
    expect(cards([finding(), ...none])).not.toContain('data-offers-choose=')
    expect(cards([finding(), finding()], { isOld: () => true })).not.toContain('data-offers-choose=')
    expect(cards([finding(), finding()], { maySuggest: false })).not.toContain('data-offers-choose=')
  })

  test('an approved document says once what is needed, and each button points to it', () => {
    const html = cards([finding(), finding()], { isApproved: true })
    expect(count(html, 'data-offers-approved')).toBe(1)
    const id = /id="([^"]+)"[^>]*data-offers-approved/.exec(html)![1]!
    expect(count(html, `aria-describedby="${id}"`)).toBe(2)
    expect(cards([finding({ offer: null })], { isApproved: true })).not.toContain('data-offers-approved')
    expect(cards([finding()])).not.toContain('data-offers-approved')
  })

  test('without the right to comment nothing of it is there but what waits; the card of the open thread has it in the thread', () => {
    const waiting = finding({ suggestion: suggestion() })
    expect(cards([waiting], { userId: BEN, maySuggest: false, right: 'no' })).toContain('data-offer-waits')
    const open = cards([waiting, finding()], {}, waiting.id)
    expect(open).not.toContain('data-offer-waits')
    expect(count(open, 'data-offer-main')).toBe(1)
    expect(cards([finding()], null)).not.toContain('data-offer')
  })
})
