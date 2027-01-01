/** The test of a model (MDL-2): who is tested and when, what counts as good, and that several programs ask once. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, Stops } from '../../contracts/index.ts'
import { modelFacts } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { startVendors, type MadeUpVendors, type SeenRequest, type VendorPlan } from '../../testing/vendors.ts'
import { askOne, createModelClient, localSecrets, type ModelChoice, type ModelNotice, type ModelSettings, modelsInOrder, ModelTests, statesInStore } from '../index.ts'
import { madeUpEnv, PRICES, quickClock, request, settingsOf } from './setup.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
let t: TestStore
let owner: SQL
let vendors: MadeUpVendors
let settings: ModelSettings
let clock: ReturnType<typeof quickClock>
let notices: ModelNotice[]
/** What each model answers with. Without a line it calls the tool. */
let answers: Record<string, VendorPlan>
const good: VendorPlan = { kind: 'tool', name: 'note', input: '{"word": "Ready"}' }

beforeAll(async () => {
  ;[t, vendors] = await Promise.all([createTestStore(), startVendors()])
  owner = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await vendors?.close()
  await owner?.close()
  await t?.drop()
})
beforeEach(async () => {
  vendors.reset()
  vendors.plan(...Array.from({ length: 1_000 }, () => ({ body }: SeenRequest): VendorPlan => answers[String(body.model)] ?? good))
  answers = {}
  notices = []
  clock = quickClock(Date.parse('2027-02-01T08:00:00Z'))
  settings = settingsOf(vendors, {
    main: { connection: 'chat', model: 'first', prices: PRICES, temperature: 0.2, next: [{ connection: 'chat', model: 'second', prices: PRICES }, { connection: 'chat', model: 'third', prices: PRICES, when: ['limit'] }] },
    judge: { connection: 'chat', model: 'alone', prices: PRICES },
  })
  await owner`delete from model_tests`
  await owner`delete from model_states`
})

const outside = () => ({ secrets: localSecrets(madeUpEnv(vendors)), network: { fetch: (input: string | URL | Request, init?: RequestInit) => fetch(input, init), secrets: [] }, tell: async (notice: ModelNotice) => void notices.push(notice), clock, random: () => 0.5 })
const nobodyStops: Stops = { covering: async () => null }
/** A copy of the program. */
const program = (stops = nobodyStops): ModelTests =>
  new ModelTests({
    store: t.store, clock, states: statesInStore({ store: t.store }), ask: askOne({ ...outside(), stops, connectionsOf: () => settings.connections }),
    settingsOf: (area) => ({ connections: settings.connections, roles: settings.areas[area] ?? {} }),
  })
const asked = (): string[] => vendors.seen.map(({ body }) => String(body.model)).sort()
const later = (ms: number) => clock.waitUntil(new Date(clock.now().getTime() + ms))
const of = async (model: string, tests = program()) => [...(await tests.known('finance')).values()].find((one) => one.model === model)
const main = (): ModelChoice => settings.areas.finance!.main!

