/** The words of a review on their way to the platform (PRQ-5): stored a second later, kept in this tab until then, and never overwritten in silence. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, PULL_REQUEST_REVIEW_LIMITS, type PullRequestDraft, type PullRequestOwnReviewAnswer } from '@nexgile/platform-client'
import { createOwnReview, NotStored, REVIEW, SAVE_AFTER_MS, SENDING_MS, TooLong, type NewPlace, type OwnReviewStore } from '../own-review'

const HEAD = 'a'.repeat(40)
const AT = { orgId: '01890000-0000-7000-8000-000000000001', repositoryId: '01890000-0000-7000-8000-000000000002', number: 214 }
const PLACE: NewPlace = { head: HEAD, place: { path: 'src/checkout.ts', side: 'new', from: 87, to: 87 }, lines: ['  const v = await voucherOf(id)'], before: null, after: null }
const no = (status: number, code: string, details?: object) => new PlatformApiError({ status, code: code as never, message: 'no', ...(details ? { details } : {}) } as never)

/** A platform with one review in it, as the service keeps it (`apps/platform-api/src/pull-requests/review`). */
function platform() {
  const there = { version: 0, body: '', drafts: new Map<string, { version: number; body: string }>(), sending: null as PullRequestOwnReviewAnswer['sending'] }
  const calls: string[] = []
  let refuse: ((route: string) => unknown) | null = null
  let loses = false
  const answerNow = (): PullRequestOwnReviewAnswer => ({
    head: HEAD, version: there.version, body: there.body, sending: there.sending, me: { account: 'linked', login: 'olivia-acme', own: null, mayApproveOwn: false }, may: { comment: true, approve: true, merge: true, repair: true, ask: true }, repairs: [],
    drafts: [...there.drafts].map(([id, { version, body }]): PullRequestDraft => ({ id, version, body, place: 'place' in PLACE ? PLACE.place : null, marked: null, isLost: false, replyTo: null, words: null, savedAt: '2026-12-31T10:00:00.000Z', repair: null })),
  })
  const call = async (route: string, { params, body }: { params: { draftId?: string }; body?: { body: string; version: number; decision: 'comment'; asMe: boolean; drafts: Array<{ id: string; version: number }> } }) => {
    calls.push(route.replace('pullRequestReview.', ''))
    // an answer takes a moment, and shows what was there when it was asked
    const now = structuredClone(answerNow())
    await Promise.resolve()
    const refused = await refuse?.(route)
    if (refused) throw refused
    if (route.endsWith('.get')) return now
    if (there.sending?.state === 'sending') throw no(409, 'conflict', { reason: 'being_sent' })
    if (route.endsWith('.save')) {
      if (there.version !== body!.version) throw no(409, 'conflict', { reason: 'changed' })
      there.body = body!.body
      return { version: ++there.version }
    }
    if (route.endsWith('.saveDraft')) {
      const before = there.drafts.get(params.draftId!)
      if (body!.version === 0 ? before && before.body !== body!.body : !before) throw body!.version === 0 ? no(409, 'conflict', { reason: 'changed' }) : no(404, 'not_found')
      if (before && body!.version !== 0 && before.version !== body!.version) throw no(409, 'conflict', { reason: 'changed' })
      const version = body!.version === 0 ? 1 : before!.version + 1
      there.drafts.set(params.draftId!, { version, body: body!.body })
      if (loses) throw no(503, 'unavailable')
      return { version }
    }
    if (route.endsWith('.deleteDraft')) { if (!there.drafts.delete(params.draftId!)) throw no(404, 'not_found'); return undefined }
    const isAsSeen = body!.version === there.version && body!.drafts.length === there.drafts.size && body!.drafts.every((one) => there.drafts.get(one.id)?.version === one.version)
    if (!isAsSeen) throw no(409, 'conflict', { reason: 'changed' })
    there.sending = { state: 'sending', decision: body!.decision, asMe: body!.asMe, problem: null, part: null, words: null, total: there.drafts.size, there: 0, at: '2026-12-31T10:00:00.000Z' }
    return { sending: there.sending }
  }
  return { there, calls, client: { call } as never, refuse: (how: typeof refuse) => { refuse = how }, lose: (is: boolean) => { loses = is } }
}
const memory = () => {
  const all = new Map<string, string>()
  return { all, getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => void all.set(key, value), removeItem: (key: string) => void all.delete(key) }
}
/** Time that goes on when the test says so. */
function clock() {
  let [now, last] = [0, 0]
  const timers = new Map<number, { at: number; run(): void }>()
  const settle = async () => { for (let n = 0; n < 60; n++) await Promise.resolve() }
  return {
    setTimer: (run: () => void, ms: number) => { timers.set(++last, { at: now + ms, run }); return last }, clearTimer: (timer: unknown) => void timers.delete(timer as number), settle,
    async go(ms: number) {
      await settle()
      const end = now + ms
      for (;;) {
        const [id, next] = [...timers].filter(([, one]) => one.at <= end).sort(([, a], [, b]) => a.at - b.at)[0] ?? []
        if (!id || !next) break
        timers.delete(id)
        now = next.at
        next.run()
        await settle()
      }
      now = end
    },
  }
}
async function opened(world = platform(), storage = memory()) {
  const time = clock()
  let last = 0
  const make = () => createOwnReview({ client: world.client, at: AT, storage, key: 'k', newId: () => `d${++last}`, setTimer: time.setTimer, clearTimer: time.clearTimer })
  const store = make()
  store.read(HEAD)
  await time.settle()
  return { world, storage, time, store, make }
}
const bodies = (store: OwnReviewStore) => store.now().comments.map(({ body }) => body)

