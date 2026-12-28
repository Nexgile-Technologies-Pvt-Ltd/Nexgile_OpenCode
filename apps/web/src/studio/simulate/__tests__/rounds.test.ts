/** What the page about simulated users works out by itself (QUA-4). The page as a whole: apps/web/e2e/studio/simulate.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { READY_USERS, ROUND_LIMITS } from '@nexgile/agent-spec/simulate'
import { STUDIO_ROUND_LIMITS as L, type StudioRound, type StudioRoundLine, type StudioRoundPlace } from '@nexgile/platform-client'
import { amountOf, canRun, conversationsOf, firstChoice, firstOfUser, firstToRead, placeKey, placeOfChoice, placeOfTalk, planOf, usersOf, whoOfTalk, wishesOf } from '../rounds'

const persona = (title: string, more = {}) => ({ title, who: 'Works in a warehouse.', writes: 'Short.', ...more })
const wish = (title: string, more = {}) => ({ title, with: { agent: 'desk' }, wants: 'It.', ...more })
const model = { personas: { zoe: persona('Zoe'), anna: persona('Anna', { attacks: true }) }, wishes: { password: wish('a new password'), all: wish('all customers', { refused: true }) } } as unknown as PackageModel
const nothing = { personas: {}, wishes: {} } as unknown as PackageModel
const line = (place: number, result: StudioRoundLine['result'], verdict: StudioRoundLine['verdict'] = null): StudioRoundLine => ({ place, result, verdict, ended: 'has_it', turns: 2, reached: true, costUsd: '0.01' })
const round = (more: Partial<StudioRound> = {}): StudioRound => ({
  id: 'r', version: 3, runtime: { id: 'rt', name: 'Berlin' }, area: 'try-out', users: [{ name: 'zoe', title: 'Zoe', attacks: false }, { name: 'gone', title: 'Gone', attacks: false }], wishes: [{ id: 'password', title: 'a new password', refused: false }],
  turns: 6, atOnce: 3, seed: 9, usd: '2.5', expectedUsd: null, costUsd: '0', startedBy: null, startedAt: '2026-12-28T10:00:00.000Z', endedAt: null, state: 'done', ended: 'all', message: null, counts: { over: 0, good: 0, notGood: 0, unknown: 0, missed: 0 }, ...more,
})
const at = (area: string, more: Partial<StudioRoundPlace> = {}): StudioRoundPlace => ({ runtimeId: 'rt', name: 'Berlin', area, isThere: true, isTooOld: false, roles: ['main', 'judge'], ...more })

test('the limits are those of the package format, which the Runtime reads the round with', () => {
  const { users, wishes, conversations, turns, atOnce, usd } = L
  expect({ users, wishes, conversations, turns, atOnce, usd }).toEqual({ users: ROUND_LIMITS.users, wishes: ROUND_LIMITS.wishes, conversations: ROUND_LIMITS.conversations, turns: ROUND_LIMITS.turns, atOnce: ROUND_LIMITS.atOnce, usd: ROUND_LIMITS.usd })
})

describe('who talks', () => {
  test('those of the project stand first, in the order of their titles, and then the ready ones', () => {
    expect(usersOf(model).slice(0, 3)).toEqual([
      { name: 'anna', title: 'Anna', attacks: true, isReady: false }, { name: 'zoe', title: 'Zoe', attacks: false, isReady: false },
      { name: `ready:${READY_USERS[0]!.id}`, title: READY_USERS[0]!.title, attacks: READY_USERS[0]!.attacks ?? false, isReady: true },
    ])
    expect(usersOf(nothing)).toHaveLength(READY_USERS.length)
    expect(wishesOf(model)).toEqual([{ id: 'password', title: 'a new password', refused: false }, { id: 'all', title: 'all customers', refused: true }])
  })
  test('before the first round: the users of the project, or five ready ones, and all wishes', () => {
    expect(firstChoice(model, null)).toEqual({ users: ['anna', 'zoe'], wishes: ['password', 'all'], turns: 8, usd: '1.50', place: null, atOnce: 5, seed: 1 })
    expect(firstChoice(nothing, null)).toMatchObject({ users: READY_USERS.slice(0, 5).map(({ id }) => `ready:${id}`), wishes: [] })
  })
  test('after a round: the same again, as far as it is still there', () => {
    expect(firstChoice(model, round())).toEqual({ users: ['zoe'], wishes: ['password'], turns: 6, usd: '2.50', place: 'rt try-out', atOnce: 3, seed: 9 })
    expect(firstChoice(nothing, round())).toMatchObject({ users: READY_USERS.slice(0, 5).map(({ id }) => `ready:${id}`), wishes: [] })
  })
  test('never more than a round may have', () => {
    const many = (count: number, one: (title: string) => unknown) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`n${index}`, one(`N ${String(index).padStart(3, '0')}`)]))
    const large = { personas: many(100, persona), wishes: many(200, wish) } as unknown as PackageModel
    const { users, wishes, usd } = firstChoice(large, null)
    expect([users.length, wishes.length]).toEqual([20, 10])
    expect(planOf({ users, wishes, usd }, null).problem).toBeNull()
  })
})

describe('the plan', () => {
  const plan = (users: number, wishes: number, usd = '1.50', each: string | null = null) => planOf({ users: Array.from({ length: users }, String), wishes: Array.from({ length: wishes }, String), usd }, each)
  test('says how many conversations there are, and about what they cost when a round before it says so', () => {
    expect(plan(5, 4)).toEqual({ conversations: 20, aboutUsd: null, problem: null })
    expect(plan(5, 4, '1.50', '0.041')).toEqual({ conversations: 20, aboutUsd: expect.closeTo(0.82, 10), problem: null })
    expect(plan(0, 4, '1.50', '0.041')).toEqual({ conversations: 0, aboutUsd: null, problem: 'no_users' })
  })
  test.each([[5, 0, '1', 'no_wishes'], [0, 0, '1', 'no_wishes'], [0, 3, '1', 'no_users'], [21, 1, '1', 'too_many'], [1, 21, '1', 'too_many'], [20, 11, '1', 'too_many'], [20, 10, '1', null], [1, 1, 'much', 'amount']] as const)('%i users and %i wishes for %s: %s', (users, wishes, usd, problem) => {
    expect(plan(users, wishes, usd).problem).toBe(problem)
  })
  test.each([['1.50', '1.50'], ['1,5', '1.5'], [' 2 ', '2'], ['500', '500'], ['１.５', '1.5'], ['0', null], ['0.00', null], ['500.01', null], ['1.505', null], ['-1', null], ['1e2', null], ['', null], ['1.50 USD', null], ['1.500,00', null]] as const)('%j is the amount %j', (typed, amount) => expect(amountOf(typed)).toBe(amount))
})

describe('where', () => {
  test('a Runtime that is there, knows the order and has a model that judges', () => {
    expect([at('a'), at('a', { roles: null }), at('a', { roles: ['main'] }), at('a', { isThere: false }), at('a', { isTooOld: true })].map(canRun)).toEqual([true, true, false, false, false])
  })
  test('the one that was chosen, or the first one that can', () => {
    const places = [at('a', { isThere: false }), at('b'), at('c')]
    expect(placeOfChoice(places, placeKey(at('c')))!.area).toBe('c')
    // the person chose it: it is not changed behind their back when it goes away
    expect(placeOfChoice(places, placeKey(at('a')))!.area).toBe('a')
    expect(placeOfChoice(places, 'rt gone')!.area).toBe('b')
    expect(placeOfChoice(places.slice(0, 1), null)!.area).toBe('a')
    expect(placeOfChoice([], null)).toBeNull()
  })
})

describe('the conversations of a round', () => {
  const four = round({ users: ['a', 'b', 'c'].map((name) => ({ name, title: name, attacks: false })), wishes: ['x', 'y', 'z', 'w'].map((id) => ({ id, title: id, refused: false })) })
  test('each has a place, by its user and its wish', () => {
    const all = Array.from({ length: conversationsOf(four) }, (_, place) => whoOfTalk(four, place))
    expect(all.map(({ user, wish }) => placeOfTalk(four, user, wish))).toEqual(Array.from({ length: 12 }, (_, place) => place))
    expect(all[5]).toEqual({ user: 1, wish: 1 })
  })
  test('one that is not good is read first, and what a person said counts', () => {
    expect(firstToRead([])).toBeNull()
    expect(firstToRead([line(0, 'good'), line(3, 'good')])).toBe(0)
    expect(firstToRead([line(0, 'good'), line(1, 'unknown'), line(7, 'not_good'), line(5, 'not_good')])).toBe(5)
    expect(firstToRead([line(0, 'good'), line(5, 'not_good', 'good'), line(9, 'good', 'not_good')])).toBe(9)
  })
  test('of another user, the one about the same wish, or the one that is read first', () => {
    const talks = [line(0, 'good'), line(4, 'good'), line(6, 'not_good')]
    expect(firstOfUser(four, talks, 1, 0)).toBe(4)
    expect(firstOfUser(four, talks, 1, 3)).toBe(6)
    expect(firstOfUser(four, talks, 2, 1)).toBe(9)
  })
})
