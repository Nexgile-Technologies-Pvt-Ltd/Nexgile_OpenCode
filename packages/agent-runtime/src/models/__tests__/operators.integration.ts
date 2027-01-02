/** The notices of the model client in the Runtime's database (RTM-5): one entry for each trouble, for the operators. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { deleteOldTroubles, listTroubles, noteTrouble } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { startVendors, type MadeUpVendors } from '../../testing/vendors.ts'
import { overForOperators, tellOperators } from '../operators.ts'
import { makeClient, MARKER, quickClock, request, settingsOf } from './setup.ts'

let t: TestStore
let vendors: MadeUpVendors
beforeAll(async () => {
  ;[t, vendors] = await Promise.all([createTestStore(), startVendors()])
})
afterAll(async () => {
  await vendors?.close()
  await t?.drop()
})
beforeEach(() => vendors.reset())

const open = (areaId = 'finance') => t.store.inArea(areaId, (tx) => listTroubles(tx))

test('a model that its vendor took away: one entry, which counts, and is new again after somebody took note', async () => {
  const clock = quickClock()
  // A program that starts again each time, so that nothing is held back in memory
  const callIt = async () => {
    vendors.plan({ kind: 'error', status: 404, code: 'not_found_error', message: `model: made-up-main, asked with sk-ant-${MARKER}-claude` })
    const { client } = makeClient(vendors, settingsOf(vendors, { main: { connection: 'anthropic', model: 'made-up-main' } }), { tell: tellOperators({ store: t.store, clock }) })
    expect(await client.call(request())).toMatchObject({ kind: 'failed', code: 'model_gone' })
    await clock.waitUntil(new Date(clock.now().getTime() + 60_000))
  }
  await callIt()
  await callIt()
  const [entry, ...others] = await open()
  expect(others).toEqual([])
  expect(entry).toMatchObject({ code: 'model.model_gone', about: { connection: 'anthropic', model: 'made-up-main' }, times: 2, notedBy: null })
  expect(entry!.lastAt.getTime() - entry!.firstAt.getTime()).toBe(60_000)
  expect(entry!.message).toContain('Choose another model in the settings of the area')
  expect(JSON.stringify(entry)).not.toContain(MARKER)
  expect(await open('sales')).toEqual([])

  const note = (times: number) => t.store.inArea('finance', (tx) => noteTrouble(tx, entry!.id, { by: 'ada', at: clock.now(), times }))
  // Somebody looks at an old page: it happened again meanwhile
  expect(await note(1)).toBe(false)
  expect(await note(2)).toBe(true)
  expect(await note(2)).toBe(false)
  expect(await open()).toEqual([])
  await callIt()
  expect(await open()).toMatchObject([{ times: 3, notedBy: null }])
  // While it is so, only what somebody took note of is ever deleted
  const clean = () => t.store.inArea('finance', (tx) => deleteOldTroubles(tx, new Date('2030-01-01')))
  expect(await clean()).toBe(0)
  expect(await note(3)).toBe(true)
  expect(await clean()).toBe(1)
})

test('two programs at the same moment write one entry', async () => {
  const tell = tellOperators({ store: t.store, clock: quickClock() })
  await Promise.all(Array.from({ length: 10 }, () => tell({ areaId: 'finance', code: 'not_set_up', about: { role: 'judge' }, message: 'The settings name no model.' })))
  expect(await open()).toMatchObject([{ code: 'model.not_set_up', about: { role: 'judge' }, times: 10 }])
})

test('a model that is away: one entry, which says since when and counts each hour', async () => {
  const { areas, ...more } = settingsOf(vendors, { main: { connection: 'anthropic', model: 'made-up-main' } })
  const { client, clock } = makeClient(vendors, { ...more, areas: { sales: areas.finance! } }, { tell: (notice) => tellOperators({ store: t.store, clock })(notice) })
  for (let hour = 0; hour < 3; hour++) {
    vendors.plan(...Array.from({ length: 3 }, () => ({ kind: 'error' as const, status: 503 })))
    await client.call({ ...request(), areaId: 'sales' })
    await clock.waitUntil(new Date(clock.now().getTime() + 3_600_000))
  }
  expect(await open('sales')).toMatchObject([{ code: 'model.away', about: { connection: 'anthropic', model: 'made-up-main' }, times: 2, message: expect.stringContaining('has not answered since 2027-01-31 09:30 UTC') }])
})

test('what is repaired stands in nobody\'s list: the model answers, and the entries about it are over', async () => {
  const clock = quickClock()
  const settings = settingsOf(vendors, { main: { connection: 'anthropic', model: 'made-up-main' } })
  const { client } = makeClient(vendors, settings, { tell: tellOperators({ store: t.store, clock }), isOver: overForOperators({ store: t.store }), clock })
  const codes = async () => (await open()).map(({ code }) => code)
  const other = { areaId: 'finance', code: 'not_allowed' as const, about: { connection: 'openai', model: 'made-up-main' }, message: 'x' }
  await tellOperators({ store: t.store, clock })(other)
  for (let time = 0; time < 2; time++) {
    vendors.plan({ kind: 'error', status: 401 })
    await client.call(request())
    // the second time is within the hour, and it is told again all the same
    expect((await open()).filter(({ about }) => about.connection === 'anthropic')).toMatchObject([{ code: 'model.not_allowed', times: 1 }])
    expect(await client.call(request())).toMatchObject({ kind: 'answer' })
    expect((await open()).filter(({ about }) => about.connection === 'anthropic')).toEqual([])
    await clock.waitUntil(new Date(clock.now().getTime() + 60_000))
  }
  // another model with the same name is another one, and a role without a model is none that answers
  expect(await codes()).toContain('model.not_allowed')
})

test('the database is away: the call has its answer all the same', async () => {
  vendors.plan({ kind: 'error', status: 401 })
  const away = { inArea: async () => Promise.reject(new Error('the database is away')) }
  const { client } = makeClient(vendors, settingsOf(vendors, { main: { connection: 'anthropic', model: 'made-up-main' } }), { tell: tellOperators({ store: away, clock: quickClock() }) })
  expect(await client.call(request())).toMatchObject({ code: 'not_allowed' })
})
