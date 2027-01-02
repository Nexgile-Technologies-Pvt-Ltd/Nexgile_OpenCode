/** Two copies of the program on one database (MDL-2): what one of them learns of a model, the other one knows, also after a new start. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ModelAnswer } from '../../contracts/index.ts'
import { answeredAgain, deleteOldModelTests, listModelTests, modelFacts, type ModelTestRow, putModelTest } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { startVendors, type MadeUpVendors, type SeenRequest, type VendorPlan } from '../../testing/vendors.ts'
import { createModelClient, digestOfTest, localSecrets, type ModelSettings, statesInStore } from '../index.ts'
import { madeUpEnv, PRICES, quickClock, request, settingsOf } from './setup.ts'

let t: TestStore
let vendors: MadeUpVendors
let settings: ModelSettings
let clock: ReturnType<typeof quickClock>
beforeAll(async () => {
  ;[t, vendors] = await Promise.all([createTestStore(), startVendors()])
  settings = settingsOf(vendors, {
    main: { connection: 'chat', model: 'first', prices: PRICES, temperature: 0.2, next: [{ connection: 'chat', model: 'second', prices: PRICES }, { connection: 'chat', model: 'third', prices: PRICES }] },
  })
  for (const model of ['second', 'third']) await tested(model)
})
afterAll(async () => {
  await vendors?.close()
  await t?.drop()
})
beforeEach(async () => {
  vendors.reset()
  clock = quickClock(Date.now())
  await t.store.inArea('finance', async (tx) => {
    for (const { connection, model } of (await modelFacts(tx)).states) await answeredAgain(tx, { connection, model })
  })
})

const row = (model: string, more: Partial<ModelTestRow> = {}): ModelTestRow => ({
  what: digestOfTest(settings.connections.chat!, { model, thinking: 'off', temperature: 0.2 }), connection: 'chat', model, lines: {}, problem: null, ms: 900, version: 'made-up-1', leftOut: [], costUsd: '0.0001', byId: null, at: new Date('2027-01-31T09:00:00Z'), nextAt: new Date('2027-02-01T09:00:00Z'), ...more,
})
const tested = (model: string, more: Partial<ModelTestRow> = {}) => t.store.inArea('finance', (tx) => putModelTest(tx, row(model, more)))

/** A copy of the program: it remembers nothing of another one. */
const program = () =>
  createModelClient({
    settings: () => settings, secrets: localSecrets(madeUpEnv(vendors)), network: { fetch: (input, init) => fetch(input, init), secrets: [] },
    reserveTested: async () => true, states: statesInStore({ store: t.store }), stops: { covering: async () => null }, tell: async () => {}, clock, random: () => 0.5,
  })
const down = new Set<string>()
const plan = (...models: string[]) => {
  down.clear()
  for (const model of models) down.add(model)
  vendors.plan(...Array.from({ length: 1_000 }, () => ({ body }: SeenRequest): VendorPlan => (down.has(String(body.model)) ? { kind: 'error', status: 503 } : { kind: 'text', text: [`${String(body.model)} says hello.`] })))
}
const asked = (model: string) => vendors.seen.filter(({ body }) => body.model === model).length
const later = (seconds: number) => clock.waitUntil(new Date(clock.now().getTime() + seconds * 1000))
type Answered = Extract<ModelAnswer, { kind: 'answer' }>

test('100 of 100 calls end well while the first two of three are off, and one call for each pause goes to them', async () => {
  plan('first', 'second')
  const [one, other] = [program(), program()]
  const first = (await one.call(request())) as Answered
  expect(first.model.model).toBe('third')
  const [toFirst, toSecond] = [asked('first'), asked('second')]
  const answers = (await Promise.all(Array.from({ length: 100 }, (_, at) => (at % 2 ? one : other).call(request())))) as Answered[]
  expect(answers.filter(({ kind, model }) => kind === 'answer' && model.model === 'third')).toHaveLength(100)
  expect([asked('first'), asked('second')]).toEqual([toFirst, toSecond])
  for (const pause of [5, 15, 60, 120, 300, 300]) {
    await later(pause)
    const before = [asked('first'), asked('second')]
    const all = (await Promise.all(Array.from({ length: 50 }, (_, at) => (at % 2 ? one : other).call(request())))) as Answered[]
    expect(all.every(({ model }) => model.model === 'third')).toBe(true)
    expect([asked('first') - before[0]!, asked('second') - before[1]!]).toEqual([1, 1])
  }
})

