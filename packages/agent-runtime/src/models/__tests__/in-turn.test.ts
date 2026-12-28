/** The list of models of a role (MDL-2): who answers, when the next one steps in, and what the others cost. With a clock that does not wait. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, PassedOver, Stop } from '../../contracts/index.ts'
import { startVendors, type MadeUpVendors, type SeenRequest, type VendorPlan } from '../../testing/vendors.ts'
import { digestOfTest, type ModelClientParts, type ModelSettings, statesInMemory } from '../index.ts'
import { makeClient, PRICES, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => void (vendors = await startVendors()))
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

type Answered = Extract<ModelAnswer, { kind: 'answer' }>
type Failed = Extract<ModelAnswer, { kind: 'failed' }>

const first = { connection: 'chat', model: 'made-up-first', prices: PRICES }
const second = { connection: 'chat', model: 'made-up-second', prices: { input: '1.00', output: '2.00' } }
const third = { connection: 'anthropic', model: 'made-up-third', prices: { input: '2.00', output: '4.00' } }
const DOWN: VendorPlan = { kind: 'error', status: 503 }

const more = (address: string): Record<string, Record<string, unknown>> => ({ eu: { kind: 'openai-compatible', address: `${address}/v1`, key: 'none', labels: ['eu'] } })
const settingsWith = (main: Record<string, unknown>, roles: Record<string, Record<string, unknown>> = {}): ModelSettings => {
  const all = [main, ...((main.next as Array<Record<string, unknown>> | undefined) ?? [])]
  // `settingsOf` takes the connections of the roles alone
  return settingsOf(vendors, { ...Object.fromEntries(all.map((one, at) => [`uses-${at}`, { connection: one.connection, model: `uses-${at}` }])), ...roles, main }, more(vendors.address))
}

/** What each model of the test does now. What is not here answers. */
type Doing = Record<string, VendorPlan | undefined>
const planFor = (doing: Doing, count = 200) => vendors.plan(...Array.from({ length: count }, () => ({ body }: SeenRequest) => doing[String(body.model)] ?? ({ kind: 'text', text: [`${String(body.model)} says hello.`] } as VendorPlan)))
const asked = () => vendors.seen.map(({ body }) => String(body.model).replace('made-up-', ''))
const saidOf = (passed: PassedOver[] | undefined) => (passed ?? []).map(({ model, reason }) => `${model.replace('made-up-', '')} ${reason}`)

function made(settings: ModelSettings, { isTested = () => true, areTestsGood = () => true, stop, refuses }: { isTested?: (digest: string) => boolean; areTestsGood?: (model: string) => boolean; stop?: (model: string | undefined) => Stop | null; refuses?: ModelClientParts['refuses'] } = {}) {
  return makeClient(vendors, settings, {
    reserveTested: async ({ model }) => areTestsGood(model),
    states: statesInMemory((_area, digest) => isTested(digest)),
    ...(stop && { stop: ({ model }) => stop(model) }),
    ...(refuses && { refuses }),
  })
}
const later = (clock: { waitUntil(time: Date): Promise<void>; now(): Date }, seconds: number) => clock.waitUntil(new Date(clock.now().getTime() + seconds * 1000))

