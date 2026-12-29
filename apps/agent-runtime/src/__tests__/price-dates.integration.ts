/** Where the price of a model comes from, since when it counts and who wrote it (CNX-2, #2010): with the real program and changes through HTTP. */
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { PRICE_LIST } from '@nexgile/agent-runtime/models'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const DAY = 86_400_000
const OWN = { input: '3.00', output: '15.00' }
const settings = `models:
  connections:
    azure: { kind: azure-openai, address: 'https://made-up.example.test', key: { env: CLOUD_KEY } }
    house: { kind: openai-compatible, address: 'https://models.example.test/v1', key: none }
  areas:
    finance:
      main: { connection: house, model: large, prices: { input: "3.00", output: "15.00" }, temperature: 0.2 }
      judge: { connection: azure, model: small, knownAs: gpt-4o-mini }
      reserve: { connection: house, model: spare }
    sales:
      main: { connection: house, model: large, prices: { input: "3.00", output: "15.00" } }
`
/** The day begins at noon, so a session of a person and the days of the area stay clear. */
let shift = 0
const clock: Clock = { ...systemClock, now: () => new Date(Date.now() + shift) }
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller
/** The people sign in again: a session ends after a day. */
async function nextDay(): Promise<string> {
  shift += DAY
  people += 1
  ada = await addPerson(program, `Ada ${people}`, { finance: ['administrator'] })
  max = await addPerson(program, `Max ${people}`, { finance: ['administrator'] })
  return clock.now().toISOString().slice(0, 10)
}
let people = 0

beforeAll(async () => {
  t = await createInstallation((text) => withFeatures('models', 'settings')(text) + settings)
  t.env.CLOUD_KEY = 'MARKER-77ab'
  program = await t.start({ parts: () => [], clock, env: { CLOUD_KEY: 'MARKER-77ab' } })
}, 30_000)
afterAll(async () => {
  await t?.drop()
})
beforeEach(async () => void (await nextDay()))

const page = async (by = ada, from = program) => (await call(from, by, 'GET', '/api/v1/areas/finance/models')).body
const role = async (name = 'main', by = ada, from = program) => (await page(by, from)).roles.find((one: { role: string }) => one.role === name)
const priceOf = async (name = 'main', at = 0) => {
  const { price } = (await role(name)).models[at]
  return price && { ...price, changed: price.changed && [price.changed.at.slice(0, 10), price.changed.by.name] }
}
async function save(name: string, value: object, by = ada): Promise<void> {
  const { setting } = await role(name, by)
  const answer = await call(program, by, 'PUT', `/api/v1/areas/finance/settings/models.${name}`, { value, replaces: setting.change?.number ?? null, reason: 'Another contract' })
  expect([answer.status, answer.body]).toEqual([200, expect.anything()])
}
async function goBack(to: number): Promise<void> {
  const { setting } = await role()
  expect((await call(program, ada, 'POST', '/api/v1/areas/finance/settings/models.main/back', { to, replaces: setting.change.number, reason: 'As it was' })).status).toBe(200)
}
const large = (more: object = {}) => ({ connection: 'house', model: 'large', prices: OWN, temperature: 0.2, ...more })

