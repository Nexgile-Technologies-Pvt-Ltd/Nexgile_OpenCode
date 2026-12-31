/** What Studio hears of the models of an area for tests, so that it can propose one for a new agent (BLD-2): only where an administrator has turned it on, and no address, key or name. */
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { modelFactsForStudio } from '../model-choice.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const MODELS = `models:
  exchangeRates: { EUR: "1.10" }
  connections:
    claude: { kind: anthropic, address: 'https://secret-host.example.com', key: { env: MODEL_KEY }, labels: [eu, no-training] }
    house: { kind: openai-compatible, address: 'http://10.9.8.7:8000/v1', key: none }
    here: { kind: on-this-machine, folder: /made-up }
  areas:
    finance:
      main:
        connection: claude
        model: made-up-middle
        prices: { input: "3.00", output: "15.00" }
        contextTokens: 200000
        maxOutputTokens: 32000
        sees: true
        next: [{ connection: house, model: steps-in }]
      small: { connection: house, model: made-up-small, prices: { input: "0.10", output: "0.40" } }
      unknown: { connection: house, model: nobody-knows }
      embedding: { connection: here, model: granite-embedding-311m-multilingual-r2 }
    sales:
      main: { connection: house, model: made-up-small, prices: { input: "0.10", output: "0.40" } }
`
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
let t: TestInstallation
let program: Program
const isForTests = (text: string) => text.replace(/^( {2}finance:\n)/m, '$1    forTests: true\n')

beforeAll(async () => {
  server = studio.serve()
  t = await createInstallation((text) => withFeatures('model_choice', 'models')(isForTests(text)).replace('https://studio.example.com', server.url) + MODELS)
  t.env.MODEL_KEY = 'MARKER-KEY-77'
  program = await t.start({ connectionsIn: 'database' })
}, 60_000)
afterAll(async () => {
  await program?.stop()
  await t?.drop()
  await server?.stop()
})

const insertCalls = async (runId: string, connection: string, model: string, times: number[]) => {
  const [{ last }] = (await t.owner`select coalesce(max(number), 1000) as last from model_calls where run_id = ${runId}`) as [{ last: number }]
  for (const [index, ms] of times.entries())
    await t.owner`insert into model_calls (area_id, run_id, number, at, role, connection, model, ms, first_word_ms, writing_ms, words) values ('finance', ${runId}, ${last + 1 + index}, now(), 'main', ${connection}, ${model}, ${ms * 2}, ${ms}, ${ms}, 20)`
}

test('Studio hears of each role what its model costs, reads and can do, the labels of its connection, and how soon it begins', async () => {
  const runId = await recordedRun(program)
  await insertCalls(runId, 'claude', 'made-up-middle', [700, 900, 5_000])
  await insertCalls(runId, 'house', 'made-up-small', [100, 200])
  const code = '4821-BBBB-CCCC-DDDD'
  studio.codes.set(code, 'Acme GmbH')
  const settings = t.settings()
  expect(await studioCommand(readStudioCommand(['pair', '--code', code, '--by', 'Otto'])!, settings, { out: () => {}, err: () => {} }, t.env)).toBe(0)
  await until('it has told its models', () => studio.asked.some(({ areas }) => areas.some(({ models }) => models?.some(({ facts }) => facts !== undefined))))

  const [finance, sales] = studio.asked.at(-1)!.areas
  const of = (role: string) => finance!.models!.find((one) => one.role === role)!
  expect(of('main')).toEqual({
    role: 'main', model: 'made-up-middle',
    facts: { price: { input: '3.00', output: '15.00' }, reads: 200_000, answers: 32_000, pictures: true, labels: ['eu', 'no-training'], line: 0, firstWordMs: 900 },
  })
  // two calls are no time that says anything, and nobody has said what the third one costs or can
  expect(of('small').facts).toEqual({ price: { input: '0.10', output: '0.40' }, labels: [], line: 1 })
  expect(of('unknown').facts).toEqual({ labels: [], line: 1 })
  expect(of('embedding')).toMatchObject({ writes: false })
  expect(finance!.rates).toEqual({ EUR: '1.10' })
  // no real work, and nothing that leads to a system
  expect(sales).toMatchObject({ id: 'sales', isTest: false })
  expect(sales!.models).toBeUndefined()
  const said = JSON.stringify(studio.asked)
  for (const secret of ['secret-host', '10.9.8.7', 'MARKER-KEY-77', 'claude"', 'steps-in']) expect([secret, said.includes(secret)]).toEqual([secret, false])
}, 60_000)

test('without the part nothing of it leaves, and a mistake in between stops nothing', async () => {
  const facts = modelFactsForStudio(() => program.runtime)
  const none = { of: new Map(), rates: {} }
  expect((await facts('finance')).of.size).toBeGreaterThan(2)
  expect([await facts('sales'), await facts('nowhere')]).toEqual([none, none])
  const without = { ...program.runtime, settings: { ...program.runtime.settings, areas: program.runtime.settings.areas.map((area) => ({ ...area, features: [] })) } }
  expect(await modelFactsForStudio(() => without)('finance')).toEqual(none)
  // the database is away: what was known still counts, and without it there is nothing
  const away = { ...program.runtime, store: { ...program.runtime.store, inArea: () => Promise.reject(new Error('away')) } as unknown as typeof program.runtime.store }
  t.lines.length = 0
  expect(await modelFactsForStudio(() => away)('finance')).toEqual(none)
  expect(t.lines.filter(({ event }) => event === 'studio_model_facts_failed')).toMatchObject([{ area: 'finance' }])
}, 60_000)

test('it is counted once in five minutes, and at once when a role has another model', async () => {
  let asked = 0
  let models: unknown = program.runtime.areaSettings.of('finance', 'models')
  let now = Date.parse('2027-01-04T10:00:00Z')
  const counted = {
    ...program.runtime, clock: { ...program.runtime.clock, now: () => new Date(now) },
    areaSettings: new Proxy(program.runtime.areaSettings, { get: (its, name) => (name === 'of' ? (area: string, what: string) => (what === 'models' ? models : (its.of as (area: string, what: string) => unknown)(area, what)) : (its as never)[name]) }),
    modelTests: { ...program.runtime.modelTests, known: (area: string) => { asked += 1; return program.runtime.modelTests.known(area) } } as unknown as typeof program.runtime.modelTests,
  }
  const facts = modelFactsForStudio(() => counted)
  await facts('finance')
  await facts('finance')
  expect(asked).toBe(1)
  models = { ...(models as object) }
  await facts('finance')
  expect(asked).toBe(2)
  now += 5 * 60_000
  await facts('finance')
  expect(asked).toBe(3)
}, 60_000)
