/**
 * Whose tests have to run again after a change of the models, and starting them from the page (CNX-2, #2010), with the real program, a real release and a
 * made-up Studio. That they really run, with the models of the area, is in `studio-tests.integration.ts`.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { testRelease } from '@nexgile/agent-runtime/releases/testing'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { pairRuntime } from '@nexgile/agent-runtime/studio-link'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { goodAtTheTest, type MadeUpVendors, startVendors } from '@nexgile/agent-runtime/testing'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { activeBookings, bookingFiles } from './agent-things.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'

type Loose = Record<string, any>
const MODELS = '/api/v1/areas/finance/models'
const START = `${MODELS}/release-tests`
const PRICES = { input: '1.00', output: '2.00' }
const MINUTE = 60_000

let shift = 0
const clock: Clock = { ...systemClock, now: () => new Date(Date.now() + shift) }
const studio = new MadeUpStudio(clock)
let server: ReturnType<MadeUpStudio['serve']>
let vendors: MadeUpVendors
let t: TestInstallation
let program: Program
let ada: TestCaller, max: TestCaller
let draft: Uint8Array

beforeAll(async () => {
  server = studio.serve()
  vendors = await startVendors()
  vendors.otherwise = (request) => goodAtTheTest(request) ?? { kind: 'text' }
  const role = (model = 'made-up') => `{ connection: house, model: ${model}, prices: { input: "1.00", output: "2.00" } }`
  const models = `models:
  connections:
    house: { kind: openai-compatible, address: '${vendors.address}/v1', key: none }
  areas:
    finance: { main: ${role()}, judge: ${role('judge-1')} }
    sandbox: { main: ${role('small')} }
`
  const area = (id: string, more: string) => `
  ${id}:
    name: ${id}
    timeZone: Europe/Berlin
    ${more}
    features: [models]
    roles: { administrator: { people: [owner@acme.test] } }
    connections: { ledgerly: { kind: http, settings: { url: "${vendors.address}/ledgerly", sign_in: none } } }`
  const ledgerly = `    connections:\n      ledgerly: { kind: http, settings: { url: "${vendors.address}/ledgerly", sign_in: none } }\n    roles:\n`
  t = await createInstallation((text) =>
    `${withFeatures('models', 'settings')(text).replace('    roles:\n', ledgerly).replace('https://studio.example.com', `${server.url}\n  orders: [tests]\n  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }`).trimEnd()}${area('sandbox', 'forTests: true')}${area('hidden', 'forTests: true')}\n${models}`)
  const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
  Object.assign(t.env, { TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) })
  program = await t.start({ parts: () => [], clock })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sandbox: ['operator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  await activeBookings(program, { readers: 2 })
  draft = await testRelease(RELEASE_KEY, { files: bookingFiles({ readers: 2 }) })
  studio.projects.set('bookings', draft)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([vendors?.close(), server?.stop()])
})
afterEach(async () => {
  // Studio's order is over, and so is what the page knows of it
  shift += 30 * MINUTE
  studio.saysToTests = null
  studio.testsWanted.length = 0
})

const connect = () => pairRuntime({ store: program.runtime.store, clock, keys: program.runtime.settings.encryptionKeys, fetch: program.runtime.network.fetch, address: server.url }, { code: 'AAAA-BBBB-CCCC-DDDD', version: '1.0.0', by: 'test' })
const list = async (who = ada) => (await call(program, who, 'GET', MODELS)).body as Loose
const used = async (role = 'main', who = ada) => (await list(who)).roles.find((one: Loose) => one.role === role).usedBy as Loose[]
const start = (more: Loose = {}, who = ada) => call(program, who, 'POST', START, { package: 'bookings', place: 'sandbox', ...more })
async function choose(value: Loose, role = 'main'): Promise<void> {
  const at = `/api/v1/areas/finance/settings/models.${role}`
  const before = (await call(program, ada, 'GET', '/api/v1/areas/finance/settings')).body.settings.find((one: Loose) => one.name === `models.${role}`)?.change?.number ?? null
  expect((await call(program, ada, 'PUT', at, { value: { connection: 'house', prices: PRICES, ...value }, replaces: before, reason: 'Another one' })).status).toBe(200)
}
const events = async (type: string) => (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 200 }))).filter((one) => one.type === type)

describe('used by', () => {
  test('each active release with its agents, its version and the day of its tests, and nothing has to run again', async () => {
    const [one, ...others] = await used()
    expect(others).toEqual([])
    expect(one).toEqual({
      package: 'bookings', title: 'Bookings', version: '1.0.0', moreAgents: false,
      agents: [{ id: 'letter-reader', title: 'Reads the letter of the customer' }, { id: 'reader-1', title: 'Reader number 1' }, { id: 'reader-2', title: 'Reader number 2' }, { id: 'refund-booker', title: 'Books refunds' }],
      tests: { at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), again: null, last: null },
    })
    // the example has judges, and their model does the work of nobody
    expect(await used('judge')).toEqual([])
  })

  test('another model, or another value of the same one, and the tests have to run again; back again, and they do not', async () => {
    await choose({ model: 'made-up-2' })
    expect((await used())[0]!.tests).toMatchObject({ again: { why: 'other_model', was: 'made-up', message: null } })
    await choose({ model: 'made-up', temperature: 0.7 })
    expect((await used())[0]!.tests).toMatchObject({ again: { why: 'other_values', was: 'made-up', message: null } })
    // the model of another role says nothing about this one
    await choose({ model: 'made-up' })
    await choose({ model: 'judge-2' }, 'judge')
    expect((await used())[0]!.tests).toMatchObject({ again: null })
  })

  test('an old report has its reason in a sentence, and an area for tests needs none', async () => {
    const before = shift
    shift += 91 * 24 * 60 * MINUTE
    try {
      const later = await addPerson(program, 'Later', { finance: ['administrator'] })
      expect((await used('main', later))[0]!.tests.again).toEqual({ why: 'other', was: null, message: expect.stringContaining('90 days') })
    } finally {
      shift = before
    }
    await activeBookings(program, { name: 'tried', area: 'sandbox' })
    const eve = await addPerson(program, 'Eve', { sandbox: ['administrator'] })
    const { body } = await call(program, eve, 'GET', '/api/v1/areas/sandbox/models')
    expect(body.roles.find((one: Loose) => one.role === 'main').usedBy).toMatchObject([{ package: 'tried', tests: null }])
    expect(await call(program, eve, 'POST', '/api/v1/areas/sandbox/models/release-tests', { package: 'tried', place: 'sandbox' })).toMatchObject({ status: 409, body: { error: { reason: 'for_tests' } } })
  })
})

describe('starting them', () => {
  test('without a connection to Studio the page says so, and nothing is written down', async () => {
    expect((await list()).tests).toEqual({ studio: 'not_connected', places: [{ id: 'sandbox', name: 'sandbox' }] })
    expect(await start()).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'not_connected' } } })
    expect(await events('tests.asked')).toEqual([])
    expect((await used())[0]!.tests.last).toBeNull()
    expect((await connect()).kind).toBe('paired')
  })

  test('Studio hears which package, and not which area or which models; pressed again and again they start once', async () => {
    await choose({ model: 'made-up-2' })
    expect((await list()).tests).toEqual({ studio: 'on', places: [{ id: 'sandbox', name: 'sandbox' }] })
    const answers = await Promise.all([start(), start(), start(), start()])
    expect(answers.map(({ status }) => status).toSorted()).toEqual([201, 409, 409, 409])
    expect(answers.filter(({ status }) => status === 409).map(({ body }) => body.error.reason)).toEqual(['tests_running', 'tests_running', 'tests_running'])
    const { body: asked } = answers.find(({ status }) => status === 201)!
    expect(asked).toEqual({ id: expect.any(String), state: 'waiting', place: 'sandbox', by: { id: ada.id, name: 'Ada' }, at: expect.any(String) })
    expect(studio.testsWanted).toEqual([{ id: asked.id, package: 'bookings', version: '1.0.0', digest: expect.stringMatching(/^[0-9a-f]{64}$/), area: 'sandbox' }])
    expect(JSON.stringify(studio.seen.at(-1))).not.toMatch(/finance|made-up/)
    expect((await used())[0]!.tests.last).toMatchObject({ id: asked.id, state: 'waiting', by: { name: 'Ada' }, version: null, asNow: null, sameFiles: null, endedAt: null })
    expect((await events('tests.asked'))[0]).toMatchObject({ actor: { kind: 'person', id: ada.id }, details: { tests: asked.id, package: 'bookings', version: '1.0.0', place: 'sandbox' } })
    expect((await start()).body.error).toMatchObject({ reason: 'tests_running', message: 'The tests of this package run already.' })
  })

  test('how they go and end stands on the page: with which version, how many were right, and whether the models are still the same', async () => {
    const { wantedTests, releases } = program.runtime
    const { body: { id } } = await start()
    expect(await wantedTests.areaOf(id)).toBe('finance')
    await wantedTests.runs('finance', id)
    expect((await used())[0]!.tests.last).toMatchObject({ id, state: 'running' })
    const { digest } = (await releases.activeReleases('finance'))[0]!
    const values = { thinking: 'off' as const }
    await wantedTests.ended('finance', id, { state: 'passed', testedVersion: '1.0.0', testedDigest: digest, models: { main: { name: 'made-up-2', version: null, values } }, tests: 12, testsRight: 12 })
    expect((await used())[0]!.tests).toMatchObject({ again: { why: 'other_model' }, last: { id, state: 'passed', version: '1.0.0', sameFiles: true, asNow: true, tests: 12, right: 12, endedAt: expect.any(String) } })
    expect((await events('tests.ended'))[0]).toMatchObject({ actor: { kind: 'system' }, details: { tests: id, state: 'passed', version: '1.0.0', digest } })
    // told a second time, as by a program that was killed in between: once in the record
    await wantedTests.ended('finance', id, { state: 'failed', testedVersion: '1.0.0', testedDigest: digest, models: {}, tests: 12, testsRight: 1 })
    expect((await used())[0]!.tests.last).toMatchObject({ state: 'passed', right: 12 })
    expect(await events('tests.ended')).toHaveLength(1)
    await choose({ model: 'made-up-3' })
    expect((await used())[0]!.tests.last).toMatchObject({ state: 'passed', asNow: false })

    const { body: { id: second } } = await start()
    await wantedTests.ended('finance', second, { state: 'failed', testedVersion: '1.1.0', testedDigest: 'f'.repeat(64), models: { main: { name: 'made-up-3', version: null, values } }, tests: 12, testsRight: 10 })
    // both stand in the catalogue, each beside its own model; the ones that ended before the numbers of each agent were written down have only those of all
    const results = async (name: string) => (await call(program, ada, 'GET', `${MODELS}/catalogue`)).body.models.find((one: Loose) => one.model === name)?.results
    const numbers = { costUsd: null, ms: null, runs: null }
    expect(await results('made-up-3')).toMatchObject([{ releaseVersion: '1.1.0', role: 'main', as: 'role', numbers: { ...numbers, tests: 12, right: 10 }, agents: [] }])
    expect(await results('made-up-2')).toMatchObject([{ releaseVersion: '1.0.0', numbers: { ...numbers, tests: 12, right: 12 }, agents: [] }])
    expect((await used())[0]!.tests.last).toMatchObject({ id: second, state: 'failed', version: '1.1.0', sameFiles: false, older: false, asNow: true, tests: 12, right: 10 })
  })

  test('nobody took them, or the program that ran them is gone: the page says it, others can start, and one that goes on all the same is found again', async () => {
    const { wantedTests } = program.runtime
    const { body: { id } } = await start()
    shift += 19 * MINUTE
    expect((await used())[0]!.tests.last).toMatchObject({ state: 'waiting' })
    shift += 2 * MINUTE
    expect((await used())[0]!.tests.last).toMatchObject({ id, state: 'not_run', why: 'not_taken' })
    // a program was away for long and took it now
    await wantedTests.runs('finance', id)
    expect((await used())[0]!.tests.last).toMatchObject({ id, state: 'running', why: null, endedAt: null })
    shift += 9 * MINUTE
    await wantedTests.runs('finance', id)
    shift += 9 * MINUTE
    expect((await used())[0]!.tests.last).toMatchObject({ state: 'running' })
    shift += 2 * MINUTE
    expect((await used())[0]!.tests.last).toMatchObject({ state: 'not_run', why: 'lost' })
    const next = await start()
    expect(next.status).toBe(201)
    // the first one does not take its place again
    await wantedTests.runs('finance', id)
    expect((await used())[0]!.tests.last).toMatchObject({ id: next.body.id, state: 'waiting' })
  })

  test('what Studio says against it comes with its sentence, and the next press starts them', async () => {
    const said = async (says: MadeUpStudio['saysToTests']) => {
      studio.saysToTests = says
      const { status, body: { error } } = await start()
      return [status, error.reason, error.message]
    }
    expect(await said({ problem: 'package_unknown' })).toEqual([409, 'package_unknown', 'No project in Studio has this package.'])
    expect(await said({ problem: 'no_place', message: 'This Runtime belongs to another unit.' })).toEqual([409, 'no_place', 'This Runtime belongs to another unit.'])
    expect(await said({ problem: 'tests_running' })).toEqual([409, 'tests_running', 'The tests of this package run already.'])
    expect(await said({ problem: 'something_new' })).toEqual([409, 'something_new', 'Studio did not start the tests: something_new.'])
    expect(await said('older')).toEqual([409, 'studio_too_old', 'This Studio cannot start tests for a Runtime yet.'])
    expect((await used())[0]!.tests.last).toMatchObject({ state: 'not_run', why: 'studio_too_old' })
    studio.saysToTests = null
    expect((await start()).status).toBe(201)
  })

  test('the answer of Studio is lost: the person hears it, and the order that is there all the same finds its area', async () => {
    studio.saysToTests = 'lost'
    expect(await start()).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'studio_away', message: 'Studio did not answer. Try again in a moment.' } } })
    const { id } = studio.testsWanted.at(-1)!
    expect((await used())[0]!.tests.last).toMatchObject({ id, state: 'not_run', why: 'studio_away' })
    expect(await program.runtime.wantedTests.areaOf(id)).toBe('finance')
    await program.runtime.wantedTests.runs('finance', id)
    expect((await used())[0]!.tests.last).toMatchObject({ id, state: 'running', why: null })
  })
})

describe('who may', () => {
  test('an operator or an administrator of the area who is one in the area for tests too; of other areas for tests they hear nothing', async () => {
    const otto = await addPerson(program, 'Otto', { finance: ['operator'], sandbox: ['administrator'] })
    expect((await start({}, otto)).status).toBe(201)
    expect((await list(max)).tests).toEqual({ studio: 'on', places: [] })
    const refused = { status: 400, body: { error: { code: 'bad_request', fields: [{ field: 'place', message: 'is no area for tests in which you are an operator or an administrator' }] } } }
    expect(await start({}, max)).toMatchObject(refused)
    // there, not there, and for real work: the same answer
    for (const place of ['hidden', 'no-such-area', 'finance']) expect([place, await start({ place })]).toMatchObject([place, refused])
    expect(studio.testsWanted).toHaveLength(1)
  })

  test('nobody else: other roles, an access key, a person of another area, and where the part is switched off', async () => {
    for (const role of ['builder', 'auditor', 'approver']) {
      const who = await addPerson(program, `A ${role}`, { finance: [role], sandbox: ['administrator'] })
      expect([role, (await start({}, who)).status]).toEqual([role, 403])
    }
    const key = await addKey(program, 'finance', 'operator').catch(() => null)
    if (key) expect((await start({}, key)).status).toBe(400)
    const other = await addPerson(program, 'Grace', { sales: ['administrator'], sandbox: ['administrator'] })
    expect((await start({}, other)).status).toBe(404)
    expect(studio.testsWanted).toEqual([])
  })

  test('a body that is none, and a package that is not active here', async () => {
    for (const body of [{}, { package: 'bookings' }, { place: 'sandbox' }, { package: '', place: 'sandbox' }, { package: 'bookings', place: 'sandbox', area: 'finance' }, { package: 7, place: 'sandbox' }, []]) {
      expect([JSON.stringify(body), (await call(program, ada, 'POST', START, body)).status]).toEqual([JSON.stringify(body), 400])
    }
    expect(await start({ package: 'refund' })).toMatchObject({ status: 404, body: { error: { message: 'No release of this package is active in this area.' } } })
    expect(studio.testsWanted).toEqual([])
  })
})
