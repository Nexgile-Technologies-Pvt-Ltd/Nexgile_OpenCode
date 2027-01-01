/**
 * Decision tables with variants (STP-2) in the real program, as processes of their own that are killed at random places while fifty customers of six countries
 * ask for their money, and while the database is away for 30 seconds: each run has one result, by the variant of its country, and the record names the variant
 * and the row of each decision once.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { allDone, FallingPrograms, names, runsOf, untilSame } from './falling-programs.ts'
import { installedRelease } from './installed-release.ts'
import { killAll } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(240_000)
const FOLDER = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/countries')
const WORKFLOW = 'refund-request'

/** What is asked for, and what each table says about it: the variant, the row, and what comes out. Written down by hand, from the file. */
const CASES = [
  { region: 'DE', plan: 'gold', amount: '400.00', reason: 'broken', person: [null, 'small'], decision: 'pay' },
  { region: 'at', plan: 'gold', amount: '400.00', reason: 'broken', person: ['austria', 'medium'], decision: 'ask' },
  { region: 'LI', plan: 'gold', amount: '50.00', reason: 'too late', person: ['switzerland', 'late-small'], decision: 'pay' },
  { region: 'CH', plan: 'basic', amount: '50.01', reason: 'too late', person: ['switzerland', 'late-large'], decision: 'refuse' },
  { region: 'FR', plan: 'basic', amount: '10.00', reason: 'changed mind', person: ['france', 'otherwise'], decision: 'ask' },
  { region: 'FR', plan: 'basic', amount: '2500.00', reason: 'broken', person: ['france', 'large'], decision: 'ask' },
] as const

let t: TestInstallation
let line: Proxy
let otto: TestCaller
let text = ''
beforeAll(async () => {
  t = await createInstallation((own) => (text = own))
  const program = await t.start()
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  const paths = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile())
  // the tables of the example begin in 2028, and the clock of a process is the one of the machine
  const files = new Map(paths.map((path) => [path.replaceAll('\\', '/'), new TextEncoder().encode(readFileSync(join(FOLDER, path), 'utf8').replace('from: 2028-01-01', 'from: 2026-01-01'))]))
  const releaseId = await installedRelease(program, { files })
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 90_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
})

/** One of three lives is long enough to take over what another one has left: it has to see it stand still for ten seconds. */
const lifeMs = () => (Math.random() < 0.65 ? 200 + Math.random() * 1800 : 11_000 + Math.random() * 4000)

const askedFor = (key: string) => CASES[Number(key.split('-').at(-1)) % CASES.length]!
/** Twice with the same key, as somebody whose line was gone does. */
const begins = async (falling: FallingPrograms, order: string): Promise<void> => {
  const { region, plan, amount, reason } = askedFor(order)
  const key = crypto.randomUUID()
  for (let time = 0; time < 2; time++) {
    await falling.again(order, (url) => call({ url } as Program, otto, 'POST', `/api/v1/areas/finance/workflows/${WORKFLOW}/runs`, { input: { order, region, plan, amount, reason } }, { 'idempotency-key': key }))
  }
}

/** Every run of these orders is done once, and says once for each of its two tables which variant and which row decided. */
async function expectRight(prefix: string, orders: readonly string[]): Promise<void> {
  await untilSame('the runs', () => runsOf(t, WORKFLOW, prefix), allDone(orders))
  const decided = (await t.owner`
    select c.key, r.output, e.details from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
    join run_events e on e.area_id = r.area_id and e.run_id = r.id and e.type = 'rule.decided' where c.key like ${`${prefix}%`} order by c.key, e.number`) as Array<{ key: string; details: { step: string; variant: string | null; row: string }; output: { decision: string } }>
  expect(decided.map(({ key, details: { step, variant, row }, output: { decision } }) => (step === 'person' ? [key, step, variant, row, decision] : [key, step]))).toEqual(
    orders.flatMap((key) => { const { person: [variant, row], decision } = askedFor(key); return [[key, 'person', variant, row, decision], [key, 'days']] }),
  )
}

test('two programs are killed at random places while fifty customers ask: each has one result, by the variant of the country', async () => {
  const falling = new FallingPrograms(() => t, () => text)
  const orders = names('A-', 50)
  const falls = await falling.while([...orders.map(async (order) => { await Bun.sleep(Math.random() * 10_000); await begins(falling, order) }), untilSame('the runs', () => runsOf(t, WORKFLOW, 'A-'), allDone(orders), 120_000)], 12, lifeMs)
  for (const program of [...falling.running]) await falling.end(program, 'SIGTERM')
  await expectRight('A-', orders)
  expect(falls).toBeGreaterThanOrEqual(12)
})

test('the database is away for 30 seconds in the middle, and everything goes on by itself', async () => {
  const falling = new FallingPrograms(() => t, () => text)
  const program = await falling.start()
  const orders = names('B-', 12)
  const all = Promise.all(orders.map(async (order, n) => { await Bun.sleep(n * 150); await begins(falling, order) }))
  await Bun.sleep(700)
  await line.fault('not_reachable')
  await Bun.sleep(30_000)
  await line.fault('none')
  await all
  await expectRight('B-', orders)
  await falling.end(program, 'SIGTERM')
})
