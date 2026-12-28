/**
 * A round of simulated users that somebody starts in Studio (QUA-4): a made-up Studio orders it from the running program, which starts itself a
 * second time for it. The models follow a script. What comes while it runs, that it never costs more than its limit, that nothing of it is beside
 * the real work, and that a program that ends in the middle leaves the rest to the next one, which does no conversation twice.
 */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { type RoundOrder, type RoundReport, RoundReportSchema, type TalkReport } from '@nexgile/agent-spec/simulate'
import type { StudioLinkAnswer, StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { helpdeskFiles, HELPS, WISHES, withAgent } from '../package-tests/__tests__/round-world.ts'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

type Order = Extract<StudioLinkOrder, { do: 'simulate' }>
/** Two users and four wishes: eight conversations. */
const ROUND: RoundOrder = { users: ['ready:impatient', 'ready:angry'], wishes: Object.keys(WISHES), turns: 8, usd: '5', atOnce: 4, seed: 3 }

let t: TestInstallation
let business: FakeBusiness
let model: ScriptedModelServer
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
let postgres: SQL
let program: Program
let draft: Uint8Array
const env = () => ({ ...t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk })
function settings() {
  let text = ''
  t.settings((sound) => (text = sound))
  const file = join(t.folder, `runtime-${crypto.randomUUID()}.yaml`)
  writeFileSync(file, text)
  return readSettings(file, env())
}
const start = async () => (program = await t.start({ env: env(), stopMs: 60_000 }, settings()))
const databases = async () => ((await postgres`select datname as name from pg_database where datname like 'nexgile_tests_%'`) as Array<{ name: string }>).map(({ name }) => name)
const folders = () => readdirSync(tmpdir()).filter((name) => /^nexgile-(?:tests|order)-/.test(name))
const worlds = async () => ((await (await fetch(`${business.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds.length

/** The temporary folder is one of its own, because other tests leave theirs behind. */
const { TMPDIR } = process.env
beforeAll(async () => {
  process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'nexgile-studio-rounds-'))
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  business = await startFakeBusiness({ port: 0 })
  model = startScriptedModel()
  postgres = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  const made = (name: string, prices = ', prices: { input: "1.00", output: "2.00" }') => `{ connection: made-up, model: ${name}${prices} }`
  const area = (id: string, more: string) => `
  ${id}:
    name: ${id}
    timeZone: Europe/Berlin
    ${more}
    roles: { administrator: { people: [owner@acme.test] } }
    connections:
      ledgerly:
        kind: http
        settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }
        secret: { env: LEDGERLY_KEY }
        test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }`
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `${server.url}\n  orders: [releases, tests]\n  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }`)}${area('try-out', 'forTests: true')}${area('no-price', 'forTests: true')}
network: { noProxy: [127.0.0.1] }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas:
    try-out: { main: ${made('made-up-1')}, reserve: ${made('made-up-2')}, judge: ${made('made-up-judge')}, simulated-user: ${made('made-up-user')} }
    no-price: { main: ${made('made-up-1', '')}, judge: ${made('made-up-judge')} }
releases:
  keys:
    - { name: Test, publicKey: { file: ./release-key.pem } }
`)
  const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
  Object.assign(t.env, { TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) })
  const packed = packPackage(helpdeskFiles())
  if (!packed.ok) throw new Error(packed.problems[0]!.message)
  draft = packed.archive
  await start()
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, settings(), { out: () => {}, err: (text) => console.error(text) }, env())).toBe(0)
  await until('it is connected', () => studio.open === 1)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([model?.stop(), business?.stop(), server?.stop(), postgres?.close()])
  rmSync(process.env.TMPDIR!, { recursive: true, force: true })
  if (TMPDIR === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = TMPDIR
}, 60_000)
beforeEach(() => {
  Object.assign(model, { script: withAgent(HELPS), refuses: null, calls: 0 })
  t.lines.length = 0
})
afterEach(async () => expect({ databases: await databases(), folders: folders(), worlds: await worlds(), calls: business.calls }).toEqual({ databases: [], folders: [], worlds: 0, calls: [] }))

const order = (round: Partial<RoundOrder> = {}, more: Partial<Order> = {}) => studio.order({ do: 'simulate', id: crypto.randomUUID(), link: 8, area: 'try-out', round: { ...ROUND, ...round }, ...more }, draft)
const told = (id: string) => studio.rounds.get(id) ?? []
const talksOf = (id: string): TalkReport[] => told(id).flatMap(({ talks }) => talks)
async function answerOf(id: string): Promise<StudioLinkAnswer> {
  await until('the answer is there', () => studio.answers.has(id), 100_000)
  return studio.answers.get(id)!.at(-1)!
}
async function endOf(id: string): Promise<RoundReport> {
  const answer = await answerOf(id)
  if (!('result' in answer)) throw new Error(JSON.stringify(answer))
  return RoundReportSchema.parse(answer.result)
}
const why = async (id: string) => {
  const answer = await answerOf(id)
  return 'failed' in answer ? [answer.failed, answer.message] : answer
}
const said = (event: string) => t.lines.filter((line) => line.event === event)
const usd = (texts: readonly string[]) => texts.reduce((sum, text) => sum + Number(text), 0)