describe('who answers', () => {
  const settings = () => settingsWith({ ...first, next: [second, third] })

  test('the first one, and nothing is said about the others', async () => {
    planFor({})
    const answer = (await made(settings()).client.call(request())) as Answered
    expect(answer.model.model).toBe('made-up-first')
    expect(answer).not.toHaveProperty('passedOver')
    expect(answer).not.toHaveProperty('left')
    expect(asked()).toEqual(['first'])
  })

  test('a trouble of one second: whoever saw it first asks the same model once more', async () => {
    let times = 0
    vendors.plan(() => (times++ === 0 ? DOWN : { kind: 'text' }), () => ({ kind: 'text' }))
    const { client, clock } = made(settings())
    const answer = (await client.call(request())) as Answered
    expect(answer.model.model).toBe('made-up-first')
    expect(answer.tries.map(({ failure }) => failure)).toEqual(['server_error', null])
    expect(clock.waits).toEqual([1_000])
    // and it is forgotten: the next call asks it at once
    planFor({})
    await client.call(request())
    expect(asked()).toEqual(['first', 'first', 'first'])
  })

  test('ten that see the same trouble: one waits and asks once more, the others go to the next one at once', async () => {
    planFor({ 'made-up-first': DOWN })
    const { client, clock } = made(settings())
    // the second is over when nine of them have their answer
    const { waitUntil } = clock
    const { promise: nineAnswered, resolve } = Promise.withResolvers<void>()
    clock.waitUntil = async (time, signal) => {
      await nineAnswered
      await waitUntil(time, signal)
    }
    let count = 0
    const ask = async () => {
      const answer = await client.call(request())
      if (++count === 9) resolve()
      return answer as Answered
    }
    const answers = await Promise.all(Array.from({ length: 10 }, ask))
    expect(answers.map(({ model }) => model.model)).toEqual(Array(10).fill('made-up-second'))
    expect(clock.waits).toEqual([1_000])
    expect(asked().filter((which) => which === 'first')).toHaveLength(11)
  })

  test.each([
    ['503', DOWN, 'away'],
    ['429', { kind: 'error', status: 429 }, 'limit'],
    ['no connection', { kind: 'hang_up' }, 'away'],
    ['200 with an error inside', { kind: 'error', status: 200, body: '{"error":{"message":"The server is overloaded"}}' }, 'away'],
    ['200 with an error that says nothing', { kind: 'error', status: 200, body: '{"error":{"message":"made-up"}}' }, 'away'],
  ] as Array<[string, VendorPlan, string]>)('the second one after %s of the first', async (_name, plan, reason) => {
    planFor({ 'made-up-first': plan })
    const answer = (await made(settings()).client.call(request())) as Answered
    expect(answer.kind).toBe('answer')
    expect(answer.model.model).toBe('made-up-second')
    expect(answer.message.text).toBe('made-up-second says hello.')
    expect(saidOf(answer.passedOver)).toEqual([`first ${reason}`])
  })

  test('the third one when the first two are off, and from then on without asking them', async () => {
    planFor({ 'made-up-first': DOWN, 'made-up-second': { kind: 'hang_up' } })
    const { client, clock } = made(settings())
    const answer = (await client.call(request())) as Answered
    expect(answer.model.model).toBe('made-up-third')
    expect(saidOf(answer.passedOver)).toEqual(['first away', 'second away'])
    expect(answer.passedOver![0]!.since).toBe('2027-01-31T09:30:00.000Z')
    expect(asked()).toEqual(['first', 'first', 'second', 'second', 'third'])
    const waited = clock.waits.length
    const next = (await client.call(request())) as Answered
    expect(next.model.model).toBe('made-up-third')
    expect(asked().slice(5)).toEqual(['third'])
    expect(clock.waits).toHaveLength(waited)
    expect(next.tries).toHaveLength(1)
    // at the price of the one that answered: 600 × 2 + 400 × 2 + 25 × 4
    expect(next.costUsd).toBe('0.0021')
  })

  test.each([
    ['a bad answer', { kind: 'text', text: [''] }, 'answer'],
    ['a refused key', { kind: 'error', status: 401 }, 'not_allowed'],
    ['a model that is gone', { kind: 'error', status: 404, code: 'not_found_error', message: 'The model does not exist' }, 'model_gone'],
    ['a request that the vendor does not take', { kind: 'error', status: 400 }, 'bad_request'],
    ['a text that is too long', { kind: 'error', status: 413 }, 'too_long'],
    ['the filter', { kind: 'filtered' }, 'filtered'],
  ] as Array<[string, VendorPlan, string]>)('nobody steps in for the first one because of %s', async (_name, plan, expected) => {
    planFor({ 'made-up-first': plan })
    const answer = await made(settings()).client.call(request())
    expect<string>(answer.kind === 'failed' ? answer.code : answer.kind).toBe(expected)
    expect(answer.model?.model).toBe('made-up-first')
    expect(asked()).toEqual(['first'])
  })

  test.each([
    ['a refused key', { kind: 'error', status: 401 }, 'not_allowed'],
    ['a model that is gone', { kind: 'error', status: 404, code: 'not_found_error', message: 'The model does not exist' }, 'model_gone'],
    ['a request that it does not take', { kind: 'error', status: 400 }, 'bad_request'],
    ['a text that is too long for it', { kind: 'error', status: 413 }, 'too_long'],
  ] as Array<[string, VendorPlan, string]>)('the third one when the second says no because of %s', async (_name, plan, reason) => {
    planFor({ 'made-up-first': DOWN, 'made-up-second': plan })
    const answer = (await made(settings()).client.call(request())) as Answered
    expect(answer.model.model).toBe('made-up-third')
    expect(saidOf(answer.passedOver)).toEqual(['first away', `second ${reason}`])
  })

  test('another role has its own list', async () => {
    planFor({ 'made-up-first': DOWN })
    const { client } = made(settingsWith(first, { judge: { ...first, next: [second] } }))
    expect(((await client.call(request({ role: 'judge' }))) as Answered).model.model).toBe('made-up-second')
    expect((await client.call(request())).kind).toBe('failed')
  })

  test('the reserve of before has no part in a list', async () => {
    planFor({ 'made-up-first': DOWN, 'made-up-second': DOWN })
    const { client } = made(settingsWith({ ...first, next: [second] }, { reserve: third }))
    expect((await client.call(request())).kind).toBe('failed')
    expect(asked()).not.toContain('third')
  })
})