describe('what a person writes in a review', () => {
  test('is stored a second after the last letter, each text by itself, and stands in this tab until then', async () => {
    const { world, storage, time, store } = await opened()
    const id = store.begin(PLACE)
    store.type(id, 'What hap')
    store.type(REVIEW, 'Nearly')
    await time.go(SAVE_AFTER_MS - 1)
    store.type(id, 'What happens?')
    expect(world.calls).toEqual(['get'])
    expect(storage.all.get('k')).toContain('What happens?')
    expect(store.now().isUnsaved).toBe(true)
    await time.go(SAVE_AFTER_MS)
    expect(world.calls).toEqual(['get', 'save', 'saveDraft'])
    expect([...world.there.drafts.values()]).toEqual([{ version: 1, body: 'What happens?' }])
    expect(world.there.body).toBe('Nearly')
    expect(store.now().isUnsaved).toBe(false)
    expect(storage.all.size).toBe(0)
    // nothing was typed, so nothing goes out
    await time.go(SAVE_AFTER_MS * 5)
    expect(world.calls).toHaveLength(3)
  })
  test('goes on where it was after a reload, also when nothing had reached the platform', async () => {
    const { world, storage, time, store, make } = await opened()
    world.refuse((route) => (route.endsWith('.saveDraft') ? no(401, 'unauthenticated') : null))
    store.type(store.begin(PLACE), 'Before the sign-in ended')
    await time.go(SAVE_AFTER_MS)
    store.stop()
    world.refuse(null)
    const again = make()
    expect(bodies(again)).toEqual(['Before the sign-in ended'])
    again.read(HEAD)
    await time.go(SAVE_AFTER_MS)
    expect([...world.there.drafts.values()]).toEqual([{ version: 1, body: 'Before the sign-in ended' }])
    expect(storage.all.size).toBe(0)
  })
  test('is stored at once when somebody leaves the page or stops writing', async () => {
    const { world, time, store } = await opened()
    const id = store.begin(PLACE)
    store.type(id, 'Kept')
    store.close(id)
    await time.settle()
    expect(world.there.drafts.get(id)).toEqual({ version: 1, body: 'Kept' })
    expect(store.text(id)!.isOpen).toBe(false)
    store.type(REVIEW, 'All of it')
    store.stop()
    await time.settle()
    expect(world.there.body).toBe('All of it')
  })
  test('an answer that was lost makes no second comment and asks nobody anything, also when somebody typed on', async () => {
    const { world, time, store } = await opened()
    const id = store.begin(PLACE)
    store.type(id, 'One')
    world.lose(true)
    await time.go(SAVE_AFTER_MS)
    expect(store.text(id)!.error).not.toBeNull()
    world.lose(false)
    store.type(id, 'One and a half')
    await time.go(60_000)
    expect(store.text(id)!.other).toBeNull()
    expect([...world.there.drafts]).toEqual([[id, { version: 2, body: 'One and a half' }]])
    expect(store.now().isUnsaved).toBe(false)
  })
  test('tries again by itself when the platform is away, and not when it said no', async () => {
    const { world, time, store } = await opened()
    world.refuse(() => no(503, 'unavailable'))
    store.type(REVIEW, 'Waits')
    await time.go(SAVE_AFTER_MS + 30_000)
    const tries = world.calls.length
    expect(tries).toBeGreaterThan(2)
    expect(tries).toBeLessThan(8)
    world.refuse(null)
    await time.go(60_000)
    expect(world.there.body).toBe('Waits')
    const id = store.begin(PLACE)
    world.refuse(() => no(400, 'validation_failed'))
    store.type(id, 'Not here')
    const before = world.calls.length
    await time.go(300_000)
    expect(world.calls.length).toBe(before + 1)
    expect(store.text(id)!.error).not.toBeNull()
  })
  test('an empty new comment is none, and an old one that was emptied has its words again', async () => {
    const { world, time, store } = await opened()
    const id = store.begin(PLACE)
    expect(store.begin(PLACE)).toBe(id)
    store.close(id)
    expect(bodies(store)).toEqual([])
    const next = store.begin(PLACE)
    store.type(next, 'There')
    store.close(next)
    await time.settle()
    store.open(next)
    store.type(next, '  ')
    await time.go(SAVE_AFTER_MS)
    expect(world.there.drafts.get(next)!.body).toBe('There')
    store.close(next)
    expect(bodies(store)).toEqual(['There'])
    await store.remove(next)
    expect(world.there.drafts.size).toBe(0)
    expect(bodies(store)).toEqual([])
  })
})