describe('the tests that the program does by itself', () => {
  test('are one small question for each model of a list, with the values of the role, and nothing for a role without a list', async () => {
    await program().round('finance')
    expect(asked()).toEqual(['first', 'second', 'third'])
    for (const { body } of vendors.seen) {
      expect(body).toMatchObject({ temperature: 0.2, tools: [{ function: { name: 'note' } }] })
      expect(JSON.stringify(body)).not.toMatch(/finance|refund/)
    }
    expect(await of('second')).toMatchObject({ connection: 'chat', runningUntil: null, nextAt: new Date('2027-02-02T08:00:00Z'), test: { problem: null, leftOut: [], byId: null, version: expect.any(String), costUsd: expect.stringMatching(/^0\.\d+$/), at: new Date('2027-02-01T08:00:00Z') } })
    expect(notices).toEqual([])
    // the area without models, and one whose settings somebody took away
    await program().round('sales')
    expect(asked()).toHaveLength(3)
  })

  test('come again after a day, at once for a new value or a new model, and never sooner', async () => {
    const tests = program()
    await tests.round('finance')
    await later(MINUTE)
    await tests.round('finance')
    await later(23 * HOUR)
    await tests.round('finance')
    expect(asked()).toHaveLength(3)
    await later(HOUR)
    await tests.round('finance')
    expect(asked()).toHaveLength(6)
    // a value of the role is a value of each model of it, and the order is not
    const [second, third] = main().next!
    settings.areas.finance!.main = { ...main(), next: [third!, second!] }
    await tests.round('finance')
    expect(asked()).toHaveLength(6)
    settings.areas.finance!.main = { ...main(), temperature: 0.3 }
    await tests.round('finance')
    expect(asked()).toHaveLength(9)
    settings.areas.finance!.main = { ...main(), next: [...main().next!, { connection: 'chat', model: 'fourth', when: ['away'] }] }
    await tests.round('finance')
    expect(asked()).toHaveLength(10)
    expect((await of('fourth'))!.test).toMatchObject({ problem: null })
  })

  test('are done once when four copies of the program look at the same moment', async () => {
    await Promise.all(Array.from({ length: 4 }, () => program().round('finance')))
    expect(asked()).toEqual(['first', 'second', 'third'])
  })

  test('leave out a model that runs find away, for an hour after its last call, and what is older than 90 days goes', async () => {
    const tests = program()
    await tests.round('finance')
    const states = statesInStore({ store: t.store })
    await later(24 * HOUR)
    await states.failed('finance', { connection: 'chat', model: 'second' }, { reason: 'away', message: '503', begun: clock.now(), at: clock.now(), retryAfterMs: null, isTry: false })
    await tests.round('finance')
    expect(asked()).toEqual(['first', 'first', 'second', 'third', 'third'])
    // nobody has asked it since: it may be back for long
    await later(HOUR)
    await tests.round('finance')
    expect(asked().filter((model) => model === 'second')).toHaveLength(2)
    expect((await t.store.inArea('finance', (tx) => modelFacts(tx))).states).toEqual([])
    settings.areas.finance!.main = { ...main(), next: [main().next![0]!] }
    await later(92 * 24 * HOUR)
    // the second one was not tested for as long, and the settings have it still
    await tests.clean('finance')
    expect([await of('third'), (await tests.known('finance')).size]).toEqual([undefined, 2])
  })
})

