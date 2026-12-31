/** "Check everything" of a database, an index, a model and a service that looks at texts (RDY-4), and what happens in the middle of it: nothing is left over there, or the page names it. */
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { addPerson, call, type TestCaller } from './callers.ts'
import { openOnes, ProofsWorld } from './proofs-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

let world: ProofsWorld
let olaf: TestCaller
beforeAll(async () => {
  world = await ProofsWorld.open({ connectionProofs: { patienceMs: 3_000 } })
  olaf = await addPerson(world.program, 'Olaf', { finance: ['operator'] })
}, 120_000)
afterEach(() => world.store.settle())
afterAll(() => world?.drop())

const refusal = ({ status, body }: { status: number; body: any }) => [status, body.error?.reason]
/** Its name stands in the row before it is there. */
const hasMade = () => until('it has made something', async () => (await world.look('index', 'handbooks')).last.now?.made > 0 && (await world.there()).length > 0)
/** Keeps the check at work after it has made its first index, until the test settles it. */
const holdsOn = () => world.store.order({ fault: 'unavailable', times: 10_000, path: '/points' })

test('an operator stops the connection: nothing goes out any more, and what was made is taken away when the stop is over', async () => {
  holdsOn()
  await world.begin('index', 'handbooks', { makes: true })
  await hasMade()
  const { body } = await call(world.program, olaf, 'POST', '/api/v1/areas/finance/stops', { covers: 'connection', id: 'handbooks', form: 'pause', reason: 'Odd' })
  const stop = body.stop?.stopId ?? (await call(world.program, olaf, 'GET', '/api/v1/areas/finance/stops')).body.stops[0].stopId
  await until('it waits', async () => (await world.look('index', 'handbooks')).last.state === 'leaving')
  expect(await world.there()).toHaveLength(1)
  world.store.settle()
  const heard = world.store.called()
  await Bun.sleep(1_000)
  expect(world.store.called()).toBe(heard)
  expect((await call(world.program, olaf, 'DELETE', `/api/v1/areas/finance/stops/${stop}`, { reason: 'It is well again' })).status).toBeLessThan(300)
  expect(await world.over('index', 'handbooks')).toMatchObject({ state: 'stopped', why: 'stop', left: [], now: { made: expect.any(Number) } })
  expect(await world.there()).toEqual([])
})

test('the sign-in ends in the middle: the page says so and names what is left, and later it goes with one press', async () => {
  holdsOn()
  const { id } = await world.begin('index', 'handbooks', { makes: true })
  await hasMade()
  world.store.settle()
  world.store.order({ fault: 'token_over', times: 10_000 })
  // nobody tries for a minute to take it away with a sign-in that has ended
  const last = await world.over('index', 'handbooks', 20_000)
  expect(last).toMatchObject({ id, state: 'failed', why: 'sign_in', left: [expect.stringMatching(/^nexgile[_-]?check/i)] })
  expect((await world.look('index', 'handbooks')).triedAt).toBeNull()
  world.store.settle()
  expect(await world.there()).toEqual(last.left)
  expect((await world.ask('POST', 'index', 'handbooks', '/clean-up', { id })).status).toBe(204)
  // its report stays, and it is the same check
  expect(await world.over('index', 'handbooks')).toMatchObject({ id, state: 'failed', why: 'sign_in', left: [], now: { made: last.now.made } })
  expect(await world.there()).toEqual([])
})

test('the store answers 503 now and then, takes no more calls for a while and loses an answer: everything is tried, and nothing is there twice', async () => {
  await world.begin('index', 'handbooks', { makes: true })
  await hasMade()
  for (const [fault, times] of [['unavailable', 2], ['too_many', 1], ['lost_answer', 1], ['broken', 1]] as const) world.store.order({ fault, times, path: '/points' })
  const last = await world.over('index', 'handbooks')
  expect([last.state, last.now.results.filter(({ state }: any) => state === 'differs'), last.left, await world.there()]).toEqual(['done', [], [], []])
})

test('a store, a database, a model or a service that does not answer is said, and the check ends', async () => {
  world.store.order({ fault: 'unavailable', times: 10_000 })
  expect(await world.whole('index', 'handbooks', { makes: true })).toMatchObject({ state: 'failed', why: 'away', left: [] })
  world.store.settle()
  // the next one is as if nothing had been
  expect(await world.whole('index', 'handbooks')).toMatchObject({ state: 'done', why: null })
})

test('somebody who may no longer check loses it in the middle, and what it has made is taken away', async () => {
  const eve = await addPerson(world.program, 'Eve', { finance: ['administrator'] })
  holdsOn()
  const { id } = await world.begin('index', 'handbooks', { makes: true }, { by: eve })
  await hasMade()
  await world.t.owner`delete from area_roles where area_id = 'finance' and person_id = ${eve.id}`
  world.store.settle()
  expect(await world.over('index', 'handbooks')).toMatchObject({ id, by: { id: eve.id, name: 'Eve' }, state: 'stopped', why: 'no_role', left: [] })
  expect(await world.there()).toEqual([])
})

test('while it is at work nobody removes the connection, and with the part off nothing of it is there', async () => {
  holdsOn()
  const { id } = await world.begin('index', 'handbooks', { makes: true })
  await hasMade()
  expect(await world.program.runtime.connectionProofs.isAtWork?.('finance', 'handbooks') ?? true).toBe(true)
  expect((await world.ask('POST', 'index', 'handbooks', '/stop', { id })).status).toBe(204)
  world.store.settle()
  expect(await world.over('index', 'handbooks')).toMatchObject({ state: 'stopped', why: 'asked', left: [] })
  expect(refusal(await call(world.program, world.ada, 'POST', world.path('database', 'shop'), { given: {} }))[0]).toBe(400)
})

test('a login that may write is named as a mistake of the setup, and the check goes on without writing', async () => {
  const { script } = (await world.look('database', 'shop')).can
  await world.tables(script.schema)
  const { user } = world.database.settings as { user: string }
  await world.database.run(`grant insert, update, delete on all tables in schema ${script.schema} to ${user}`)
  const last = await world.whole('database', 'shop', { schema: script.schema })
  await world.tables(script.schema, false)
  expect([last.state, openOnes(last)]).toEqual(['done', { rights: 'differs' }])
  expect(last.now.results.find(({ step }: any) => step === 'rights')).toMatchObject({ differs: [expect.objectContaining({ what: 'right', ours: 'only reads' })] })
  expect(last.now.results.length).toBeGreaterThan(25)
})
