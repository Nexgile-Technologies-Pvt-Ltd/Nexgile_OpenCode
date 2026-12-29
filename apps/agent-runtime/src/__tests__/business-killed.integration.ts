/**
 * The systems of CNX-9 (#2017) with the real program as processes of its own: two of them post invoices and make what else a business makes, and are killed and
 * stopped again and again, also in the moment in which a system has done its work and the answer is still on its way. Each thing is there once afterwards.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { BUSINESS_FILES, BUSINESS_NAMES, businessSystems, ordersFor, wrongOf } from './business-files.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(300_000)

const KILLS = Number(process.env.KILLS ?? 50)
/** So many for each system. */
const ORDERS = Number(process.env.ORDERS ?? 8)

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  // so the access that somebody agreed to is renewed again and again meanwhile
  await apps.do('dropbox', 'lifetime', { seconds: 20 })
  programs = await ProgramsWithSystems.open(line, await businessSystems(apps), { ...workflow(), ...BUSINESS_FILES })
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

test(`two programs are killed ${KILLS} times while they work in ${BUSINESS_NAMES.length} systems: each thing is there once, and each run is done`, async () => {
  const orders = await ordersFor(apps, 'k', ORDERS)
  const falls = await programs.fallWhile(KILLS, () => Promise.all(orders.map(async ({ name, input }) => (await Bun.sleep(Math.random() * KILLS * 600), programs.order(name, input)))))
  const states = await programs.whenOver(orders.map(({ input }) => input.title))
  expect(await programs.unknown()).toEqual([])
  expect(wrongOf(apps, orders, states)).toEqual([])
  console.log(`${falls} falls, ${orders.length} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
})

test('the database is away for 30 seconds while they work: each thing is there once afterwards', async () => {
  const orders = await ordersFor(apps, 'a', 2, ORDERS)
  const { child } = await programs.withoutDatabase(30_000, () => orders.map(({ name, input }) => programs.order(name, input)))
  expect(wrongOf(apps, orders, await programs.whenOver(orders.map(({ input }) => input.title)))).toEqual([])
  expect(child.exitCode).toBeNull()
})
