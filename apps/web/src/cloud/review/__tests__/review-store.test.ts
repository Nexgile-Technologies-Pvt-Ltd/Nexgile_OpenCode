/** PRQ-1: what a card of a pull request knows of its review: when it asks, and what a press does. */
import { describe, expect, test } from 'bun:test'
import { createReviewStore, REVIEW_BEGINS_MS, REVIEW_FAILED_MAX_MS, REVIEW_RESTS_MS, REVIEW_WORKS_MS, reviewStoreFor, type ReviewStore } from '../review-store'
import { pullRequestAt } from '../review-words'
import { answerOf, findingOf, fixOf, ORG, PR_URL, refusal, REPOSITORY, reviewClient, reviewOf } from './fixtures'

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

function world(answers: Record<string, unknown[]>) {
  const { client, calls, count } = reviewClient(answers)
  const timers: Array<{ fn: () => void; ms: number }> = []
  let isVisible = true
  let now = 1_000
  let onVisible = () => {}
  const store: ReviewStore = createReviewStore({
    client, orgId: ORG, url: PR_URL, number: 214,
    setTimer: (fn, ms) => {
      const timer = { fn, ms }
      timers.push(timer)
      return timer
    },
    clearTimer: (h) => void timers.splice(timers.indexOf(h as never), 1),
    visible: () => isVisible,
    onVisible: (listener) => {
      onVisible = listener
      return () => (onVisible = () => {})
    },
    now: () => now,
  })
  return {
    store, calls, count, timers,
    async tick() {
      timers.shift()!.fn()
      await settle()
    },
    later: (ms: number) => void (now += ms),
    async see(value: boolean) {
      isVisible = value
      onVisible()
      await settle()
    },
  }
}

describe('when it asks', () => {
  test('the pull request by its page and number; every five seconds while a review runs, then once a minute', async () => {
    const w = world({ 'reviews.get': [answerOf({ review: reviewOf({ status: 'running', step: 'look' }), findings: [] }), answerOf()] })
    const end = w.store.watch(true)
    await settle()
    expect(w.calls[0]).toEqual({ route: 'reviews.get', input: { params: { orgId: ORG }, query: { url: PR_URL, number: 214 } } })
    expect(w.timers.map((t) => t.ms)).toEqual([REVIEW_WORKS_MS])
    await w.tick()
    expect(w.store.snapshot().answer?.review?.status).toBe('completed')
    expect(w.timers.map((t) => t.ms)).toEqual([REVIEW_RESTS_MS])
    end()
    expect(w.timers).toEqual([])
  })

  test('a new pull request whose review is about to begin: every five seconds for two minutes, then once a minute', async () => {
    const none = answerOf({ review: null, findings: [] })
    const w = world({ 'reviews.get': [none, none, none] })
    w.store.watch(true)
    await settle()
    expect(w.timers.map((t) => t.ms)).toEqual([REVIEW_WORKS_MS])
    w.later(REVIEW_BEGINS_MS - 1)
    await w.tick()
    expect(w.timers.map((t) => t.ms)).toEqual([REVIEW_WORKS_MS])
    w.later(1)
    await w.tick()
    expect(w.timers.map((t) => t.ms)).toEqual([REVIEW_RESTS_MS])
    const off = world({ 'reviews.get': [answerOf({ isOn: false, review: null, findings: [] })] })
    off.store.watch(true)
    await settle()
    expect(off.timers.map((t) => t.ms)).toEqual([REVIEW_RESTS_MS])
  })

  test('every five seconds while an agent repairs a finding', async () => {
    const w = world({ 'reviews.get': [answerOf({ findings: [findingOf({ fix: fixOf() })] })] })
    w.store.watch(true)
    await settle()
    expect(w.timers.map((t) => t.ms)).toEqual([REVIEW_WORKS_MS])
  })

  test('once for a pull request that is merged, and not while nobody sees the page', async () => {
    const merged = world({ 'reviews.get': [answerOf()] })
    merged.store.watch(false)
    await settle()
    expect([merged.count('reviews.get'), merged.timers.length]).toEqual([1, 0])
    const w = world({ 'reviews.get': [answerOf()] })
    w.store.watch(true)
    await settle()
    await w.see(false)
    expect(w.timers).toEqual([])
    await w.see(true)
    expect(w.count('reviews.get')).toBe(2)
  })

  test('two cards of one pull request ask once, and an open one keeps it going', async () => {
    const w = world({ 'reviews.get': [answerOf()] })
    const first = w.store.watch(false)
    await settle()
    const second = w.store.watch(true)
    expect([w.count('reviews.get'), w.timers.length]).toEqual([1, 1])
    first()
    expect(w.timers.length).toBe(1)
    second()
    expect(w.timers.length).toBe(0)
    const { client } = reviewClient({})
    const store = (url: string) => reviewStoreFor(client, ORG, pullRequestAt(url)!)
    expect(store('https://github.com/Acme/Shop/pull/214/files')).toBe(store(PR_URL))
    expect(store('https://github.com/acme/shop/pull/215')).not.toBe(store(PR_URL))
    // the same name and number on another host is another pull request
    expect(store('https://git.example.test/acme/shop/-/merge_requests/214')).not.toBe(store('https://gitlab.com/acme/shop/-/merge_requests/214'))
  })

  test('a read that fails is tried again more and more seldom, and what is known stays', async () => {
    const w = world({ 'reviews.get': [answerOf(), refusal(503, 'unavailable')] })
    w.store.watch(true)
    await settle()
    const pauses: number[] = []
    for (let i = 0; i < 9; i++) {
      await w.tick()
      pauses.push(w.timers[0]!.ms)
    }
    expect(pauses.slice(0, 3)).toEqual([10_000, 20_000, 40_000])
    expect(pauses.at(-1)).toBe(REVIEW_FAILED_MAX_MS)
    expect(w.store.snapshot()).toMatchObject({ isOff: false, problem: { key: 'cloud.review.refused.host' } })
    expect(w.store.snapshot().answer?.findings).toHaveLength(1)
  })

  test('a repository that the person may not read, or a switch that is off, is not asked for again', async () => {
    for (const no of [refusal(404, 'not_found'), refusal(403, 'feature_disabled')]) {
      const w = world({ 'reviews.get': [no] })
      w.store.watch(true)
      await settle()
      expect(w.store.snapshot()).toEqual({ answer: null, problem: null, isReading: false, isOff: true })
      expect(w.timers).toEqual([])
    }
  })
})