describe('two tabs', () => {
  test('show the same, and what one of them stored is no news for words that were not touched', async () => {
    const { world, time, store } = await opened()
    world.there.drafts.set('other', { version: 3, body: 'From the other tab' })
    world.there.body = 'There'
    world.there.version = 4
    store.again()
    await time.settle()
    expect(bodies(store)).toEqual(['From the other tab'])
    expect(store.now().review.body).toBe('There')
    world.there.drafts.clear()
    store.again()
    await time.settle()
    expect(bodies(store)).toEqual([])
  })
  test('with different words are both shown, and a person says which ones stay', async () => {
    const { world, time, store } = await opened()
    const id = store.begin(PLACE)
    store.type(id, 'One')
    store.type(REVIEW, 'One')
    await time.go(SAVE_AFTER_MS)
    world.there.drafts.set(id, { version: 2, body: 'Two' })
    world.there.body = 'Two'
    world.there.version = 2
    store.type(id, 'One, more')
    store.type(REVIEW, 'One, more')
    await time.go(SAVE_AFTER_MS)
    expect(store.text(id)).toMatchObject({ body: 'One, more', other: { body: 'Two', version: 2 } })
    // nothing goes out before somebody said it, and nothing can be sent
    store.type(id, 'One, more!')
    await time.go(60_000)
    expect(world.there.drafts.get(id)!.body).toBe('Two')
    await expect(store.send(HEAD, 'comment', true)).rejects.toBeInstanceOf(NotStored)
    store.settle(id, 'mine')
    store.settle(REVIEW, 'other')
    await time.go(SAVE_AFTER_MS)
    expect(world.there.drafts.get(id)).toEqual({ version: 3, body: 'One, more!' })
    expect(store.now().review).toMatchObject({ body: 'Two', other: null })
  })
  test('a comment that was sent there while somebody wrote on here is not lost', async () => {
    const { world, time, store } = await opened()
    const id = store.begin(PLACE)
    store.type(id, 'One')
    await time.go(SAVE_AFTER_MS)
    world.there.drafts.clear()
    store.type(id, 'One, and more')
    await time.go(SAVE_AFTER_MS)
    expect(store.text(id)).toMatchObject({ body: 'One, and more', other: { body: null } })
    store.settle(id, 'mine')
    await time.go(SAVE_AFTER_MS)
    expect([...world.there.drafts.values()]).toEqual([{ version: 1, body: 'One, and more' }])
    expect(world.there.drafts.has(id)).toBe(false)
  })
  test('an answer that is older than what was stored meanwhile takes nothing away', async () => {
    const { world, time, store } = await opened()
    const id = store.begin(PLACE)
    store.type(id, 'New')
    store.again()
    store.close(id)
    await time.settle()
    expect(bodies(store)).toEqual(['New'])
    expect(world.there.drafts.size).toBe(1)
    void store.remove(id)
    store.again()
    await time.settle()
    expect(bodies(store)).toEqual([])
  })
})