describe('when the next one steps in', () => {
  const limited: VendorPlan = { kind: 'error', status: 429 }

  test.each([
    [['limit'], DOWN, 'made-up-third'],
    [['away'], DOWN, 'made-up-second'],
    [['away', 'slow'], limited, 'made-up-third'],
    [['limit'], limited, 'made-up-second'],
  ] as Array<[string[], VendorPlan, string]>)('a second one for %p', async (when, plan, expected) => {
    planFor({ 'made-up-first': plan })
    const answer = (await made(settingsWith({ ...first, next: [{ ...second, when }, third] })).client.call(request())) as Answered
    expect(answer.model.model).toBe(expected)
  })

  test('nobody, when no one is there for this reason: the call says when to come back', async () => {
    planFor({ 'made-up-first': limited })
    const answer = (await made(settingsWith({ ...first, next: [{ ...second, when: ['away'] }] })).client.call(request())) as Failed
    expect(answer).toMatchObject({ kind: 'failed', code: 'rate_limited', retryAfterMs: 5_000 })
    expect(asked()).toEqual(['first', 'first'])
  })

  test('a third one that is there for the reason of the second', async () => {
    planFor({ 'made-up-first': DOWN, 'made-up-second': limited })
    const answer = (await made(settingsWith({ ...first, next: [{ ...second, when: ['away'] }, { ...third, when: ['limit'] }] })).client.call(request())) as Answered
    expect(answer.model.model).toBe('made-up-third')
  })

  test('a slow first one is given up after its time, and what it cost counts', async () => {
    planFor({ 'made-up-first': { kind: 'silent', afterHeaders: true } })
    const { client } = made(settingsWith({ ...first, slowAfter: 1, next: [second] }))
    const began = performance.now()
    const answer = (await client.call(request())) as Answered
    expect(performance.now() - began).toBeLessThan(5_000)
    expect(answer.model.model).toBe('made-up-second')
    expect(saidOf(answer.passedOver)).toEqual(['first slow'])
    expect(answer.left).toMatchObject({ model: { model: 'made-up-first' }, failure: 'broken_answer', usage: { estimated: true } })
    // what the second one cost, and beside it the most that the first one can have cost
    expect(Number(answer.costUsd)).toBeCloseTo(0.00105 + Number(answer.left!.costUsd), 9)
    const { usd, usdOfTwo } = (await client.highestCost(request())) as { usd: string; usdOfTwo?: string }
    expect(Number(answer.costUsd)).toBeLessThanOrEqual(Number(usdOfTwo))
    expect(Number(usd)).toBeLessThan(Number(usdOfTwo))
  })

  test('without money for two, or without somebody who can answer, a slow one gets its time', async () => {
    planFor({ 'made-up-first': { kind: 'silent' } })
    const ended = new AbortController()
    const calls = [
      made(settingsWith({ ...first, slowAfter: 1, next: [second] })).client.call(request({ onePaid: true }), ended.signal),
      made(settingsWith({ ...first, slowAfter: 1, next: [{ ...second, when: ['away'] }] })).client.call(request(), ended.signal),
      made(settingsWith({ ...first, slowAfter: 1, next: [second] }), { isTested: () => false }).client.call(request(), ended.signal),
    ].map((call) => call.catch(() => 'waited to the end'))
    setTimeout(() => ended.abort(new Error('the test is over')), 1_600)
    expect(await Promise.all(calls)).toEqual(Array(3).fill('waited to the end'))
    expect(asked()).toEqual(['first', 'first', 'first'])
  })

  test('two that begin and break off: both are paid, and nobody asks a third one', async () => {
    planFor({ 'made-up-first': { kind: 'broken' }, 'made-up-second': { kind: 'broken' } })
    const { client } = made(settingsWith({ ...first, next: [second, third] }))
    const answer = (await client.call(request())) as Failed
    expect(answer).toMatchObject({ kind: 'failed', code: 'broken_answer', model: { model: 'made-up-second' } })
    expect(answer.left?.model.model).toBe('made-up-first')
    expect(asked()).toEqual(['first', 'second'])
    const { usdOfTwo } = (await client.highestCost(request())) as { usdOfTwo?: string }
    expect(Number(answer.costUsd)).toBeLessThanOrEqual(Number(usdOfTwo))
    // the next call begins with the one that is left
    expect(((await client.call(request())) as Answered).model.model).toBe('made-up-third')
  })

  test('with money for one alone, a first one that breaks off ends the call', async () => {
    planFor({ 'made-up-first': { kind: 'broken' } })
    const answer = await made(settingsWith({ ...first, next: [second] })).client.call(request({ onePaid: true }))
    expect(answer).toMatchObject({ kind: 'failed', code: 'broken_answer' })
    expect(asked()).toEqual(['first'])
  })
})

