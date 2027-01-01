/** A call that is broken off by whoever made it (SEE-7): what it says of itself, for each kind of vendor, and that it says nothing about the model. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, ModelRequest, ModelWatch } from '../../contracts/index.ts'
import { type MadeUpVendors, startVendors } from '../../testing/vendors.ts'
import { statesInMemory } from '../index.ts'
import { KINDS, type Kind, makeClient, modelAt, PRICES, quickClock, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => {
  vendors = await startVendors()
})
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

const make = (kind: Kind, more: Parameters<typeof makeClient>[2] = {}) => makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: modelAt(kind), prices: PRICES } }), { measures: () => true, ...more })
const tells = (more: Partial<ModelRequest> = {}) => request({ tellsWhenCut: true, ...more })
type Failed = Extract<ModelAnswer, { kind: 'failed' }>
const cut = (answer: ModelAnswer): Failed => {
  expect(answer).toMatchObject({ kind: 'failed', code: 'canceled' })
  return answer as Failed
}
const until = async (is: () => boolean) => {
  for (const last = performance.now() + 5_000; !is(); await Bun.sleep(2)) if (performance.now() > last) throw new Error('Waited in vain')
}
/** A reader that ends the call from outside at its first word. */
function atFirstWord(end: AbortController): ModelWatch & { words: string } {
  const watch = { words: '', enough: new AbortController().signal, text: (piece: string) => { watch.words += piece; end.abort(new Error('The run is canceled.')) } }
  return watch as unknown as ModelWatch & { words: string }
}

describe.each([...KINDS])('%s', (kind: Kind) => {
  test('in the middle of its words: the model, the time of the first word, and the tokens until then', async () => {
    const end = new AbortController()
    vendors.plan({ kind: 'text', text: ['Good ', 'morning, ', 'dear Zoë, ', 'and welcome.'], pauseMs: 150 })
    const { client, notices } = make(kind)
    const watch = atFirstWord(end)
    const answer = cut(await client.call(tells(), end.signal, watch))
    expect(answer.model).toMatchObject({ connection: kind, model: modelAt(kind) })
    // the words that came are counted by their length, and nothing that did not come
    expect(answer.usage).toMatchObject({ estimated: true })
    expect(answer.usage!.input + answer.usage!.cacheRead).toBeGreaterThan(0)
    expect(answer.usage!.output).toBeWithin(1, 60)
    expect(Number(answer.costUsd)).toBeGreaterThan(0)
    expect(answer.measured).toMatchObject({ stopped: null, tries: [{ connection: kind, model: modelAt(kind), failure: 'canceled' }] })
    expect(answer.measured!.firstWordMs).toBeNumber()
    expect(answer.measured!.ms).toBeGreaterThanOrEqual(answer.measured!.firstWordMs!)
    expect(answer.tries).toEqual([{ connection: kind, model: modelAt(kind), failure: 'canceled' }])
    expect(notices).toEqual([])
    expect(vendors.seen.filter(({ path }) => !path.startsWith('/token') && !path.endsWith('/token'))).toHaveLength(1)
  })

  test('before its first word: the question counts, and no answer', async () => {
    const end = new AbortController()
    vendors.plan({ kind: 'silent' })
    const call = make(kind).client.call(tells(), end.signal)
    await until(() => vendors.seen.some(({ path }) => !path.startsWith('/token') && !path.endsWith('/token')))
    end.abort()
    const answer = cut(await call)
    expect(answer.usage).toMatchObject({ estimated: true, output: 0 })
    expect(answer.usage!.input).toBeGreaterThan(0)
    expect(answer.measured).toMatchObject({ firstWordMs: null, stopped: null })
  })
})