describe('a review that is sent', () => {
  test('has every word that stands on the page, and nothing of it changes on its way', async () => {
    const { world, time, store } = await opened()
    const id = store.begin(PLACE)
    store.type(id, 'The last words')
    store.type(REVIEW, 'Please')
    store.begin({ head: HEAD, replyTo: 'c1' })
    await store.send(HEAD, 'ask_for_changes', true)
    expect([...world.there.drafts.values()]).toEqual([{ version: 1, body: 'The last words' }])
    expect(store.now().isLocked).toBe(true)
    // the empty answer that somebody had opened went away
    expect(bodies(store)).toEqual(['The last words'])
    store.type(id, 'More')
    expect(bodies(store)).toEqual(['The last words'])
    world.there.sending = { ...world.there.sending!, state: 'sent', there: 1 }
    world.there.drafts.clear()
    world.there.body = ''
    world.there.version++
    await time.go(SENDING_MS)
    expect(store.now()).toMatchObject({ isLocked: false, comments: [], review: { body: '' } })
    const reads = world.calls.length
    await time.go(SENDING_MS * 10)
    expect(world.calls.length).toBe(reads)
  })
  test('is not sent when a word could not be stored, and says which one', async () => {
    const { world, store } = await opened()
    const id = store.begin(PLACE)
    store.type(id, 'Not there')
    world.refuse((route) => (route.endsWith('.saveDraft') ? no(503, 'unavailable') : null))
    const failed = await store.send(HEAD, 'comment', true).catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(NotStored)
    expect((failed as NotStored).id).toBe(id)
    expect(world.calls).not.toContain('send')
  })
  test('sent in another tab: this one is locked, and its last words stay', async () => {
    const { world, time, store } = await opened()
    world.there.sending = { state: 'sending', decision: 'approve', asMe: true, problem: null, part: null, words: null, total: 0, there: 0, at: '2026-12-31T10:00:00.000Z' }
    store.type(REVIEW, 'Too late')
    await time.go(SAVE_AFTER_MS)
    expect(store.now().isLocked).toBe(true)
    world.there.sending = { ...world.there.sending, state: 'sent' }
    await time.go(SENDING_MS + SAVE_AFTER_MS)
    expect(world.there.body).toBe('Too late')
  })
})

