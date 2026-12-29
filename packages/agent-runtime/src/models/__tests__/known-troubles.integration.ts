/** What a call says about its model, for whoever looks at the area later (#1971): also of a role with a single model, and of a key that is refused. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { answeredAgain, listModelTroubles, putModelTest } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { startVendors, type MadeUpVendors, type VendorPlan } from '../../testing/vendors.ts'
import { createModelClient, digestOfTest, localSecrets, statesInMemory, statesInStore } from '../index.ts'
import { madeUpEnv, PRICES, quickClock, request, settingsOf } from './setup.ts'

let t: TestStore
let vendors: MadeUpVendors
let clock: ReturnType<typeof quickClock>
beforeAll(async () => {
  ;[t, vendors] = await Promise.all([createTestStore(), startVendors()])
})
afterAll(async () => {
  await vendors?.close()
  await t?.drop()
})
beforeEach(async () => {
  vendors.reset()
  clock = quickClock(Date.now())
  await t.store.inArea('finance', async (tx) => {
    for (const row of await listModelTroubles(tx, new Date(0))) await answeredAgain(tx, row)
  })
})

/** A copy of the program: it remembers nothing of another one. */
const program = (main: object = {}) =>
  createModelClient({
    settings: () => settingsOf(vendors, { main: { connection: 'chat', model: 'first', prices: PRICES, temperature: 0.2, ...main } }), secrets: localSecrets(madeUpEnv(vendors)),
    network: { fetch: (input, init) => fetch(input, init), secrets: [] }, reserveTested: async () => true, states: statesInStore({ store: t.store }), stops: { covering: async () => null }, tell: async () => {}, clock, random: () => 0.5,
  })
const says = (one: VendorPlan, count = 1) => vendors.plan(...Array.from({ length: count }, () => one))
const GOOD: VendorPlan = { kind: 'text', text: ['Hello.'] }
const later = (minutes: number) => clock.waitUntil(new Date(clock.now().getTime() + minutes * 60_000))
const known = () => t.store.inArea('finance', (tx) => listModelTroubles(tx, new Date(0)))
const brief = async () => (await known()).map(({ model, reason, failures }) => [model, reason, failures])

test('a single model that is away stands there with its beginning, until another copy of the program has an answer of it', async () => {
  const [one, other] = [program(), program()]
  says(GOOD)
  await other.call(request())
  const began = clock.now()
  says({ kind: 'error', status: 503 }, 3)
  await one.call(request())
  await later(10)
  says({ kind: 'error', status: 429 }, 3)
  await one.call(request())
  const [row, ...others] = await known()
  expect([others, row!.reason, row!.failures]).toEqual([[], 'limit', 2])
  expect(row!.since.getTime() - began.getTime()).toBeLessThan(1000)
  expect(row!.triedAt.getTime() - began.getTime()).toBeGreaterThanOrEqual(600_000)
  expect(row!.message).not.toContain('Hello')
  // nobody of another area sees it
  expect(await t.store.inArea('sales', (tx) => listModelTroubles(tx, new Date(0)))).toEqual([])
  says(GOOD)
  await later(1)
  await other.call(request())
  expect(await known()).toEqual([])
})

test('a key that is refused, and a model that its vendor does not have any more, stand there too and let nobody step in', async () => {
  for (const [status, more, reason] of [[401, {}, 'refused'], [404, { code: 'not_found_error', message: 'model: first' }, 'gone']] as const) {
    says({ kind: 'error', status, ...more })
    await program().call(request())
    await later(6)
    says({ kind: 'error', status, ...more })
    await program().call(request())
    expect(await brief()).toEqual([['first', reason, 2]])
    expect((await statesInStore({ store: t.store }).of('finance')).away.size).toBe(0)
    says(GOOD)
    await program().call(request())
    expect(await known()).toEqual([])
  }
})

test('in a list too: the first one refuses our key, and its next answer ends that', async () => {
  const next = { connection: 'chat', model: 'second', prices: PRICES }
  const settings = settingsOf(vendors, { main: { connection: 'chat', model: 'first', temperature: 0.2 } })
  await t.store.inArea('finance', (tx) => putModelTest(tx, {
    what: digestOfTest(settings.connections.chat!, { model: 'second', thinking: 'off', temperature: 0.2 }), connection: 'chat', model: 'second', lines: {}, problem: null, ms: 900, version: null, leftOut: [], costUsd: null, byId: null, at: new Date(), nextAt: new Date(Date.now() + 86_400_000),
  }))
  const list = program({ next: [next] })
  says({ kind: 'error', status: 401 })
  expect(await list.call(request())).toMatchObject({ kind: 'failed', code: 'not_allowed' })
  expect(await brief()).toEqual([['first', 'refused', 1]])
  // it is asked again at once: only for one that is away the others wait
  says(GOOD)
  expect(await list.call(request())).toMatchObject({ kind: 'answer', model: { model: 'first' } })
  expect(await known()).toEqual([])
  // it was away, was asked once more after its pause, and refuses the key now: since when it does no work stays
  says({ kind: 'error', status: 503 }, 2)
  says(GOOD)
  expect(await list.call(request())).toMatchObject({ kind: 'answer', model: { model: 'second' } })
  const { since } = (await known())[0]!
  await later(6)
  says({ kind: 'error', status: 401 })
  await list.call(request())
  expect(await known()).toMatchObject([{ reason: 'refused', since }])
})

test('an answer says nothing against a call that failed after it began, and nothing against one that is too slow', async () => {
  const place = { connection: 'chat', model: 'first' }
  const at = clock.now()
  const plus = (seconds: number) => new Date(at.getTime() + seconds * 1000)
  for (const states of [statesInStore({ store: t.store }), statesInMemory()]) {
    const isThere = async () => (await states.of('finance')).away.size === 1
    const failed = (reason: 'away' | 'slow') => states.failed('finance', place, { reason, message: '503', begun: plus(10), at: plus(11), retryAfterMs: null, isTry: true })
    await failed('away')
    await states.answered('finance', place, plus(5))
    expect(await isThere()).toBe(true)
    await states.answered('finance', place, plus(12))
    expect(await isThere()).toBe(false)
    await failed('slow')
    await states.answered('finance', place, plus(12))
    expect(await isThere()).toBe(true)
    // whoever was sent to find it out knows it
    await states.answered('finance', place)
    expect(await isThere()).toBe(false)
  }
})

test('while a model answers, that is written down once in a minute and not after each call', async () => {
  const cleared: Date[] = []
  const states = { ...statesInMemory(), answered: async () => void cleared.push(clock.now()) }
  const client = createModelClient({
    settings: () => settingsOf(vendors, { main: { connection: 'chat', model: 'first', prices: PRICES } }), secrets: localSecrets(madeUpEnv(vendors)), network: { fetch: (input, init) => fetch(input, init), secrets: [] },
    reserveTested: async () => true, states, stops: { covering: async () => null }, tell: async () => {}, clock, random: () => 0.5,
  })
  says(GOOD, 100)
  for (let count = 0; count < 20; count++) await client.call(request())
  expect(cleared).toHaveLength(1)
  await later(1)
  await client.call(request())
  expect(cleared).toHaveLength(2)
  // whoever has seen it fail says at once that it is over
  for (const status of [401, 503]) {
    vendors.reset()
    says({ kind: 'error', status }, status === 503 ? 3 : 1)
    await client.call(request())
    says(GOOD, 2)
    await client.call(request())
    await client.call(request())
  }
  expect(cleared).toHaveLength(4)
})