describe('a round', () => {
  test('says what it is going to cost, tells each conversation when it is over, and ends with what they have in common', async () => {
    const id = order()
    const end = await endOf(id)
    expect(end).toMatchObject({ end: 'all', common: null, models: { main: 'made-up-1', judge: 'made-up-judge', 'simulated-user': 'made-up-user' } })
    expect(told(id)[0]).toMatchObject({ expectedUsd: end.expectedUsd!, spentUsd: '0', talks: [] })
    expect(told(id).length).toBeGreaterThan(3)
    const talks = talksOf(id)
    expect(talks.map(({ place }) => place).toSorted((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(talks.every(({ result, messages }) => result === 'good' && messages.length > 1)).toBe(true)
    // the number of what was spent only grows, and is what the conversations cost together
    const spent = told(id).map(({ spentUsd }) => Number(spentUsd))
    expect(spent).toEqual(spent.toSorted((a, b) => a - b))
    expect(Number(end.costUsd)).toBeCloseTo(usd(talks.map(({ costUsd }) => costUsd)), 10)
    expect(Number(end.expectedUsd)).toBeGreaterThan(0)
    expect(said('studio_round_ended')).toMatchObject([{ order: id, area: 'try-out', code: 0, talks: 8 }])
  })

  test('begins the same conversations again with the same number for chance', async () => {
    const both = [order({ atOnce: 1 }), order({ atOnce: 1 })]
    for (const id of both) await endOf(id)
    const texts = both.map((id) => talksOf(id).map(({ place, messages }) => [place, messages.map(({ by, text }) => [by, text])]))
    expect(texts[1]).toEqual(texts[0]!)
  })

  test('that is not good says so, and one whose money is used up never costs more', async () => {
    model.script = withAgent(() => ({ says: 'I do not know.' }))
    const id = order()
    expect(await endOf(id)).toMatchObject({ end: 'all', common: 'Most of them end without the number of the invoice.' })
    expect(talksOf(id).filter(({ result }) => result === 'not_good').length).toBeGreaterThan(3)
    model.script = withAgent(HELPS)
    const short = order({ usd: '0.02' })
    const end = await endOf(short)
    expect([end.end, Number(end.costUsd) <= 0.02]).toEqual(['money', true])
    expect(usd(talksOf(short).map(({ costUsd }) => costUsd))).toBeLessThanOrEqual(0.02)
  })

  test('that cannot begin says why', async () => {
    expect(await why(order({ wishes: ['a-boat'] }))).toEqual(['could_not_run', 'There is no wish "a-boat" in this package.'])
    expect(await why(order({}, { area: 'no-price' }))).toEqual(['could_not_run', 'Nobody has set a price for the model "made-up-1" of the role "main", so a round cannot keep to its limit of money. An administrator adds the price to the models of the area.'])
    expect(await why(order({}, { area: 'finance' }))).toEqual(['area_not_for_tests', expect.any(String)])
    expect(await why(order({}, { area: 'nowhere' }))).toEqual([expect.any(String), expect.stringContaining('nowhere')])
  })
})

describe('meanwhile', () => {
  test('somebody stops it: Studio has what was over by then, nothing is answered, and the next one runs', async () => {
    const id = order({ atOnce: 1 })
    await until('one is over', () => talksOf(id).length > 0, 60_000)
    studio.stopOrder(id)
    await until('its database is gone', async () => (await databases()).length === 0, 30_000)
    const calls = model.calls
    const next = order({ users: ['ready:angry'], wishes: ['the-rules'] })
    expect((await endOf(next)).end).toBe('all')
    expect(studio.answers.has(id)).toBe(false)
    expect(model.calls - calls).toBeLessThan(20)
  })

  test('Studio is away for a moment: nothing is lost', async () => {
    const id = order()
    await until('it runs', () => told(id).length > 0, 60_000)
    studio.does = 'away'
    await Bun.sleep(1_500)
    studio.does = 'work'
    expect((await endOf(id)).end).toBe('all')
    expect(new Set(talksOf(id).map(({ place }) => place)).size).toBe(8)
  })

  // MANY=50 bun test … does it that often
  const TIMES = Number(process.env.MANY ?? 3)
  test(`the program ends, ${TIMES} times at another moment: the next one goes on, does no conversation twice, and all of them keep to the money`, async () => {
    for (let time = 0; time < TIMES; time++) {
      const id = order({ atOnce: 2 })
      const after = Math.floor(Math.random() * 6)
      await until('some are over', () => talksOf(id).length >= after, 60_000)
      await Bun.sleep(Math.random() * 300)
      const since = performance.now()
      await program.stop()
      // on a machine with much to do, what makes the database can last longer than a program may take to end. Then it is killed, and what is left goes later
      if (performance.now() - since > 14_000) for (const name of await databases()) await postgres.unsafe(`drop database if exists "${name}" with (force)`)
      expect(studio.answers.has(id) || (await databases()).length === 0).toBe(true)
      const before = talksOf(id).map(({ place }) => place)
      const spent = Math.max(0, ...told(id).map(({ spentUsd }) => Number(spentUsd)))
      studio.endLeases()
      await start()
      const end = await endOf(id)
      const places = talksOf(id).map(({ place }) => place)
      expect([time, after, end.end, places.toSorted((a, b) => a - b)]).toEqual([time, after, 'all', [0, 1, 2, 3, 4, 5, 6, 7]])
      expect(places.slice(0, before.length)).toEqual(before)
      expect(Number(end.costUsd)).toBeGreaterThanOrEqual(spent)
      expect(Number(end.costUsd)).toBeCloseTo(Math.max(...told(id).map(({ spentUsd }) => Number(spentUsd))), 10)
      expect(studio.answers.get(id)).toHaveLength(1)
    }
  }, 100_000 + TIMES * 20_000)
})