describe('a model that is away', () => {
  const settings = () => settingsWith({ ...first, next: [second] })

  test('is asked again after a growing pause, by one of many', async () => {
    const doing: Doing = { 'made-up-first': DOWN }
    planFor(doing, 2_000)
    const { client, clock } = made(settings())
    await client.call(request())
    const callsAfter = async (seconds: number) => {
      await later(clock, seconds)
      const before = asked().filter((one) => one === 'first').length
      const answers = (await Promise.all(Array.from({ length: 50 }, () => client.call(request())))) as Answered[]
      expect(answers.every(({ model }) => model.model === 'made-up-second')).toBe(true)
      return asked().filter((one) => one === 'first').length - before
    }
    // failed twice within a second: the next try comes 5 seconds later, then after 15, 60, 120 and 300, and it stays there
    expect(await callsAfter(4)).toBe(0)
    expect(await callsAfter(1)).toBe(1)
    expect(await callsAfter(14)).toBe(0)
    expect(await callsAfter(1)).toBe(1)
    expect(await callsAfter(59)).toBe(0)
    expect(await callsAfter(1)).toBe(1)
    expect(await callsAfter(119)).toBe(0)
    expect(await callsAfter(1)).toBe(1)
    expect(await callsAfter(299)).toBe(0)
    expect(await callsAfter(1)).toBe(1)
    expect(await callsAfter(299)).toBe(0)
    expect(await callsAfter(1)).toBe(1)
    // it is back: one tries it, and all others follow
    delete doing['made-up-first']
    await later(clock, 300)
    expect(((await client.call(request())) as Answered).model.model).toBe('made-up-first')
    const answers = (await Promise.all(Array.from({ length: 50 }, () => client.call(request())))) as Answered[]
    expect(answers.every(({ model }) => model.model === 'made-up-first')).toBe(true)
  })

  test('gets the pause that its vendor asks for, and at most an hour', async () => {
    planFor({ 'made-up-first': { kind: 'error', status: 429, headers: { 'retry-after': '90' } } })
    const { client, clock } = made(settings())
    await client.call(request())
    expect(clock.waits).toEqual([])
    await later(clock, 89)
    await client.call(request())
    expect(asked().filter((one) => one === 'first')).toHaveLength(1)
    vendors.reset()
    planFor({ 'made-up-first': { kind: 'error', status: 429, headers: { 'retry-after': '86400' } } })
    await later(clock, 1)
    await client.call(request())
    await later(clock, 3_599)
    await client.call(request())
    expect(asked().filter((one) => one === 'first')).toHaveLength(1)
    await later(clock, 1)
    await client.call(request())
    expect(asked().filter((one) => one === 'first')).toHaveLength(2)
  })

  test('all are away: the failure of the first one, when to come back, and no request in between', async () => {
    planFor({ 'made-up-first': DOWN, 'made-up-second': DOWN })
    const { client, clock } = made(settings())
    const answer = (await client.call(request())) as Failed
    expect(answer).toMatchObject({ kind: 'failed', code: 'server_error', costUsd: '0', model: { model: 'made-up-first' } })
    expect(answer.message).toContain('The other model of the list does not answer in its place.')
    expect(saidOf(answer.passedOver)).toEqual(['first away', 'second away'])
    const sent = vendors.seen.length
    const again = (await client.call(request())) as Failed
    expect(vendors.seen).toHaveLength(sent)
    expect(again.tries).toEqual([])
    expect(again.retryAfterMs).toBeGreaterThan(1_000)
    expect(again.message).toContain('has a problem')
    await later(clock, again.retryAfterMs! / 1000)
    await client.call(request())
    expect(vendors.seen.length).toBeGreaterThan(sent)
  })

  test('is told to the operators after five minutes, once an hour, with the one that answers', async () => {
    planFor({ 'made-up-first': DOWN })
    const { client, clock, notices } = made(settings())
    await client.call(request())
    expect(notices).toEqual([])
    await later(clock, 300)
    await client.call(request())
    await client.call(request())
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ code: 'away', about: { connection: 'chat', model: 'made-up-first' } })
    expect(notices[0]!.message).toContain('has not answered since 2027-01-31 09:30 UTC. The model "made-up-second" of the connection "chat" answers in its place.')
    for (let times = 0; times < 12; times++) {
      await later(clock, 300)
      await client.call(request())
    }
    expect(notices).toHaveLength(2)
    expect(notices[1]!.message).toContain('since 2027-01-31 09:30 UTC')
  })

  test('that nobody has asked for over an hour: whether it was away all the time, nobody says', async () => {
    planFor({ 'made-up-first': DOWN })
    const { client, clock } = made(settings())
    await client.call(request())
    await later(clock, 4_000)
    const answer = (await client.call(request())) as Answered
    expect(answer.passedOver![0]!.since).toBe('2027-01-31T10:36:41.000Z')
  })
})

