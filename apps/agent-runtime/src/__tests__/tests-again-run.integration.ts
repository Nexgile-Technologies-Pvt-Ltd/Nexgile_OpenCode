/**
 * Tests that somebody of an area with real work wants again (CNX-2, #2010), from the page to the report: a made-up Studio orders them under the same number,
 * the running program starts itself a second time for them, and they run in the area for tests with the models of the area that wants them.
 * What the page says about them is in `tests-again.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { testRelease } from '@nexgile/agent-runtime/releases/testing'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { readReport, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { readsLetters, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
/** The example with one of its tests, and another version than the active one. */
function files(version: string): Map<string, Uint8Array> {
  const paths = readdirSync(EXAMPLE, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name))
  const all = new Map(paths.map((path): [string, Uint8Array] => [path.slice(EXAMPLE.length + 1).replaceAll('\\', '/'), readFileSync(path)]))
  for (const path of all.keys()) if (path.startsWith('tests/') && path !== 'tests/small-refund.yaml') all.delete(path)
  const text = new TextDecoder().decode(all.get('agent-package.yaml'))
  return all.set('agent-package.yaml', new TextEncoder().encode(text.replace(/^version: .*$/m, `version: "${version}"`)))
}
function packed(version: string): Uint8Array {
  const pack = packPackage(files(version))
  if (!pack.ok) throw new Error(JSON.stringify(pack.problems))
  return pack.archive
}

const KEY = 'MARKER-key-of-payouts'
type Loose = Record<string, any>
let t: TestInstallation
let business: FakeBusiness
let model: ScriptedModelServer
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
/** Asks for a key, and hands on to the model that follows the script. */
let own: ReturnType<typeof Bun.serve>
const keys: Array<string | null> = []
let program: Program
let ada: TestCaller
let settings: ReturnType<typeof readSettings>
let env: Record<string, string | undefined>

beforeAll(async () => {
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  business = await startFakeBusiness({ port: 0 })
  model = startScriptedModel()
  own = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      keys.push(request.headers.get('authorization'))
      if (keys.at(-1) !== `Bearer ${KEY}`) return new Response('no', { status: 401 })
      return fetch(`${model.url}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: await request.text() })
    },
  })
  const area = (id: string, more: string, connection: string) => `
  ${id}:
    name: ${id}
    timeZone: Europe/Berlin
    ${more}
    connectionHosts: [127.0.0.1]
    roles: { administrator: { people: [owner@acme.test] } }
    connections: { ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY }${connection} } }`
  const choice = '{ main: { connection: made-up, model: made-up-1, prices: { input: "1.00", output: "2.00" } } }'
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `${server.url}\n  orders: [tests]\n  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }`).trimEnd()}${area('try-out', 'forTests: true', `, test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }`)}${area('payouts', 'features: [models, settings]', '')}
network: { noProxy: [127.0.0.1] }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { try-out: ${choice}, payouts: ${choice} }
releases:
  keys: [{ name: Test, publicKey: { file: ./release-key.pem } }]
`)
  const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
  env = Object.assign(t.env, { TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!), LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk })
  // the one that runs the tests reads the same file
  const file = join(t.folder, 'runtime-with-tests.yaml')
  t.settings((text) => (writeFileSync(file, text), text))
  settings = readSettings(file, env)
  await start()
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, settings, { out: () => {}, err: (text) => console.error(text) }, env)).toBe(0)
  await until('it is connected', () => studio.open === 1)

  ada = await addPerson(program, 'Ada', { payouts: ['administrator'], 'try-out': ['operator'] })
  const areaId = 'payouts'
  const actor = { kind: 'person', id: 'test' } as const
  const installed = await program.runtime.releases.install({ areaId, archive: await testRelease(RELEASE_KEY, { files: files('1.0.0'), models: { main: 'made-up-1' } }), actor, from: 'test' })
  if (installed.kind === 'refused') throw new Error(installed.message)
  expect((await program.runtime.releases.activate({ areaId, releaseId: installed.release.id, actor, reason: 'For a test' })).kind).not.toBe('refused')
  studio.projects.set('refund', packed('1.1.0'))
  const put = (path: string, body: object) => call(program, ada, 'PUT', `/api/v1/areas/payouts/${path}`, { replaces: null, reason: 'Our own model', ...body })
  expect((await put('models/connections/own', { value: { kind: 'openai-compatible', address: `http://127.0.0.1:${own.port}/v1`, key: 'stored' }, keys: { key: KEY } })).body).toMatchObject({ state: 'changed', key: 'kept' })
  expect((await put('settings/models.main', { value: { connection: 'own', model: 'ours-7', prices: { input: '1.00', output: '2.00' }, temperature: 0 } })).status).toBe(200)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([model?.stop(), business?.stop(), server?.stop(), own?.stop(true)])
}, 60_000)
beforeEach(() => {
  Object.assign(model, { script: readsLetters, refuses: null, calls: 0 })
  keys.length = 0
})

