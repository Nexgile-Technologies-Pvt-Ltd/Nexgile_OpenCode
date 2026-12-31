/**
 * A model that calls no tools and a role whose agents need them (CNX-2, #2010): an administrator reads which agents could not work, and says that they know,
 * before it holds. So does the second one who agrees. The record keeps it. With the real program, a real release and a made-up vendor.
 */
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { goodAtTheTest, type MadeUpVendors, startVendors } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { activeBookings, bookingFiles } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

type Loose = Record<string, any>
const SETTINGS = '/api/v1/areas/finance/settings'
const PRICES = { input: '1.00', output: '2.00' }
const chosen = (model: string, more: Loose = {}): Loose => ({ connection: 'house', model, prices: PRICES, ...more })

let vendors: MadeUpVendors
let t: TestInstallation
let program: Program
let ada: TestCaller, max: TestCaller

beforeAll(async () => {
  vendors = await startVendors()
  // everything with "mute" in its name answers and calls no tool
  vendors.otherwise = (request) => (String(request.body.model).includes('mute') ? { kind: 'text', text: ['ready'] } : goodAtTheTest(request) ?? { kind: 'text' })
  const role = `{ connection: house, model: made-up, prices: { input: "1.00", output: "2.00" } }`
  const models = `models:
  connections:
    house: { kind: openai-compatible, address: '${vendors.address}/v1', key: none }
    cohere: { kind: openai-compatible, maker: cohere, key: { file: not-there.key } }
    as-before: { kind: openai-compatible, address: https://api.cohere.ai/compatibility/v1, key: { file: not-there.key } }
  areas:
    finance: { main: ${role}, judge: ${role} }
`
  const ledgerly = `    connections:\n      ledgerly: { kind: http, settings: { url: "${vendors.address}/ledgerly", sign_in: none } }\n    twoPeople: [models.judge]\n    roles:\n`
  t = await createInstallation((text) => withFeatures('models', 'settings')(text).replace('    roles:\n', ledgerly) + models)
  program = await t.start({ parts: () => [] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  await activeBookings(program, { readers: 12 })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await vendors?.close()
})

const tested = async (model: string, more: Loose = {}) => expect((await call(program, ada, 'POST', '/api/v1/areas/finance/models/test', chosen(model, more))).status).toBe(200)
const newest = async (name = 'models.main'): Promise<number | null> => (await call(program, ada, 'GET', SETTINGS)).body.settings.find((one: Loose) => one.name === name)?.change?.number ?? null
const set = async (value: Loose, more: Loose = {}, name = 'models.main') => call(program, ada, 'PUT', `${SETTINGS}/${name}`, { value, replaces: await newest(name), reason: 'Another one', ...more })
const holds = (role = 'main') => program.runtime.areaSettings.of('finance', 'models')[role]!.model
const lastEvent = async (type: string) => (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 200 }))).find((one) => one.type === type)!
const TO_CONFIRM = { status: 409, body: { error: { code: 'conflict', reason: 'to_confirm', fields: [{ field: 'knows.no_tools' }] } } }