describe('who may not step in', () => {
  test('a model without a good test, or without the tests of the release', async () => {
    planFor({ 'made-up-first': DOWN })
    const settings = settingsWith({ ...first, next: [second, third] })
    const { choice, connection } = { choice: { ...second, thinking: 'off' as const }, connection: settings.connections.chat! }
    const missing = digestOfTest(connection, choice)
    const one = made(settings, { isTested: (digest) => digest !== missing })
    const answer = (await one.client.call(request())) as Answered
    expect(answer.model.model).toBe('made-up-third')
    expect(saidOf(answer.passedOver)).toEqual(['first away', 'second not_tested'])
    expect(one.notices.map(({ code, about }) => ({ code, about }))).toEqual([{ code: 'not_tested', about: { connection: 'chat', model: 'made-up-second' } }])
    const other = made(settings, { areTestsGood: (model) => model === 'made-up-third' })
    expect(((await other.client.call(request())) as Answered).model.model).toBe('made-up-third')
    expect(asked()).not.toContain('second')
  })

  test('a model without the labels that the agent asks for, also when all others are away', async () => {
    planFor({ 'made-up-first': DOWN, 'made-up-second': DOWN, 'made-up-third': DOWN })
    const main = { ...first, connection: 'eu', next: [second, { ...third, connection: 'eu' }] }
    const { client, clock } = made(settingsWith(main))
    for (let times = 0; times < 5; times++) {
      const answer = await client.call(request({ labels: ['eu'] }))
      expect(answer.kind).toBe('failed')
      expect(saidOf(answer.passedOver)).toEqual(['first away', 'second not_for_agent', 'third away'])
      await later(clock, 400)
    }
    expect(asked()).not.toContain('second')
    // for an agent that asks for nothing, it steps in
    vendors.reset()
    planFor({ 'made-up-first': DOWN })
    expect(((await client.call(request())) as Answered).model.model).toBe('made-up-second')
  })

  test('the first one lacks a label: nothing is sent, and the operators read what to do', async () => {
    planFor({})
    const { client, notices } = made(settingsWith({ ...first, next: [{ ...second, connection: 'eu' }] }))
    const answer = (await client.call(request({ labels: ['eu', 'contract-2026'] }))) as Failed
    expect(answer).toMatchObject({ kind: 'failed', code: 'not_for_agent', costUsd: '0' })
    expect(answer.message).toContain('It lacks the labels "eu", "contract-2026", which the agent asks for.')
    expect(notices.map(({ code }) => code)).toEqual(['not_for_agent'])
    expect(vendors.seen).toEqual([])
    expect(await client.highestCost(request({ labels: ['eu'] }))).toEqual({ kind: 'cost', usd: '0' })
  })

  test('a model that the rules above the agent do not allow, by the name in the settings or by the model that it is', async () => {
    const WHY = 'The rules of "Europe" in Studio do not allow it.'
    const about: Array<{ area: string; release: string; names: readonly string[] }> = []
    const refuses = (allowed: string[]): ModelClientParts['refuses'] => async ({ areaId, releaseDigest }, names) => {
      about.push({ area: areaId, release: releaseDigest, names })
      return names.some((name) => allowed.includes(name)) ? null : WHY
    }
    const settings = settingsWith({ ...first, knownAs: 'house-first', next: [second, third] })
    // the first one itself: nothing is sent, and no other one steps in for it
    planFor({})
    const one = made(settings, { refuses: refuses(['made-up-second', 'made-up-third']) })
    const answer = (await one.client.call(request())) as Failed
    expect(answer).toMatchObject({ kind: 'failed', code: 'not_for_agent', costUsd: '0' })
    expect(answer.message).toBe(`The model "made-up-first" of the connection "chat" is not for this agent. ${WHY} Give this agent another model, or ask in Studio.`)
    expect(about[0]).toEqual({ area: 'finance', release: 'sha256:made-up', names: ['made-up-first', 'house-first'] })
    expect([vendors.seen, one.notices.map(({ code }) => code)]).toEqual([[], ['not_for_agent']])
    expect(await one.client.highestCost(request())).toEqual({ kind: 'cost', usd: '0' })
    // one that would step in
    vendors.reset()
    planFor({ 'made-up-first': DOWN })
    const other = (await made(settings, { refuses: refuses(['house-first', 'made-up-third']) }).client.call(request())) as Answered
    expect([other.model.model, saidOf(other.passedOver)]).toEqual(['made-up-third', ['first away', 'second not_for_agent']])
    expect(asked()).not.toContain('second')
    // and the reserve of before
    vendors.reset()
    planFor({ 'made-up-first': DOWN })
    expect((await made(settingsWith(first, { reserve: third }), { refuses: refuses(['made-up-first']) }).client.call(request())).kind).toBe('failed')
    expect(asked()).not.toContain('third')
  })

  test('the reserve of before without a label', async () => {
    planFor({ 'made-up-first': DOWN })
    const { client } = made(settingsWith({ ...first, connection: 'eu' }, { reserve: third }))
    expect((await client.call(request({ labels: ['eu'] }))).kind).toBe('failed')
    expect(asked()).toEqual(['first', 'first', 'first'])
    expect(((await client.call(request())) as Answered).model.model).toBe('made-up-third')
  })

  test('a model with a window that is too small for the text', async () => {
    planFor({ 'made-up-first': DOWN })
    const { client } = made(settingsWith({ ...first, next: [{ ...second, contextTokens: 1_000 }, third] }))
    const long = request({ messages: [{ role: 'user', text: 'A long letter. '.repeat(1_000) }] })
    const answer = (await client.call(long)) as Answered
    expect(answer.model.model).toBe('made-up-third')
    expect(saidOf(answer.passedOver)).toEqual(['first away', 'second too_long'])
    expect(((await client.call(request())) as Answered).model.model).toBe('made-up-second')
  })

  test('a model without a price in the place of one that has one', async () => {
    planFor({ 'made-up-first': DOWN })
    const { client } = made(settingsWith({ ...first, next: [{ connection: 'chat', model: 'made-up-second' }, third] }))
    const answer = (await client.call(request())) as Answered
    expect(saidOf(answer.passedOver)).toEqual(['first away', 'second price_unknown'])
  })
})

