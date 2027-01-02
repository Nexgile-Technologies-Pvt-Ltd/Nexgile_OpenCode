/** CTL-12: what the small sign at a box says, when it is there, and how often the platform is asked. */
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import type { OwnBudgets } from '@nexgile/platform-client'
import { OwnBudgetsReader, SIGN_REFRESH_MS, signOf } from '../own-use'
import { partWords } from '../OwnUse'

type Own = OwnBudgets['budgets'][number]
const DAY_END = '2099-01-02T00:00:00.000Z'
const budget = (of: Partial<Own> = {}): Own => ({ id: 'b', scope: 'each_person', work: 'all', period: 'day', amountUsd: 25, usedUsd: 21, state: 'warned', resetsAt: DAY_END, ...of })
const own = (...budgets: Own[]): OwnBudgets => ({ budgets, today: { usedUsd: 0, byWork: [] }, month: { usedUsd: 0, byWork: [] }, timeZone: 'Europe/Berlin' })

describe('what the sign says', () => {
  test('nothing before the warning, and nothing without a budget', () => {
    expect(signOf(own(), ['chat'], false)).toBeNull()
    expect(signOf(own(budget({ usedUsd: 19.99, state: 'ok' })), ['chat'], false)).toBeNull()
    expect(signOf(own(budget({ amountUsd: null, state: 'ok' })), ['chat'], false)).toBeNull()
  })
  test('from the warning on what is left', () => {
    expect(signOf(own(budget({ usedUsd: 20, state: 'warned' })), ['chat'], false)).toEqual({ budgetId: 'b', period: 'day', amountUsd: 25, leftUsd: 5, isShared: false, isEnd: false, resetsAt: DAY_END, timeZone: 'Europe/Berlin' })
  })
  test('what a group shares is said to be shared', () => {
    expect(signOf(own(budget({ scope: 'group', group: { id: 'g', name: 'Mobile' } })), ['chat'], false)).toMatchObject({ isShared: true, leftUsd: 4 })
  })
  test('switched off: only from 95 percent on, whatever the warning is', () => {
    expect(signOf(own(budget({ usedUsd: 23.74 })), ['chat'], true)).toBeNull()
    expect(signOf(own(budget({ usedUsd: 23.75 })), ['chat'], true)).toMatchObject({ leftUsd: 1.25 })
    expect(signOf(own(budget({ usedUsd: 24.9, state: 'ok' })), ['chat'], true)).toBeNull()
    expect(signOf(own(budget({ usedUsd: 25, state: 'ended' })), ['chat'], true)).toMatchObject({ leftUsd: 0, isEnd: true })
  })
  test('of several the one that is nearest to its end, and of those for other work none', () => {
    const [day, month] = [budget({ id: 'day', usedUsd: 21 }), budget({ id: 'month', period: 'month', amountUsd: 100, usedUsd: 96 })]
    expect(signOf(own(day, month), ['chat'], false)).toMatchObject({ budgetId: 'month', leftUsd: 4 })
    const chats = budget({ id: 'chats', work: 'chat', amountUsd: 10, usedUsd: 9.9 })
    expect(signOf(own(day, chats), ['chat'], false)).toMatchObject({ budgetId: 'chats' })
    expect(signOf(own(day, chats), ['thread'], false)).toMatchObject({ budgetId: 'day' })
    expect(signOf(own(chats), ['studio'], false)).toBeNull()
  })
  test('one at its end goes before one that is nearly there; a budget of 0 is at its end; of the organisation nobody learns an amount', () => {
    const near = budget({ id: 'near', amountUsd: 1000, usedUsd: 999.9 })
    expect(signOf(own(near, budget({ id: 'zero', amountUsd: 0, usedUsd: 0, state: 'ended' })), ['chat'], false)).toMatchObject({ budgetId: 'zero', isEnd: true, leftUsd: 0 })
    expect(signOf(own(near, budget({ id: 'org', scope: 'organization', amountUsd: null, usedUsd: null, state: 'ended' })), ['chat'], false)).toMatchObject({ budgetId: 'org', amountUsd: null, leftUsd: 0, isEnd: true })
  })
})

describe('asking the platform', () => {
  beforeEach(() => void jest.useFakeTimers())
  afterEach(() => void jest.useRealTimers())
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }

  test('one question for all boxes of a space, every minute while one is open, and none after the last one closed', async () => {
    const asked: string[] = []
    const reader = new OwnBudgetsReader((orgId) => { asked.push(orgId); return Promise.resolve(own(budget({ usedUsd: asked.length }))) })
    const [first, second] = [reader.watch('a'), reader.watch('a')]
    await settle()
    expect(asked).toEqual(['a'])
    jest.advanceTimersByTime(SIGN_REFRESH_MS)
    await settle()
    expect(asked).toEqual(['a', 'a'])
    first()
    first()
    jest.advanceTimersByTime(SIGN_REFRESH_MS)
    await settle()
    expect(asked).toHaveLength(3)
    second()
    jest.advanceTimersByTime(10 * SIGN_REFRESH_MS)
    await settle()
    expect(asked).toHaveLength(3)
    expect(reader.of('a')?.budgets[0]?.usedUsd).toBe(3)
    expect(reader.of('b')).toBeNull()
  })
  test('two at the same moment share an answer; one that fails leaves what was known', async () => {
    let n = 0
    let told = 0
    const reader = new OwnBudgetsReader(() => (++n === 2 ? Promise.reject(new Error('away')) : Promise.resolve(own(budget({ usedUsd: n })))))
    reader.subscribe(() => { told += 1 })
    await Promise.all([reader.read('a'), reader.read('a')])
    expect([n, told]).toEqual([1, 1])
    await reader.read('a')
    expect([n, told, reader.of('a')?.budgets[0]?.usedUsd]).toEqual([2, 1, 1])
    await reader.read('a')
    expect(reader.of('a')?.budgets[0]?.usedUsd).toBe(3)
  })
  test('after something changed it is asked once more, when an answer is on its way that can be from before (#2493)', async () => {
    const answers: Array<(own: OwnBudgets) => void> = []
    const reader = new OwnBudgetsReader(() => new Promise((answer) => { answers.push(answer) }))
    void reader.read('a')
    const after = reader.readAfter('a')
    answers[0]!(own(budget({ usedUsd: 21 })))
    await settle()
    expect(answers).toHaveLength(2)
    answers[1]!(own(budget({ usedUsd: 24 })))
    await after
    expect([answers.length, reader.of('a')?.budgets[0]?.usedUsd]).toEqual([2, 24])
    // none is on its way: asked at once, and only once
    void reader.readAfter('a')
    expect(answers).toHaveLength(3)
  })
})

describe('what stands below the cost of a chat', () => {
  const words = (usedUsd: number, cost?: number, isKnown = true) => partWords({ usedUsd, todayUsd: usedUsd / 2, monthUsd: usedUsd, seconds: 1, works: ['chat'], isKnown }, cost, 'en', (key) => key)
  test('a part of it, nothing of it, or nothing at all where nobody knows', () => {
    expect([words(2, 4), words(2, 2), words(2), words(0, 4), words(0, 0, false)]).toEqual(['web.budgets.part.some', 'web.budgets.part.some', 'web.budgets.part.some', 'web.budgets.part.none', null])
  })
  test('never more "of this" than it is: names, suggestions and stopped answers are in the budget alone (#2305)', () => {
    expect([words(0.47, 0.42), words(0.425, 0.42), words(0.424, 0.42)]).toEqual(['web.budgets.part.more', 'web.budgets.part.more', 'web.budgets.part.some'])
  })
})