describe('what crosses on the way', () => {
  test('an answer that was asked for before the last words were stored is old, and takes nothing back', async () => {
    const { world, time, store } = await opened()
    const id = store.begin(PLACE)
    store.type(id, 'One')
    await time.go(SAVE_AFTER_MS)
    let come = () => {}
    const slow = new Promise<void>((resolve) => { come = resolve })
    world.refuse((route) => (route.endsWith('.get') ? slow : null))
    store.again()
    store.type(id, 'One and two')
    await time.go(SAVE_AFTER_MS)
    expect(world.there.drafts.get(id)).toEqual({ version: 2, body: 'One and two' })
    world.refuse(null)
    come()
    await time.settle()
    expect(bodies(store)).toEqual(['One and two'])
    // and what is typed on goes out with the number that the platform has
    store.type(id, 'One, two, three')
    await time.go(SAVE_AFTER_MS)
    expect(world.there.drafts.get(id)).toEqual({ version: 3, body: 'One, two, three' })
  })

  test('a comment that was deleted in another tab is deleted here without a word; one that cannot be deleted stays', async () => {
    const { world, time, store } = await opened()
    const [first, second] = [store.begin(PLACE), store.begin({ ...PLACE, place: { path: 'src/checkout.ts', side: 'new', from: 90, to: 90 } })]
    store.type(first, 'First')
    store.type(second, 'Second')
    await time.go(SAVE_AFTER_MS)
    world.there.drafts.delete(first)
    await store.remove(first)
    expect(bodies(store)).toEqual(['Second'])
    world.refuse(() => no(503, 'unavailable'))
    expect(await store.remove(second).catch((failed: PlatformApiError) => failed.status)).toBe(503)
    expect(bodies(store)).toEqual(['Second'])
  })

  test('a review that is refused is asked for again, so that the page shows why', async () => {
    const { world, time, store } = await opened()
    store.type(REVIEW, 'Good')
    await time.go(SAVE_AFTER_MS)
    world.refuse((route) => (route.endsWith('.send') ? no(409, 'conflict', { reason: 'head_moved' }) : null))
    expect(await store.send(HEAD, 'approve', true).catch((failed: PlatformApiError) => failed.status)).toBe(409)
    await time.settle()
    expect(world.calls).toEqual(['get', 'save', 'send', 'get'])
    expect(store.now().review.body).toBe('Good')
  })
})

describe('a comment whose lines are gone', () => {
  const moved = async () => {
    const world = await opened()
    const id = world.store.begin(PLACE)
    world.store.type(id, 'What happens?')
    world.store.type(REVIEW, 'Nearly there.')
    await world.time.go(SAVE_AFTER_MS)
    return { ...world, id }
  }

  test('goes into the text of the review with its place, and only then goes here', async () => {
    const { world, store, id } = await moved()
    await store.moveIntoReview(id, 'src/checkout.ts:87')
    expect(world.there.body).toBe('Nearly there.\n\nsrc/checkout.ts:87\nWhat happens?')
    expect([world.there.drafts.size, bodies(store)]).toEqual([0, []])
    expect(world.calls.slice(-2)).toEqual(['save', 'deleteDraft'])
  })

  test('stays when the text could not be stored, and stands there once after a second press', async () => {
    const { world, store, id } = await moved()
    world.refuse((route) => (route.endsWith('.save') ? no(503, 'unavailable') : null))
    expect(await store.moveIntoReview(id, 'src/checkout.ts:87').catch((failed: Error) => failed)).toBeInstanceOf(NotStored)
    expect([world.there.body, world.there.drafts.size, bodies(store)]).toEqual(['Nearly there.', 1, ['What happens?']])
    world.refuse(null)
    await store.moveIntoReview(id, 'src/checkout.ts:87')
    expect(world.there.body).toBe('Nearly there.\n\nsrc/checkout.ts:87\nWhat happens?')
    expect(world.there.drafts.size).toBe(0)
  })

  test('stays where it is when both do not fit into one text', async () => {
    const { world, time, store, id } = await moved()
    const long = 'a'.repeat(PULL_REQUEST_REVIEW_LIMITS.bodyChars - 10)
    store.type(REVIEW, long)
    await time.go(SAVE_AFTER_MS)
    expect(await store.moveIntoReview(id, 'src/checkout.ts:87').catch((failed: Error) => failed)).toBeInstanceOf(TooLong)
    expect([store.now().review.body === long, world.there.body === long, bodies(store)]).toEqual([true, true, ['What happens?']])
  })
})