describe('where a price comes from', () => {
  test('the settings file, the list with its day, and none', async () => {
    const found = await page()
    expect(found.priceList).toEqual({ version: PRICE_LIST.version, day: PRICE_LIST.day })
    expect(await priceOf()).toEqual({ ...OWN, from: 'settings', changed: null })
    const judge = await role('judge')
    expect(judge.models[0]).toMatchObject({ price: { from: 'list', changed: null }, listed: { input: judge.models[0].price.input, output: judge.models[0].price.output } })
    expect((await role('reserve')).models[0]).toMatchObject({ price: null, listed: null, staysOut: 'no_price' })
  })

  test('whoever changes something else saves the price of the file with it, and it stays that of the file', async () => {
    await save('main', large({ temperature: 0.3 }))
    expect(await priceOf()).toEqual({ ...OWN, from: 'settings', changed: null })
  })

  test('another price has the day and the person of its change, and keeps both while other things change', async () => {
    const day = clock.now().toISOString().slice(0, 10)
    const who = `Max ${people}`
    const prices = { input: '2.50', output: '10.00' }
    await save('main', large({ prices }), max)
    const changed = { ...prices, from: 'settings', changed: [day, who] }
    expect(await priceOf()).toEqual(changed)
    await nextDay()
    // the same model stands in another place now, and what a cached token costs is written out
    await save('main', { connection: 'house', model: 'first', prices: OWN, next: [{ connection: 'house', model: 'large', prices: { ...prices, cacheRead: '2.50', cacheWrite: '2.50' }, when: ['away'] }], levels: { on: true, easy: { connection: 'house', model: 'tiny', prices: { input: '0', output: '0' } }, sureFrom: 0.9, mayFall: 0.05 } })
    expect(await priceOf('main', 1)).toEqual(changed)
    const today = [clock.now().toISOString().slice(0, 10), `Ada ${people}`]
    expect(await priceOf('main', 0)).toEqual({ ...OWN, from: 'settings', changed: today })
    const { easy } = (await role()).levels
    expect(easy).toMatchObject({ price: { input: '0', output: '0', from: 'settings', changed: { at: expect.stringContaining(today[0]!), by: { name: today[1] } } }, listed: null, staysOut: null })
    // only a cached token costs something else: that is another price too
    await nextDay()
    await save('main', { connection: 'house', model: 'large', prices: { ...prices, cacheRead: '0.25' } })
    expect((await priceOf()).changed).toEqual([clock.now().toISOString().slice(0, 10), `Ada ${people}`])
  })

  test('of a model in the list, both prices are there, and without the own one the list counts again', async () => {
    const before = await role('judge')
    const value = { connection: 'azure', model: 'small', knownAs: 'gpt-4o-mini' }
    await save('judge', { ...value, prices: { input: '0', output: '0' } })
    expect((await role('judge')).models[0]).toMatchObject({ price: { input: '0', output: '0', from: 'settings', changed: { by: { name: `Ada ${people}` } } }, listed: before.models[0].listed, staysOut: null })
    await save('judge', value)
    expect((await role('judge')).models[0]).toMatchObject({ price: { ...before.models[0].listed, from: 'list', changed: null } })
  })

  test('back to the settings file: the price has no day any more, and a program that starts anew says the same as this one', async () => {
    await goBack(0)
    expect(await priceOf()).toEqual({ ...OWN, from: 'settings', changed: null })
    await nextDay()
    await save('main', large({ prices: { input: '7', output: '9.123456789' } }))
    const here = await role()
    expect(here.models[0].price).toMatchObject({ input: '7', output: '9.123456789', changed: { by: { name: `Ada ${people}` } } })
    const second = await t.start({ parts: () => [], clock, env: { CLOUD_KEY: 'MARKER-77ab' } })
    expect((await role('main', ada, second)).models).toEqual(here.models)
    // and what the second one changes, the first one sees at its next look
    const { setting } = await role('main', max, second)
    await call(second, max, 'PUT', '/api/v1/areas/finance/settings/models.main', { value: large({ prices: { input: '8', output: '9' } }), replaces: setting.change.number, reason: 'New contract' })
    expect(await priceOf()).toEqual({ input: '8', output: '9', from: 'settings', changed: [clock.now().toISOString().slice(0, 10), `Max ${people}`] })
    // whoever goes back to an old price sets it today
    await nextDay()
    await goBack(setting.change.number)
    expect(await priceOf()).toEqual({ input: '7', output: '9.123456789', from: 'settings', changed: [clock.now().toISOString().slice(0, 10), `Ada ${people}`] })
  })

  test('a row that somebody wrote into the database by hand changes no price, and no day of one', async () => {
    const before = await priceOf()
    await t.owner`
      insert into area_settings (area_id, number, name, value, replaces, back_to, by_id, approved_by, at, reason, key_id, seal)
      select area_id, number + 1, name, jsonb_set(value, '{prices,input}', '"0.01"'), number, null, by_id, null, at + interval '3 days', 'By hand', key_id, seal from area_settings where area_id = 'finance' and name = 'models.main' order by number desc limit 1`
    await t.owner`update areas set settings_number = settings_number + 1 where id = 'finance'`
    expect(await priceOf()).toEqual(before)
  })

  test('another area sees nothing of it', async () => {
    const sue = await addPerson(program, `Sue ${people}`, { sales: ['administrator'] })
    const { body } = await call(program, sue, 'GET', '/api/v1/areas/sales/models')
    expect(body.roles.find((one: { role: string }) => one.role === 'main').models[0].price).toEqual({ ...OWN, from: 'settings', changed: null })
    expect((await call(program, sue, 'GET', '/api/v1/areas/finance/models')).status).toBe(404)
  })
})