describe('what a test says', () => {
  const client = () => createModelClient({ ...outside(), settings: () => settings, reserveTested: async () => true, states: statesInStore({ store: t.store }), stops: nobodyStops })
  const answeredBy = async (): Promise<string> => {
    const answer: ModelAnswer = await client().call(request())
    return answer.kind === 'answer' ? answer.model.model : answer.code
  }

  test('a model steps in after a good one, and not before', async () => {
    answers = { first: { kind: 'error', status: 503 } }
    expect(await answeredBy()).toBe('server_error')
    expect(notices.map(({ code }) => code)).toContain('not_tested')
    await program().test('finance', modelsInOrder(main())[1]!, 'ada')
    expect(await answeredBy()).toBe('second')
    expect((await of('second'))!.test).toMatchObject({ byId: 'ada' })
  })

  const REFUSED: VendorPlan = { kind: 'error', status: 401, message: 'Incorrect API key provided' }
  test.each<[string, VendorPlan, string, number]>([
    ['writes a text and calls no tool', { kind: 'text', text: ['ready'] }, 'no_tool_call', HOUR],
    ['calls the tool with something else', { kind: 'tool', name: 'note', input: '{"word": "hello"}' }, 'no_tool_call', HOUR],
    ['calls a tool that is none', { kind: 'tool', name: 'notes', input: '{"word": "ready"}' }, 'no_tool_call', HOUR],
    ['has no room for its answer', { kind: 'text', text: ['Let me think'], ended: 'length' }, 'no_tool_call', HOUR],
    ['refuses the key', REFUSED, 'not_allowed', HOUR],
    ['is gone', { kind: 'error', status: 404, code: 'model_not_found', message: 'The model `second` does not exist' }, 'model_gone', HOUR],
    ['answers 200 with an error inside', { kind: 'error_in_stream', code: 'server_error', message: 'Overloaded' }, 'broken_answer', 15 * MINUTE],
    ['is away', { kind: 'error', status: 503 }, 'server_error', 15 * MINUTE],
    ['takes no more requests', { kind: 'error', status: 429 }, 'rate_limited', 15 * MINUTE],
  ])('one that %p is not good, and is asked again later', async (_, plan, code, after) => {
    answers = { second: plan }
    const tests = program()
    await tests.round('finance')
    const { test: row, nextAt } = (await of('second'))!
    expect(row!.problem).toEqual({ code, message: expect.stringMatching(/./) })
    expect(nextAt.getTime() - row!.at.getTime()).toBe(after)
    answers = { first: { kind: 'error', status: 503 } }
    expect(await answeredBy()).toBe('server_error')
    // it is repaired somewhere else, and nobody has to press a button
    answers = {}
    await later(after)
    await tests.round('finance')
    expect((await of('second'))!.test!.problem).toBeNull()
  })

  test('a model that was good stays good while it is away or stopped, and not when its key is refused', async () => {
    const tests = program()
    await tests.round('finance')
    await later(24 * HOUR)
    answers = { second: { kind: 'error', status: 503 } }
    await tests.round('finance')
    expect(await of('second')).toMatchObject({ test: { problem: null, at: new Date('2027-02-01T08:00:00Z') }, runningUntil: null, nextAt: expect.any(Date) })
    // whoever pressed the button reads what came
    expect(await tests.test('finance', modelsInOrder(main())[1]!, 'ada')).toMatchObject({ problem: { code: 'server_error' } })
    const seen = vendors.seen.length
    const stopping: Stops = { covering: async ({ model }) => (model === 'second' ? { stopId: 's', by: 'otto', reason: 'Slow.', form: 'pause', allowsReserve: true, at: '' } as never : null) }
    expect(await program(stopping).test('finance', modelsInOrder(main())[1]!, 'ada')).toMatchObject({ problem: { code: 'stopped' } })
    expect(vendors.seen).toHaveLength(seen)
    expect((await of('second'))!.test!.problem).toBeNull()
    answers = { second: REFUSED }
    await tests.test('finance', modelsInOrder(main())[1]!, 'ada')
    expect((await of('second'))!.test!.problem).toMatchObject({ code: 'not_allowed' })
    expect(notices.map(({ code }) => code)).toContain('not_allowed')
  })

  test('a value that the model does not take is left out and named, and the test is good', async () => {
    vendors.reset()
    vendors.plan(...Array.from({ length: 20 }, () => ({ body }: SeenRequest): VendorPlan => ('temperature' in body ? { kind: 'error', status: 400, code: 'unsupported_value', message: "Unsupported value: 'temperature' does not support 0.2 with this model." } : good)))
    await program().test('finance', main(), null)
    expect((await of('first'))!.test).toMatchObject({ problem: null, leftOut: ['temperature'] })
  })

  test('the message holds no key of the connection', async () => {
    const key = Object.values(madeUpEnv(vendors)).find((value) => value !== undefined && value.length > 8)!
    answers = { second: { kind: 'error', status: 401, message: `Incorrect API key provided: ${key}` } }
    await program().round('finance')
    expect(JSON.stringify([...(await program().known('finance')).values()])).not.toContain(key)
  })
})

describe('two at the same moment', () => {
  test('one tests, and the other one hears that it runs; when the program ends in the middle, another one goes on at once', async () => {
    const [second] = modelsInOrder(main()).slice(1)
    answers = { second: { kind: 'silent' } }
    const stopped = new AbortController()
    const running = program().test('finance', second!, 'ada', stopped.signal)
    while (vendors.seen.length === 0) await Bun.sleep(5)
    expect(await program().test('finance', second!, 'bo')).toBe('running')
    expect(await of('second')).toMatchObject({ test: null, runningUntil: expect.any(Date) })
    await program().round('finance')
    expect(asked()).toEqual(['first', 'second', 'third'])
    stopped.abort()
    await expect(running).rejects.toThrow()
    expect(await of('second')).toMatchObject({ test: null, runningUntil: null })
    answers = {}
    await program().round('finance')
    expect((await of('second'))!.test).toMatchObject({ problem: null })
  })

  test('one that was killed holds it for ten minutes', async () => {
    const [second] = modelsInOrder(main()).slice(1)
    const dead = new ModelTests({ store: t.store, clock, states: { answered: async () => {} }, ask: () => () => new Promise(() => {}), settingsOf: () => ({ connections: settings.connections, roles: settings.areas.finance! }) })
    void dead.test('finance', second!, null)
    while (!(await of('second'))) await Bun.sleep(5)
    await later(9 * MINUTE)
    expect(await program().test('finance', second!, 'ada')).toBe('running')
    await later(MINUTE)
    expect(await program().test('finance', second!, 'ada')).toMatchObject({ problem: null })
  })
})