test('a program that begins again remembers the pause, and one that ends in the middle of a try leaves the model to another one', async () => {
  plan('first')
  await program().call(request())
  const before = asked('first')
  expect(((await program().call(request())) as Answered).model.model).toBe('second')
  expect(asked('first')).toBe(before)
  // it takes the try after the pause, and is gone before it says what came
  await later(5)
  const gone = statesInStore({ store: t.store })
  expect(await gone.claim('finance', { connection: 'chat', model: 'first' }, clock.now(), new Date(clock.now().getTime() + 35_000))).toBe(true)
  down.clear()
  expect(((await program().call(request())) as Answered).model.model).toBe('second')
  await later(35)
  expect(((await program().call(request())) as Answered).model.model).toBe('first')
  expect((await t.store.inArea('finance', (tx) => modelFacts(tx))).states).toEqual([])
})

test('while the first one is known to be away, the way to the next one takes less than 50 ms', async () => {
  plan('first')
  const client = program()
  await client.call(request())
  const took = async (work: () => Promise<unknown>) => {
    const times: number[] = []
    for (let count = 0; count < 40; count++) {
      const began = performance.now()
      await work()
      times.push(performance.now() - began)
    }
    return times.toSorted((a, b) => a - b)[Math.floor(times.length * 0.95)]!
  }
  const withFirstAway = await took(() => client.call(request()))
  down.clear()
  await later(5)
  await client.call(request())
  const usual = await took(() => client.call(request()))
  console.log(`p95: ${withFirstAway.toFixed(1)} ms with the first one away, ${usual.toFixed(1)} ms with it`)
  expect(withFirstAway - usual).toBeLessThan(50)
})

test('another area knows nothing of it', async () => {
  plan('first')
  await program().call(request())
  expect((await t.store.inArea('sales', (tx) => modelFacts(tx))).states).toEqual([])
  expect((await t.store.inArea('sales', (tx) => listModelTests(tx)))).toEqual([])
})

test('the newest test of a model counts, whichever is written last', async () => {
  const at = (minutes: number) => new Date(Date.parse('2027-01-31T09:00:00Z') + minutes * 60_000)
  const problem = { code: 'not_allowed', message: 'The key is refused.' }
  await tested('second', { at: at(10), nextAt: at(70), problem })
  await tested('second', { at: at(5) })
  const list = async () => (await t.store.inArea('finance', (tx) => listModelTests(tx))).map(({ test }) => test!)
  expect((await list()).find(({ model }) => model === 'second')).toEqual(row('second', { at: at(10), nextAt: at(70), problem }))
  plan('first')
  expect(((await program().call(request())) as Answered).model.model).toBe('third')
  await tested('second', { at: at(11), nextAt: at(2000), leftOut: ['temperature', 'top_p'], byId: 'person-1', costUsd: null, version: null })
  expect((await list())[0]).toEqual(row('second', { at: at(11), nextAt: at(2000), leftOut: ['temperature', 'top_p'], byId: 'person-1', costUsd: null, version: null }))
  await t.store.inArea('finance', (tx) => deleteOldModelTests(tx, at(1999), []))
  expect((await list()).map(({ model }) => model)).toEqual(['second'])
})

test('while the database is away, each program remembers for itself, and calls go on', async () => {
  const errors: unknown[] = []
  let isAway = false
  const store: Pick<TestStore['store'], 'inArea'> = { inArea: (area, work, name) => (isAway ? Promise.reject(new Error('the database is away')) : t.store.inArea(area, work, name)) }
  await tested('second', { at: new Date('2027-02-01T09:00:00Z') })
  const client = createModelClient({
    settings: () => settings, secrets: localSecrets(madeUpEnv(vendors)), network: { fetch: (input, init) => fetch(input, init), secrets: [] },
    reserveTested: async () => true, states: statesInStore({ store, say: (error) => void errors.push(error) }), stops: { covering: async () => null }, tell: async () => {}, clock,
  })
  plan()
  await client.call(request())
  isAway = true
  plan('first')
  expect(((await client.call(request())) as Answered).model.model).toBe('second')
  const before = asked('first')
  expect(((await client.call(request())) as Answered).model.model).toBe('second')
  expect(asked('first')).toBe(before)
  expect(errors.length).toBeGreaterThan(0)
})
