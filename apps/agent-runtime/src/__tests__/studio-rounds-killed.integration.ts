/**
 * A round of simulated users (QUA-4, #2044) in the real program, as a process of its own that nobody asks before it goes: it is killed at a random
 * place again and again, and its database is away in the middle. The next program goes on with the round. No conversation is lost or told twice, the
 * round that the killed program had started asks no model any more, and what all of them spent stays below the limit.
 * `KILLS=50 AWAY_MS=30000` say how much.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { type RoundReport, RoundReportSchema, type TalkReport } from '@nexgile/agent-spec/simulate'
import { helpdeskFiles, HELPS, WISHES, withAgent } from '../package-tests/__tests__/round-world.ts'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { cable } from './cable.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const KILLS = Number(process.env.KILLS ?? 3)
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
setDefaultTimeout(200_000 + KILLS * 40_000 + AWAY_MS)

/** Two users and four wishes: eight conversations. */
const ROUND = { users: ['ready:impatient', 'ready:angry'], wishes: Object.keys(WISHES), turns: 8, usd: '5', atOnce: 2, seed: 3 }

let t: TestInstallation
let business: FakeBusiness
let model: ScriptedModelServer
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
let postgres: SQL
let running: OwnProcess
let settings = ''
let draft: Uint8Array
const databases = async () => ((await postgres`select datname as name from pg_database where datname like 'nexgile_tests_%'`) as Array<{ name: string }>).map(({ name }) => name)
const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href

const { TMPDIR } = process.env
beforeAll(async () => {
  process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'nexgile-rounds-killed-'))
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  business = await startFakeBusiness({ port: 0 })
  model = startScriptedModel()
  model.script = withAgent(HELPS)
  postgres = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  const made = (name: string) => `{ connection: made-up, model: ${name}, prices: { input: "1.00", output: "2.00" } }`
  t = await createInstallation((text) => (settings = `${text.replace('https://studio.example.com', `${server.url}\n  orders: [releases, tests]\n  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }`)}
  try-out:
    name: Try out
    timeZone: Europe/Berlin
    forTests: true
    roles: { administrator: { people: [owner@acme.test] } }
    connections:
      ledgerly:
        kind: http
        settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }
        secret: { env: LEDGERLY_KEY }
        test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }
network: { noProxy: [127.0.0.1] }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas:
    try-out: { main: ${made('made-up-1')}, reserve: ${made('made-up-2')}, judge: ${made('made-up-judge')}, simulated-user: ${made('made-up-user')} }
`))
  Object.assign(t.env, { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) })
  const packed = packPackage(helpdeskFiles())
  if (!packed.ok) throw new Error(packed.problems[0]!.message)
  draft = packed.archive
  t.settings()
  running = await startProcess(t, settings)
  const file = join(t.folder, 'pair.yaml')
  writeFileSync(file, `${settings}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n`)
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, readSettings(file, t.env), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('it is connected', () => studio.open === 1)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await Promise.all([model?.stop(), business?.stop(), server?.stop(), postgres?.close()])
  rmSync(process.env.TMPDIR!, { recursive: true, force: true })
  if (TMPDIR === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = TMPDIR
})
beforeEach(() => void (model.calls = 0))

const order = (more: Partial<typeof ROUND> = {}) => studio.order({ do: 'simulate', id: crypto.randomUUID(), link: 8, area: 'try-out', round: { ...ROUND, ...more } }, draft)
const told = (id: string) => studio.rounds.get(id) ?? []
/** So many conversations are over, or the round is. */
const areOver = (id: string, count: number) => until(`${count} conversations are over`, () => talksOf(id).length >= count || studio.answers.has(id), 60_000).catch((error: Error) => {
  throw new Error(`${error.message}: ${JSON.stringify(running.lines.filter(({ level }) => level !== 'info').slice(-3))}`)
})
const talksOf = (id: string): TalkReport[] => told(id).flatMap(({ talks }) => talks)
const spentOf = (id: string) => Math.max(0, ...told(id).map(({ spentUsd }) => Number(spentUsd)))
async function endOf(id: string): Promise<RoundReport> {
  await until('the answer is there', () => studio.answers.has(id), 100_000)
  const answer = studio.answers.get(id)!.at(-1)!
  if (!('result' in answer)) throw new Error(JSON.stringify(answer))
  return RoundReportSchema.parse(answer.result)
}
const ALL = Array.from({ length: 8 }, (_, place) => place)

test(`the program is killed ${KILLS} times at a random place: each round goes on in the next one, whole, once, and within its money`, async () => {
  let [met, silent] = [0, 0]
  for (let time = 0; time < KILLS; time++) {
    const id = order()
    const after = Math.floor(Math.random() * 7)
    await areOver(id, after)
    await Bun.sleep(Math.random() * 1_500)
    if (!studio.answers.has(id)) met++
    await killProcess(running)
    // the round was a program of its own. It ends by itself, and what it had at work is all that it still asks
    await Bun.sleep(1_000)
    const calls = model.calls
    await Bun.sleep(1_000)
    if (model.calls === calls) silent++
    const before = talksOf(id).map(({ place }) => place)
    const spent = spentOf(id)
    studio.endLeases()
    running = await startProcess(t, settings)
    const end = await endOf(id)
    const places = talksOf(id).map(({ place }) => place)
    expect([time, after, end.end, places.toSorted((a, b) => a - b)]).toEqual([time, after, 'all', ALL])
    expect(places.slice(0, before.length)).toEqual(before)
    expect(Number(end.costUsd)).toBeGreaterThanOrEqual(spent)
    expect(Number(end.costUsd)).toBeLessThanOrEqual(Number(ROUND.usd))
    expect(studio.answers.get(id)).toHaveLength(1)
    expect(business.calls).toEqual([])
  }
  console.log(`${KILLS} kills, ${met} of them with a round at work`)
  expect(silent).toBe(KILLS)
  // the next program takes away what a killed one left
  await until('no database of a round is left', async () => (await databases()).length === 0, 60_000)
})

test(`the database is away for ${AWAY_MS / 1000} seconds in the middle: the round ends, each conversation is told once, and none that broke counts as good or as failed`, async () => {
  const way = await cable(t.env.DB_URL!)
  await killProcess(running, 'SIGTERM')
  const over = Object.fromEntries((['DB_URL', 'DB_OWNER_URL', 'TESTS_URL', 'TESTS_OWNER_URL'] as const).map((name) => [name, way.through(t.env[name]!)]))
  try {
    running = await startProcess({ ...t, env: { ...t.env, ...over } }, settings)
    const id = order()
    await areOver(id, 2)
    way.cut()
    await Bun.sleep(AWAY_MS)
    way.mend()
    studio.endLeases()
    const end = await endOf(id)
    const talks = talksOf(id)
    console.log(`${talks.filter(({ end }) => end === 'broken').length} of 8 conversations were broken by it`)
    expect([end.end, talks.map(({ place }) => place).toSorted((a, b) => a - b)]).toEqual(['all', ALL])
    // nobody can say how those would have ended
    expect(talks.filter(({ end, result }) => (end === 'broken') !== (result === 'unknown') || result === 'not_good')).toEqual([])
    expect(running.child.exitCode).toBeNull()
  } finally {
    await killProcess(running, 'SIGTERM')
    way.close()
    running = await startProcess(t, settings)
  }
  expect((await endOf(order({ users: ['ready:angry'], wishes: ['the-rules'] }))).end).toBe('all')
})