describe('nothing was sent', () => {
  const nothing = { model: { connection: 'chat', model: 'made-up-1', version: null }, usage: null, costUsd: '0', tries: [] }

  test('it was over before it began', async () => {
    const answer = cut(await make('chat').client.call(tells(), AbortSignal.abort()))
    expect(answer).toMatchObject(nothing)
    expect(vendors.seen).toEqual([])
  })

  test('and while a stop is looked for', async () => {
    const end = new AbortController()
    const { client } = make('chat', { stops: { covering: async () => (end.abort(), null) } })
    expect(cut(await client.call(tells(), end.signal))).toMatchObject(nothing)
    expect(vendors.seen).toEqual([])
  })
})

test('who does not ask for it gets the reason as before', async () => {
  const end = new AbortController()
  vendors.plan({ kind: 'text', text: ['Good ', 'morning.'], pauseMs: 100 })
  await expect(make('chat').client.call(request(), end.signal, atFirstWord(end))).rejects.toThrow('The run is canceled.')
  await expect(make('chat').client.call(request(), AbortSignal.abort(new Error('Too late.')))).rejects.toThrow('Too late.')
})

test('in the pause after a try that failed: that try is told, and no other one is made', async () => {
  const end = new AbortController()
  const clock = quickClock()
  const wait = clock.waitUntil
  clock.waitUntil = async (time, signal) => (end.abort(), signal?.throwIfAborted(), wait(time, signal))
  vendors.plan({ kind: 'error', status: 503 })
  const answer = cut(await make('chat', { clock }).client.call(tells(), end.signal))
  expect(answer).toMatchObject({ usage: null, costUsd: '0', tries: [{ failure: 'server_error' }] })
  expect(vendors.seen).toHaveLength(1)
})

describe('of models that step in for each other', () => {
  const second = { connection: 'anthropic', model: 'made-up-second', prices: PRICES }
  const inTurn = (more: Record<string, unknown> = {}) => {
    const roles = { uses: { connection: 'anthropic', model: 'made-up-second' }, main: { connection: 'chat', model: 'made-up-first', prices: PRICES, next: [second], ...more } }
    return makeClient(vendors, settingsOf(vendors, roles), { states: statesInMemory(() => true), reserveTested: async () => true, measures: () => true })
  }

  test('it is no failure of the first one: the next question goes there, and nobody hears of trouble', async () => {
    const { client, notices } = inTurn()
    for (let time = 0; time < 5; time++) {
      const end = new AbortController()
      vendors.plan({ kind: 'text', text: ['Good ', 'morning.'], pauseMs: 100 })
      cut(await client.call(tells(), end.signal, atFirstWord(end)))
    }
    expect(await client.call(tells())).toMatchObject({ kind: 'answer', model: { connection: 'chat' } })
    expect(notices).toEqual([])
    expect(vendors.seen.map(({ body }) => body.model)).toEqual(Array.from({ length: 6 }, () => 'made-up-first'))
  })

  test('while the second one answers: what the first one has used is told too, and why it was left', async () => {
    const { client } = inTurn({ slowAfter: 1 })
    const end = new AbortController()
    vendors.plan({ kind: 'silent', afterHeaders: true }, { kind: 'text', text: ['Good ', 'morning.'], pauseMs: 300 })
    let answer: ModelAnswer | null = null
    const watch = { enough: new AbortController().signal, text: () => {} } as unknown as ModelWatch
    const call = client.call(tells(), end.signal, watch).then((one) => (answer = one))
    await until(() => vendors.seen.some(({ body }) => body.model === 'made-up-second'))
    await Bun.sleep(40)
    end.abort()
    await call
    const { left, passedOver, costUsd, model } = cut(answer!)
    expect(model).toMatchObject({ model: 'made-up-second' })
    expect(left).toMatchObject({ model: { model: 'made-up-first' }, failure: 'broken_answer' })
    // both are in the sum
    expect(Number(costUsd)).toBeCloseTo(Number(left!.costUsd) + Number(left!.restUsd), 12)
    expect(Number(left!.restUsd)).toBeGreaterThan(0)
    expect(passedOver).toMatchObject([{ model: 'made-up-first', reason: 'slow' }])
  })
})