const start = async () => (program = await t.start({ env, stopMs: 60_000 }, settings))
const tests = async (): Promise<Loose> => (await call(program, ada, 'GET', '/api/v1/areas/payouts/models')).body.roles.find((one: Loose) => one.role === 'main').usedBy[0].tests
const ask = async (): Promise<string> => {
  const { status, body } = await call(program, ada, 'POST', '/api/v1/areas/payouts/models/release-tests', { package: 'refund', place: 'try-out' })
  expect([status, body]).toEqual([201, expect.objectContaining({ state: 'waiting' })])
  return body.id
}
const itIs = (...states: string[]) => until(`they are ${states.join(' or ')}`, async () => states.includes((await tests()).last?.state), 60_000)
async function reportOf(id: string): Promise<TestReportFile> {
  await until('the answer is there', () => studio.answers.has(id), 60_000)
  const answer = studio.answers.get(id)!.at(-1)!
  if (!('result' in answer)) throw new Error(JSON.stringify(answer))
  const read = readReport(new TextEncoder().encode(answer.result.report as string))
  if (!read.ok) throw new Error(read.message)
  return read.report
}
/** The model says nothing of use until it is let go, so the tests stand still. */
function hold(): () => void {
  let isHeld = true
  model.script = (asked) => (isHeld ? { tool: 'list-invoices', input: { customerId: (asked.input as { customerId: string }).customerId } } : readsLetters(asked))
  return () => {
    isHeld = false
  }
}
const atWork = () => until('the tests are at work', () => model.calls > 0, 30_000)

test('they run in the area for tests with the model of the area that wants them, and with its key; Studio gets the report and hears of no other area', async () => {
  expect(await tests()).toMatchObject({ again: { why: 'other_model', was: 'made-up-1' }, last: null })
  const id = await ask()
  const report = await reportOf(id)
  expect(report).toMatchObject({ result: 'passed', package: { name: 'refund', version: '1.1.0' }, parts: [{ models: { main: { name: 'ours-7', values: { temperature: 0 } } } }] })
  expect(keys.length).toBeGreaterThan(1)
  expect(new Set(keys)).toEqual(new Set([`Bearer ${KEY}`]))
  await itIs('passed')
  const { again, last } = await tests()
  // the active release has its old report until a new one is installed
  expect(again).toMatchObject({ why: 'other_model' })
  expect(last).toMatchObject({ id, version: '1.1.0', sameFiles: false, asNow: true, right: last.tests, by: { name: 'Ada' }, place: 'try-out', why: null })
  expect(JSON.stringify(studio.testsWanted)).not.toMatch(/payouts|ours-7/)
  expect(JSON.stringify([t.lines, studio.seen, [...studio.answers.values()]])).not.toContain(KEY)
  // Studio hears the names of its areas in the regular message as before, and with this order only the one for tests
  expect(JSON.stringify(studio.answers.get(id))).not.toContain('payouts')
}, 90_000)

