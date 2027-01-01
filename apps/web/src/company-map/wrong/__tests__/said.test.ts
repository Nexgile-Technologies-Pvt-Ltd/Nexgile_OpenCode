/** DRF-5 (#2450): what somebody said of answers is read once for all of them, and again while something moves. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { MapWrongSaid } from '@nexgile/platform-client'
import { nextLook, type SayClient, SaidStore, saidStore } from '../said'
import { rowsOf } from '../SayDialog'
import { rightWords, stateWords, wrongProblem } from '../words'

setupI18n()
const { t } = i18n
const NOW = Date.parse('2027-01-01T10:00:00Z')
const said = (over: Partial<MapWrongSaid> = {}): MapWrongSaid => ({
  id: 's1', wrongId: 'w1', about: { kind: 'asked', id: 'a1' }, question: 'How many?', said: 'No.', right: null, at: '2027-01-01T09:59:50Z', state: 'looking', cause: null, reason: null, sentence: null, entry: null, endedAt: null, ...over,
})

describe('when it is worth looking again', () => {
  test('often while the agent looks, seldom after two minutes and while people decide, and never for what has ended', () => {
    expect(nextLook([], NOW)).toBeNull()
    expect(nextLook([said()], NOW)).toBe(3_000)
    expect(nextLook([said({ at: '2027-01-01T09:57:59Z' })], NOW)).toBe(15_000)
    expect(nextLook([said({ at: '2027-01-01T08:00:00Z' }), said()], NOW)).toBe(3_000)
    for (const state of ['found', 'in_map', 'unsure'] as const) expect(nextLook([said({ state })], NOW)).toBe(60_000)
    for (const state of ['better', 'right', 'refused'] as const) expect(nextLook([said({ state })], NOW)).toBeNull()
  })
})

describe('the store of a page', () => {
  const calls: Array<{ route: string; body?: unknown }> = []
  let answer: () => Promise<unknown> = async () => ({ items: [], nextCursor: null })
  const client = { call: async (route: string, { body }: { body?: unknown }) => { calls.push({ route, body }); return answer() } } as unknown as SayClient
  const document = globalThis.document
  beforeEach(() => { calls.length = 0; globalThis.document = { visibilityState: 'visible' } as never })
  afterEach(() => { globalThis.document = document })

  test('many answers of a page are one question to the platform, and the last one that goes stops it', async () => {
    answer = async () => ({ items: [said()], nextCursor: null })
    const store = new SaidStore(client, 'o1')
    let told = 0
    const leave = [1, 2, 3].map(() => store.subscribe(() => { told += 1 }))
    await Bun.sleep(1)
    expect(calls).toHaveLength(1)
    expect(told).toBe(3)
    expect(store.snapshot()).toEqual([said()])
    for (const one of leave) one()
    expect(store.snapshot()).toBe(store.snapshot())
  })

  test('what was just said is not taken back by an older answer that is on its way', async () => {
    let give = (_: unknown) => {}
    answer = () => new Promise((done) => { give = done })
    const store = new SaidStore(client, 'o1')
    const leave = store.subscribe(() => {})
    const late = give
    answer = async () => said({ id: 's2' })
    await store.say({ id: 's2', about: { kind: 'asked', id: 'a1' }, said: 'No.' })
    late({ items: [], nextCursor: null })
    await Bun.sleep(1)
    expect(store.snapshot().map(({ id }) => id)).toEqual(['s2'])
    // said once more of the same answer it takes the place of what was said before
    answer = async () => said({ id: 's3' })
    await store.say({ id: 's3', about: { kind: 'asked', id: 'a1' }, said: 'Still no.' })
    expect(store.snapshot().map(({ id }) => id)).toEqual(['s3'])
    answer = async () => ({ removed: true })
    await store.takeBack('s3')
    expect(store.snapshot()).toEqual([])
    leave()
  })

  test('the answers stay as they are when it cannot be read', async () => {
    answer = async () => { throw new Error('gone') }
    const store = new SaidStore(client, 'o1')
    const leave = store.subscribe(() => {})
    await Bun.sleep(1)
    expect(store.snapshot()).toEqual([])
    leave()
  })

  test('another person and another organisation have another one', () => {
    expect(saidStore(client, 'u1', 'o1')).toBe(saidStore(client, 'u1', 'o1'))
    expect(saidStore(client, 'u2', 'o1')).not.toBe(saidStore(client, 'u1', 'o1'))
    expect(saidStore(client, 'u1', 'o2')).not.toBe(saidStore(client, 'u1', 'o1'))
  })
})

test('a number belongs to a row where the answer has one number for each, and to nobody can say which where it has two', () => {
  const points = (labels: string[], columns = 1) => ({ points: { labels, series: Array.from({ length: columns }, () => ({ name: 'n', values: labels.map(() => '1') })), isCut: false } })
  expect(rowsOf({ points: null })).toEqual([])
  expect(rowsOf(points(['DE', 'FR', '', ' ', 'DE', 'x'.repeat(5_000)]))).toEqual(['DE', 'FR'])
  expect(rowsOf(points(['DE', 'FR'], 2))).toBeNull()
})

describe('words', () => {
  test('each state and each reason has a sentence, and a reason stands only where it says something', () => {
    for (const state of ['looking', 'found', 'in_map', 'better', 'right', 'unsure', 'refused'] as const) {
      for (const reason of [null, 'same_now', 'own_rows', 'known', 'meant', 'nothing', 'no_model', 'away', 'limit', 'gone'] as const) {
        const all = stateWords({ state, reason }, t)
        expect(all.join(' ')).not.toContain('companyMap.')
        expect([state, reason, all.length]).toEqual([state, reason, reason !== null && (state === 'right' || state === 'unsure') ? 2 : 1])
      }
    }
  })
  test('the right number is written as the language writes it, with the row that it is for', () => {
    expect(rightWords({ is: '1234.50', row: null }, t)).toBe('the right number is 1,234.50')
    expect(rightWords({ is: '-3', row: 'West' }, t)).toBe('the right number of West is -3')
  })
  test('what is refused says what to do', () => {
    const of = (code: string, details?: unknown) => wrongProblem(new PlatformApiError({ status: 409, code: code as never, message: 'no', details })).key
    expect(of('conflict', { reason: 'gone' })).toBe('companyMap.wrong.refused.mapChanged')
    expect(of('conflict', { reason: 'closed' })).toBe('companyMap.wrong.refused.closed')
    expect(of('conflict', { reason: 'nobody' })).toBe('companyMap.wrong.refused.nobody')
    expect(of('conflict', { reason: 'changed' })).toBe('companyMap.wrong.refused.changed')
    expect(of('not_found', { reason: 'not_yours' })).toBe('companyMap.wrong.refused.notYours')
    expect(of('not_found')).toBe('companyMap.wrong.refused.gone')
    expect(of('limit_reached', { limit: 'company_wrong_answers_person' })).toBe('companyMap.wrong.refused.manyOfYours')
    expect(of('limit_reached', { limit: 'company_wrong_answers' })).toBe('companyMap.wrong.refused.many')
  })
})
