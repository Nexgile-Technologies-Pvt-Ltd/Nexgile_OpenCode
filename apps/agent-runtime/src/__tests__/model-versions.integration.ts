/**
 * A maker puts another model behind the same name (docs/agents/models.md#another-model-behind-the-same-name), with the real program: who hears of it, whose
 * tests have to run again, and what the pages say.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { TestedWith } from '@nexgile/agent-runtime/releases/testing'
import { listTroubles } from '@nexgile/agent-runtime/store'
import { goodAtTheTest, type MadeUpVendors, startVendors } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { bookingFiles } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)

type Loose = Record<string, any>
const PRICES = { input: '1.00', output: '2.00' }
const MINUTE = 60_000

let shift = 0
const clock: Clock = { ...systemClock, now: () => new Date(Date.now() + shift) }
let vendors: MadeUpVendors
let t: TestInstallation
let program: Program
let ada: TestCaller
/** What each model says that it is. */
const says: Record<string, string> = { large: 'large-2026-08-01' }

beforeAll(async () => {
  vendors = await startVendors()
  vendors.otherwise = (request) => {
    const model = String(request.body.model)
    const plan = goodAtTheTest(request)
    const version = says[model] ?? model
    if (plan?.kind === 'tool') return { kind: 'said', text: [], calls: [{ name: plan.name, input: plan.input }], ended: 'tools', version } as never
    return { kind: 'said', text: plan?.kind === 'text' ? (plan.text ?? ['Yes.']) : ['Yes.'], calls: [], ended: 'stop', version }
  }
  const role = (model: string, more = '') => `{ connection: house, model: ${model}, prices: { input: "1.00", output: "2.00" }${more} }`
  const models = `models:
  connections:
    house: { kind: openai-compatible, address: '${vendors.address}/v1', key: none }
  areas:
    finance: { main: ${role('large')}, judge: ${role('strict')} }
    sales: { main: ${role('large')} }
`
  const ledgerly = `    connections:\n      ledgerly: { kind: http, settings: { url: "${vendors.address}/ledgerly", sign_in: none } }\n    roles:\n`
  t = await createInstallation((text) => `${withFeatures('models', 'settings')(text).replaceAll('    roles:\n', ledgerly).trimEnd()}\n${models}`)
  program = await t.start({ parts: () => [], clock })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await vendors?.close()
})

async function active(name: string, models: TestedWith, areaId = 'finance'): Promise<void> {
  const releaseId = await installedRelease(program, { files: bookingFiles({ name }), models }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
}
const page = async (area = 'finance') => (await call(program, ada, 'GET', `/api/v1/areas/${area}/models`)).body as Loose
const main = async (area?: string) => (await page(area)).roles.find((one: Loose) => one.role === 'main') as Loose
const again = async () => Object.fromEntries((await main()).usedBy.map((one: Loose) => [one.package, one.tests.again]))
/** The button "Test": it asks the model as every run does. */
const ask = async (model = 'large', area = 'finance') => expect((await call(program, ada, 'POST', `/api/v1/areas/${area}/models/test`, { connection: 'house', model, prices: PRICES })).status).toBe(200)
const troubles = async (area = 'finance') => (await program.runtime.store.inArea(area, (tx) => listTroubles(tx, { codes: ['model.other_version'] })))

describe('the same name', () => {
  test('before anybody has asked the model nobody knows what answers behind it, and after the first answer it stands there without a day', async () => {
    await active('bookings', { main: { name: 'large', version: 'large-2026-08-01' } })
    await active('older', { main: { name: 'large', version: 'large-2026-05-01' } })
    await active('silent', { main: 'large' })
    expect((await main()).models[0]).toMatchObject({ model: 'large', version: null, moves: null })
    expect(await again()).toEqual({ bookings: null, older: null, silent: null })
    await ask()
    expect((await main()).models[0]).toMatchObject({ version: { name: 'large-2026-08-01', since: null, others: [], before: null }, moves: { by: 'name', stays: null } })
    // a release that came from somewhere else was tested with another one: the first answer shows it, and no maker has changed anything
    expect(await again()).toEqual({ bookings: null, older: { why: 'other_version', was: 'large-2026-05-01', message: null }, silent: null })
    expect(await troubles()).toEqual([])
  })

  test('another model answers: the page has the day and the one before, and the operators read once whose tests ran with another one', async () => {
    shift += 50 * MINUTE
    says.large = 'large-2026-09-01'
    await ask()
    const { version } = (await main()).models[0]
    expect(version).toEqual({ name: 'large-2026-09-01', since: expect.any(String), others: [], before: { name: 'large-2026-08-01', until: expect.any(String) } })
    expect(Date.parse(version.since) - Date.parse(version.before.until)).toBeGreaterThan(49 * MINUTE)
    expect(await again()).toEqual({ bookings: { why: 'other_version', was: 'large-2026-08-01', message: null }, older: { why: 'other_version', was: 'large-2026-05-01', message: null }, silent: null })
    await ask()
    const versionOf = Object.fromEntries((await main()).usedBy.map((one: Loose) => [one.package, one.version]))
    const told = await troubles()
    expect(told).toMatchObject([{ code: 'model.other_version', about: { connection: 'house', model: 'large' }, times: 1 }])
    expect(told[0]!.message).toBe(
      `The model "large" of the connection "house" answers as "large-2026-09-01" since ${version.since.slice(0, 16).replace('T', ' ')} UTC, and it answered as "large-2026-08-01" before. Nobody here has changed that: another model stands behind the same name now, and its answers can be different. ` +
      `The tests of these active releases ran with another one: bookings ${versionOf.bookings}, older ${versionOf.older}. Run them again on the page "Models".`,
    )
    // what answers in one area says nothing about another one, which can have another account
    expect((await main('sales')).models[0].version).toBeNull()
    expect(await troubles('sales')).toEqual([])
  })

  test('the name that stays is the model of the tests: with it they count again, and without a new run', async () => {
    const at = '/api/v1/areas/finance/settings/models.main'
    const choose = async (model: string, replaces: number | null) => {
      const { status, body } = await call(program, ada, 'PUT', at, { value: { connection: 'house', model, prices: PRICES }, replaces, reason: 'The one of before' })
      expect(status).toBe(200)
      return body.number as number
    }
    const number = await choose('large-2026-08-01', null)
    expect(await again()).toMatchObject({ bookings: null, older: { why: 'other_model', was: 'large' }, silent: { why: 'other_model', was: 'large' } })
    await ask('large-2026-08-01')
    expect((await main()).models[0]).toMatchObject({ version: null, moves: null })
    await choose('large', number)
    expect(await again()).toMatchObject({ bookings: { why: 'other_version' } })
  })

  test('the maker takes it back: the tests of before count again, and what was told stays until somebody has taken note of it', async () => {
    shift += 3 * 60 * MINUTE
    says.large = 'large-2026-08-01'
    await ask()
    expect((await main()).models[0].version).toMatchObject({ name: 'large-2026-08-01', before: { name: 'large-2026-09-01' } })
    expect(await again()).toMatchObject({ bookings: null, older: { why: 'other_version' } })
    expect(await troubles()).toHaveLength(1)
  })

  test('the next copy of the program knows all of it', async () => {
    await program.stop()
    program = await t.start({ parts: () => [], clock })
    ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
    expect((await main()).models[0].version).toMatchObject({ name: 'large-2026-08-01' })
    says.large = 'large-2026-10-01'
    await ask()
    expect(await troubles()).toMatchObject([{ times: 2, message: expect.stringContaining('answers as "large-2026-10-01"') }])
  })
})