/** On the walk of #1968 the page to compare said "Not run" beside each agent, without cost and time, although its tests had just ended. */
test('one model after the other: the catalogue has what each agent did with it, what a case cost and how long it took, before any release has the report', async () => {
  const ofModel = async (name: string) => (await call(program, ada, 'GET', '/api/v1/areas/payouts/models/catalogue')).body.models.find((one: Loose) => one.model === name) as Loose
  const choose = async (name: string) => {
    const { change, value } = (await call(program, ada, 'GET', '/api/v1/areas/payouts/settings')).body.settings.find((one: Loose) => one.name === 'models.main')
    if (value.model === name) return
    expect((await call(program, ada, 'PUT', '/api/v1/areas/payouts/settings/models.main', { value: { connection: 'own', model: name, prices: { input: '1.00', output: '2.00' }, temperature: 0 }, replaces: change.number, reason: 'To compare' })).status).toBe(200)
  }
  try {
    for (const name of ['ours-7', 'ours-8']) {
      await choose(name)
      await reportOf(await ask())
      await itIs('passed')
    }
    const numbers = { tests: 1, right: 1, runs: 1, costUsd: expect.any(Number), ms: expect.any(Number) }
    const result = { package: 'refund', releaseVersion: '1.1.0', release: null, isActive: false, role: 'main', as: 'role', numbers, agents: expect.arrayContaining([{ id: 'letter-reader', title: 'Reads the letter of the customer', numbers }]) }
    const [before, now] = [await ofModel('ours-7'), await ofModel('ours-8')]
    expect(now.results).toEqual([expect.objectContaining(result)])
    expect(now.results[0].numbers.costUsd).toBeGreaterThan(0)
    // and those with the one before are not lost with it
    expect(before.results[0]).toMatchObject(result)
    expect([before.headline, now.headline]).toEqual([{ tests: 1, right: 1, packages: 1, isPart: false }, { tests: 1, right: 1, packages: 1, isPart: false }])
  } finally {
    await choose('ours-7')
  }
}, 90_000)

test('an order that nobody here asked for gets the models of the area for tests, also when it names the same package', async () => {
  const id = crypto.randomUUID()
  const before = (await tests()).last
  studio.order({ do: 'tests', id, link: 1, area: 'try-out', tests: null, times: 1 }, packed('1.1.0'))
  expect(await reportOf(id)).toMatchObject({ result: 'passed', parts: [{ models: { main: { name: 'made-up-1' } } }] })
  expect(keys).toEqual([])
  expect((await tests()).last).toEqual(before)
}, 90_000)

test('wrong answers of the model are a report too, and the page says how many were right', async () => {
  model.script = () => ({ text: 'I do not know.' }) as never
  await ask()
  await itIs('failed')
  expect((await tests()).last).toMatchObject({ state: 'failed', right: 0, asNow: true })
}, 90_000)

test('the program ends in the middle: they still run for the page, and the next program begins them again under the same number', async () => {
  const letGo = hold()
  const id = await ask()
  await atWork()
  await itIs('running')
  await program.stop()
  expect(studio.answers.has(id)).toBe(false)
  letGo()
  studio.endLeases()
  await start()
  expect((await tests()).last).toMatchObject({ id, state: 'running' })
  expect(await reportOf(id)).toMatchObject({ result: 'passed', parts: [{ models: { main: { name: 'ours-7' } } }] })
  await itIs('passed')
}, 90_000)

test('somebody stops them in Studio, or they cannot run at all: the page says which, and the next ones start', async () => {
  const letGo = hold()
  const id = await ask()
  await atWork()
  studio.stopOrder(id)
  await itIs('not_run')
  letGo()
  expect((await tests()).last).toMatchObject({ id, why: 'stopped', message: null, version: null })
  studio.projects.set('refund', new TextEncoder().encode('no archive'))
  await ask()
  await itIs('not_run')
  expect((await tests()).last).toMatchObject({ why: 'could_not_run', message: expect.stringMatching(/\w/) })
  studio.projects.set('refund', packed('1.1.0'))
}, 90_000)