describe('a stop', () => {
  const stopOf = (model: string, allowsReserve: boolean) => (asks: string | undefined): Stop | null =>
    asks === model ? ({ stopId: 'stop-1', by: 'Olivia Owner', reason: 'It makes mistakes.', allowsReserve } as Stop) : null

  test('of the first one holds the call, unless the person said that others may go on', async () => {
    planFor({})
    const settings = settingsWith({ ...first, next: [second] })
    expect(await made(settings, { stop: stopOf('made-up-first', false) }).client.call(request())).toMatchObject({ kind: 'failed', code: 'stopped' })
    expect(vendors.seen).toEqual([])
    const answer = (await made(settings, { stop: stopOf('made-up-first', true) }).client.call(request())) as Answered
    expect(answer.model.model).toBe('made-up-second')
    expect(saidOf(answer.passedOver)).toEqual(['first stopped'])
  })

  test('of the second one: it is never asked, and the third one only when the person said so', async () => {
    planFor({ 'made-up-first': DOWN })
    const settings = settingsWith({ ...first, next: [second, third] })
    const held = (await made(settings, { stop: stopOf('made-up-second', false) }).client.call(request())) as Failed
    // the first one may be back before somebody allows the second one again
    expect(held).toMatchObject({ kind: 'failed', code: 'server_error', model: { model: 'made-up-first' } })
    expect(((await made(settings, { stop: stopOf('made-up-second', true) }).client.call(request())) as Answered).model.model).toBe('made-up-third')
    expect(asked()).not.toContain('second')
  })

  test('nobody can say whether there is one: nothing is sent', async () => {
    const { client } = makeClient(vendors, settingsWith({ ...first, next: [second] }), { stops: { covering: () => Promise.reject(new Error('the database is away')) }, states: statesInMemory(() => true), reserveTested: async () => true })
    expect(await client.call(request())).toMatchObject({ kind: 'failed', code: 'stopped' })
    expect(vendors.seen).toEqual([])
  })
})

test('a call that somebody cancels while it waits ends at once', async () => {
  planFor({ 'made-up-first': { kind: 'silent' } })
  const ended = new AbortController()
  const call = made(settingsWith({ ...first, next: [second] })).client.call(request(), ended.signal)
  setTimeout(() => ended.abort(new Error('nobody waits any more')), 100)
  await expect(call).rejects.toThrow('nobody waits any more')
  expect(asked()).toEqual(['first'])
})