describe('what a press does', () => {
  test('a closed finding is shown at once, and an older answer does not bring it back', async () => {
    const finding = findingOf()
    let answerRead = (_: unknown) => {}
    const w = world({
      'reviews.get': [answerOf({ findings: [finding] }), () => new Promise((resolve) => (answerRead = resolve)), answerOf({ findings: [{ ...finding, status: 'closed' }] })],
      'reviews.findings.update': [{ ...finding, status: 'closed' }],
    })
    w.store.watch(true)
    await settle()
    // a read is on its way while the person presses
    void w.store.load()
    await settle()
    expect(await w.store.setStatus(finding.id, 'closed')).toBeNull()
    expect(w.calls.at(-1)).toEqual({ route: 'reviews.findings.update', input: { params: { orgId: ORG, findingId: finding.id }, body: { status: 'closed' } } })
    expect(w.store.snapshot().answer?.findings[0]?.status).toBe('closed')
    answerRead(answerOf({ findings: [finding] }))
    await settle()
    expect(w.store.snapshot().answer?.findings[0]?.status).toBe('closed')
    expect(w.count('reviews.get')).toBe(3)
  })

  test('a finding goes to an agent, and the card follows its thread', async () => {
    const finding = findingOf()
    const given = { ...finding, fix: fixOf({ state: 'queued', link: null }) }
    const w = world({ 'reviews.get': [answerOf({ findings: [finding] }), answerOf({ findings: [given] })], 'reviews.findings.fix': [given] })
    w.store.watch(true)
    await settle()
    expect(await w.store.fix(finding.id)).toBeNull()
    await settle()
    expect(w.store.snapshot().answer?.findings[0]?.fix?.state).toBe('queued')
    expect(w.timers.map((t) => t.ms)).toEqual([REVIEW_WORKS_MS])
  })

  test('what was refused has words, and a finding that somebody else changed is read again', async () => {
    const finding = findingOf()
    const w = world({
      'reviews.get': [answerOf({ findings: [finding] }), answerOf({ findings: [{ ...finding, status: 'solved' }] })],
      'reviews.findings.fix': [refusal(409, 'conflict', { reason: 'solved' }), refusal(503, 'unavailable'), refusal(402, 'quota_exceeded', { limitKey: 'cowork_threads.waiting', limit: 50, used: 50 }), refusal(409, 'conflict', { reason: 'something new' })],
    })
    w.store.watch(true)
    await settle()
    expect(await w.store.fix(finding.id)).toEqual({ key: 'cloud.review.refused.solved' })
    await settle()
    expect(w.store.snapshot().answer?.findings[0]?.status).toBe('solved')
    expect(await w.store.fix(finding.id)).toEqual({ key: 'cloud.review.refused.host' })
    expect(await w.store.fix(finding.id)).toMatchObject({ usageLink: true })
    expect((await w.store.fix(finding.id))?.key).toStartWith('web.common.unexpected')
  })

  test('another review is asked for by the id of the repository', async () => {
    const w = world({ 'reviews.get': [answerOf(), answerOf({ review: reviewOf({ status: 'queued' }) })], 'reviews.again': [{ queued: true }] })
    w.store.watch(true)
    await settle()
    expect(await w.store.again()).toBeNull()
    await settle()
    expect(w.calls[1]).toEqual({ route: 'reviews.again', input: { params: { orgId: ORG }, body: { repositoryId: REPOSITORY, number: 214 } } })
    expect(w.store.snapshot().answer?.review?.status).toBe('queued')
  })
})