describe('a model whose test called no tool', () => {
  test('is not given to the agents without a word: the answer names them, and nothing changes', async () => {
    await tested('mute-1')
    const refused = await set(chosen('mute-1'))
    expect(refused).toMatchObject(TO_CONFIRM)
    const { message } = refused.body.error
    expect(message).toMatch(/^"mute-1" on "house" did not call the tool of its test on \d{4}-\d\d-\d\d\. 1[3-9] agents with this role have tools and cannot do the work without calling them: /)
    expect(message).toMatch(/"[a-z0-9-]+" of bookings, .* and \d more\.$/)
    expect([holds(), await newest()]).toEqual(['made-up', null])
    // another word is none
    expect(await set(chosen('mute-1'), { knows: ['something_else'] })).toMatchObject(TO_CONFIRM)
    expect((await set(chosen('mute-1'), { knows: ['NO TOOLS'] })).status).toBe(400)
  })

  test('is given to them by whoever says that they know, and the record keeps it', async () => {
    expect(await set(chosen('mute-1'), { knows: ['no_tools'] })).toMatchObject({ status: 200, body: { state: 'changed' } })
    expect(holds()).toBe('mute-1')
    expect((await lastEvent('setting.changed')).details).toMatchObject({ name: 'models.main', knew: ['no_tools'] })
    // it has the role already: another value beside it needs no second yes
    expect((await set(chosen('mute-1', { maxOutputTokens: 9000 }))).status).toBe(200)
    expect((await lastEvent('setting.changed')).details).not.toHaveProperty('knew')
    // and the page says for whom it does not work
    const { roles } = (await call(program, ada, 'GET', '/api/v1/areas/finance/models')).body
    const [first] = roles.find((one: Loose) => one.role === 'main').models
    expect(first).toMatchObject({ model: 'mute-1', moreNotFor: false })
    expect(first.notFor).toContainEqual({ package: 'bookings', agent: 'refund-booker', why: 'tools', labels: [] })
  })

  test('nor does another temperature hide it, and going back to it asks again', async () => {
    const before = (await newest())!
    expect((await set(chosen('made-up'))).status).toBe(200)
    expect(await set(chosen('mute-1', { temperature: 0.7 }))).toMatchObject(TO_CONFIRM)
    const back = async (more: Loose = {}) => call(program, ada, 'POST', `${SETTINGS}/models.main/back`, { to: before, replaces: await newest(), reason: 'As it was', ...more })
    expect(await back()).toMatchObject(TO_CONFIRM)
    expect(holds()).toBe('made-up')
    expect((await back({ knows: ['no_tools'] })).status).toBe(200)
    expect(holds()).toBe('mute-1')
    expect((await set(chosen('made-up'))).status).toBe(200)
  })

  test('a newer test that called it takes the doubt away, and one with these values counts before others', async () => {
    await tested('mute-2', { temperature: 0.7 })
    expect(await set(chosen('mute-2'))).toMatchObject(TO_CONFIRM)
    const { otherwise } = vendors
    vendors.otherwise = (request) => goodAtTheTest(request) ?? { kind: 'text' }
    await tested('mute-2')
    vendors.otherwise = otherwise
    await tested('mute-2', { temperature: 0.9 })
    // with these values it called one, whatever it did a moment later with others
    expect((await set(chosen('mute-2'))).status).toBe(200)
    expect((await set(chosen('made-up'))).status).toBe(200)
    expect(await set(chosen('mute-2', { temperature: 0.9 }))).toMatchObject(TO_CONFIRM)
  })

  test('of a model that nobody has tested yet, the list of its maker says it, and names the day (BLD-1)', async () => {
    const blind = chosen('command-a-vision-07-2025', { connection: 'cohere' })
    const refused = await set(blind)
    expect(refused).toMatchObject(TO_CONFIRM)
    expect(refused.body.error.message).toMatch(/^"command-a-vision-07-2025" on "cohere" calls no tools, as its maker said on 2026-12-31\. 1[3-9] agents with this role have tools/)
    // one of the same maker that calls them, and one that no list has, are nobody's doubt
    expect((await set(chosen('command-a-03-2025', { connection: 'cohere' }))).status).toBe(200)
    expect((await set(chosen('nobody-knows-it', { connection: 'cohere' }))).status).toBe(200)
    expect((await set(blind, { knows: ['no_tools'] })).status).toBe(200)
    const { roles } = (await call(program, ada, 'GET', '/api/v1/areas/finance/models')).body
    const [first] = roles.find((one: Loose) => one.role === 'main').models
    expect(first).toMatchObject({ source: { day: '2026-12-31', page: 'https://cohere.com/pricing' }, onlyTries: false, test: null })
    expect(first.notFor).toContainEqual({ package: 'bookings', agent: 'refund-booker', why: 'tools', labels: [] })
    // a release that asks for it is told before it begins to work
    const { releases } = (await call(program, ada, 'GET', '/api/v1/areas/finance/releases')).body
    const { missingTools } = (await call(program, ada, 'GET', `/api/v1/areas/finance/releases/${releases[0].id}`)).body
    expect(missingTools).toContainEqual({ role: 'main', agent: 'refund-booker', connection: 'cohere', model: 'command-a-vision-07-2025' })
    const next = await installedRelease(program, { files: bookingFiles({ readers: 1 }) })
    const ola = await addPerson(program, 'Ola', { finance: ['operator'] })
    const activate = (more: Loose = {}) => call(program, ola, 'POST', `/api/v1/areas/finance/releases/${next}/activate`, { reason: 'The new one', ...more })
    expect(await activate()).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'missing_tools', fields: [{ field: 'main' }] } } })
    // whoever wants it all the same gets past this one alone: its tests ran with another model
    expect(await activate({ isConfirmed: true })).toMatchObject({ status: 409, body: { error: { reason: 'tests_not_passed' } } })
    // an area without the part goes on as before
    const plain = await t.start({ parts: () => [] }, t.settings((text) => text.replace('features: [models, settings]', 'features: [settings]').replace('main: { connection: house, model: made-up,', 'main: { connection: as-before, model: command-a-vision-07-2025,'), ['models']))
    const again = await installedRelease(plain, { files: bookingFiles({ readers: 1 }) })
    expect(plain.runtime.areaSettings.of('finance', 'models').main!.model).toBe('command-a-vision-07-2025')
    expect((await call(plain, ola, 'POST', `/api/v1/areas/finance/releases/${again}/activate`, { reason: 'The new one' })).body.error.reason).toBe('tests_not_passed')
    await plain.stop()
    expect((await set(chosen('made-up'))).status).toBe(200)
  })

  test('the ones for easy and hard requests are asked about too, and one that is switched off or only steps in is not', async () => {
    const levels = (on: boolean, more: Loose = {}): Loose => ({ on, easy: chosen('mute-1'), ...more })
    const refused = await set(chosen('made-up', { levels: levels(true) }))
    expect(refused).toMatchObject(TO_CONFIRM)
    expect(refused.body.error.message).toStartWith('"mute-1" on "house" for easy requests did not call the tool')
    expect((await set(chosen('made-up', { levels: levels(false) }))).status).toBe(200)
    // now it begins to answer
    expect(await set(chosen('made-up', { levels: levels(true) }))).toMatchObject(TO_CONFIRM)
    // without a good test nobody steps in
    expect((await set(chosen('made-up', { next: [chosen('mute-1')] }))).status).toBe(200)
  })

  test('one that nobody has tested is no problem that anybody knows', async () => {
    expect((await set(chosen('mute-never-tested'))).status).toBe(200)
    expect((await set(chosen('made-up'))).status).toBe(200)
  })

  test('somebody who was slower hears that first, and a person who may only read hears nothing of it', async () => {
    expect(await set(chosen('mute-1'), { replaces: 1 })).toMatchObject({ status: 409, body: { error: { reason: 'behind' } } })
    const aud = await addPerson(program, 'Aud', { finance: ['auditor'] })
    expect((await call(program, aud, 'PUT', `${SETTINGS}/models.main`, { value: chosen('mute-1'), replaces: await newest(), reason: 'x', knows: ['no_tools'] })).status).toBe(403)
  })
})

