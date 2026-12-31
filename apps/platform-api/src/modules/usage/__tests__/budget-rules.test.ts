import { describe, expect, test } from 'bun:test'
import type { BudgetPeriod, BudgetScope, BudgetWork } from '@nexgile/platform-client'
import { budgetsFor, decide, endedOf, MICRO, ownBudgets, slackOf, smallAmountOf, stateOf, toMicro, toUsd, type BudgetRow, type Standing } from '../budget-rules.ts'

let n = 0
const budget = (scope: BudgetScope, amountUsd: number | null, over: Partial<BudgetRow> = {}): BudgetRow => ({
  id: `b${++n}`,
  scope,
  userId: null,
  work: 'all' as BudgetWork,
  period: 'day' as BudgetPeriod,
  amount: amountUsd === null ? null : toMicro(amountUsd),
  warnPercent: 80,
  version: 1,
  updatedAt: new Date(0),
  ...over,
})
const standing = (amountUsd: number, usedUsd: number, heldUsd = 0, over: Partial<BudgetRow> = {}, end = '2026-12-31T00:00:00Z'): Standing => ({
  budget: { ...budget('each_person', amountUsd, over), amount: toMicro(amountUsd) },
  span: { start: new Date('2026-12-30T00:00:00Z'), end: new Date(end) },
  used: toMicro(usedUsd),
  held: toMicro(heldUsd),
})

describe('which budgets hold', () => {
  const org = budget('organization', 2000, { period: 'month' })
  const automations = budget('organization', 300, { period: 'month', work: 'automation' })
  const each = budget('each_person', 25)
  const eachChat = budget('each_person', 10, { work: 'chat' })
  const mia = budget('person', 60, { userId: 'mia', period: 'week' })
  const rows = [org, automations, each, eachChat, mia]

  test('those of the organisation and of each person, for this kind of work', () => {
    expect(budgetsFor(rows, 'eddie', 'chat')).toEqual([org, each, eachChat])
    expect(budgetsFor(rows, 'eddie', 'thread')).toEqual([org, each])
    expect(budgetsFor(rows, 'eddie', 'automation')).toEqual([org, automations, each])
  })
  test('an exception stands in place of what each person has for the same kind of work, also with another period', () => {
    expect(budgetsFor(rows, 'mia', 'thread')).toEqual([org, mia])
    // what each person has for chats still holds: the exception is for everything
    expect(budgetsFor(rows, 'mia', 'chat')).toEqual([org, eachChat, mia])
    const free = budget('person', null, { userId: 'olivia' })
    expect(budgetsFor([...rows, free], 'olivia', 'thread')).toEqual([org, free])
  })
  test('work of nobody counts for the organisation alone', () => {
    expect(budgetsFor(rows, null, 'automation')).toEqual([org, automations])
    expect(ownBudgets(rows, null)).toEqual([org, automations])
  })
  test('every budget that counts something of a person', () => {
    expect(ownBudgets(rows, 'eddie')).toEqual([org, automations, each, eachChat])
  })
})

describe('how a budget stands', () => {
  test('the warning at its percent, the end at all of it', () => {
    const amount = toMicro(25)
    expect(stateOf(toMicro(19.99), amount, 80)).toBe('ok')
    expect(stateOf(toMicro(20), amount, 80)).toBe('warned')
    expect(stateOf(toMicro(25), amount, 80)).toBe('ended')
    expect(stateOf(toMicro(1e6), null, 80)).toBe('ok')
    // a budget of nothing is at its end from the start
    expect(stateOf(0, 0, 80)).toBe('ended')
  })
  test('of several that ended, the one that lasts longest is named; of two that end together, the person\'s own', () => {
    const day = standing(25, 25)
    const month = standing(2000, 2000, 0, { scope: 'organization', period: 'month' }, '2027-01-31T00:00:00Z')
    expect(endedOf([day, month, standing(10, 1)])).toBe(month)
    const orgDay = standing(100, 100, 0, { scope: 'organization' })
    expect(endedOf([orgDay, day])).toBe(day)
    expect(endedOf([standing(10, 9)])).toBeNull()
  })
})

describe('whether a call may start', () => {
  const state = (standings: Standing[], needUsd: number) => decide(standings, toMicro(needUsd)).state

  test('without a budget, and while there is room', () => {
    expect(decide([], toMicro(3))).toEqual({ state: 'granted', extra: MICRO / 4 })
    expect(state([standing(25, 10)], 1)).toBe('granted')
  })
  test('nothing starts at the end, also what costs nothing', () => {
    const over = standing(25, 25.01)
    expect(decide([standing(100, 1), over], 0)).toEqual({ state: 'ended', by: over })
    expect(state([standing(0, 0)], 0)).toBe('ended')
  })
  test('alone, a call that costs more than what is left still starts, and so does one that costs more than the whole budget', () => {
    expect(state([standing(25, 24.9)], 3)).toBe('granted')
    expect(state([standing(0.1, 0)], 3)).toBe('granted')
  })
  test('beside others it waits until they gave back what they did not use', () => {
    expect(state([standing(25, 24, 0.9)], 3)).toBe('wait')
    expect(state([standing(25, 20, 2)], 3)).toBe('granted')
    // one budget with room does not help another one without
    expect(state([standing(1000, 0), standing(25, 24, 0.9)], 3)).toBe('wait')
  })
  test('together they go at most the slack over a budget, if each costs the most it can', () => {
    for (const amountUsd of [0.5, 2, 5, 25, 50, 100, 2000]) {
      for (const needUsd of [0.01, 0.2, 0.8, 1.6]) {
        let held = 0
        let calls = 0
        while (calls < 10_000 && state([standing(amountUsd, 0, held)], needUsd) === 'granted') {
          held = Math.round((held + needUsd) * 1e6) / 1e6
          calls++
        }
        const over = held - amountUsd
        // one call alone may cost what it wants
        if (calls > 1) expect(over).toBeLessThanOrEqual(Math.max(amountUsd * 0.02, Math.min(1, amountUsd / 10)) + 1e-9)
        expect(calls).toBeGreaterThan(0)
      }
    }
  })
  test('the small amount on top is never more than a quarter of a dollar, one percent, or a tenth of what is left', () => {
    expect(smallAmountOf(toMicro(2000), toMicro(1000))).toBe(toMicro(0.25))
    expect(smallAmountOf(toMicro(10), toMicro(9))).toBe(toMicro(0.1))
    expect(smallAmountOf(toMicro(10), toMicro(0.5))).toBe(toMicro(0.05))
    expect(smallAmountOf(toMicro(10), toMicro(-3))).toBe(0)
    expect(decide([standing(10, 0), standing(2000, 0)], 0)).toEqual({ state: 'granted', extra: toMicro(0.1) })
  })
  test('the slack', () => {
    expect([1, 5, 25, 50, 100, 2000].map((usd) => toUsd(slackOf(toMicro(usd))))).toEqual([0.1, 0.5, 0.5, 0.5, 1, 20])
  })
})