test('a role without agents needs no tools, also where two people have to agree', async () => {
  // no agent has the judge, so it needs no tools
  expect(await set(chosen('mute-1'), {}, 'models.judge')).toMatchObject({ status: 200, body: { state: 'waits' } })
})

test('a second administrator reads the same, and agrees only after they said it', async () => {
  const two = await t.start({ parts: () => [] }, t.settings((text) => text.replace('twoPeople: [models.judge]', 'twoPeople: [models]')))
  const url = `${SETTINGS}/models.main`
  const number = await newest()
  const proposal = { value: chosen('mute-1'), replaces: number, reason: 'Cheaper' }
  expect(await call(two, ada, 'PUT', url, proposal)).toMatchObject(TO_CONFIRM)
  const { body: { proposal: id } } = await call(two, ada, 'PUT', url, { ...proposal, knows: ['no_tools'] })
  expect((await lastEvent('setting.proposed')).details).toMatchObject({ proposal: id, knew: ['no_tools'] })
  const { digest } = (await call(two, max, 'GET', `${SETTINGS}/proposals`)).body.proposals.find((one: Loose) => one.id === id)
  const agree = (more: Loose = {}) => call(two, max, 'POST', `${SETTINGS}/proposals/${id}/approve`, { digest, ...more })
  expect(await agree()).toMatchObject(TO_CONFIRM)
  expect(two.runtime.areaSettings.of('finance', 'models').main!.model).toBe('made-up')
  expect(await agree({ knows: ['no_tools'] })).toMatchObject({ status: 200, body: { state: 'changed' } })
  expect(two.runtime.areaSettings.of('finance', 'models').main!.model).toBe('mute-1')
  expect(await lastEvent('setting.changed')).toMatchObject({ actor: { id: max.id }, details: { proposedBy: ada.id, knew: ['no_tools'] } })
}, 30_000)
