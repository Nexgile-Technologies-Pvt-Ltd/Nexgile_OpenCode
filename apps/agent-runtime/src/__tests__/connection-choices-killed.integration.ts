/**
 * Runs that work with different accounts while the real program falls (TOL-2, #2151), as processes of its own: 200 orders are read and paid back in three slow
 * shops while two programs fall fifty times at any place, and once more while their database is away. Each order is paid back once, and only by its own shop.
 */
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type Account, ACCOUNTS, ChoicesWorld, openAccounts, returns } from './choices-world.ts'
import { allDone, FallingPrograms, names, untilSame } from './falling-programs.ts'
import { killAll } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(240_000)

const world = new ChoicesWorld()
let t: TestInstallation
let line: Proxy
let paula: TestCaller
let text = ''
beforeAll(async () => {
  t = await createInstallation((own) => (text = `${world.settings({ features: ['connections', 'settings', 'runs', 'flows'] })(own)}network: { noProxy: [127.0.0.1] }\n`))
  Object.assign(t.env, world.env)
  const program = await t.start({ fetch: undefined, env: t.env })
  await openAccounts(program, returns())
  paula = await addPerson(program, 'Paula', { finance: ['operator', 'purchasing-head'] })
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await world.stop()
})
afterEach(() => {
  killAll()
  world.forget()
})

/** The first two say theirs, the third one says nothing and gets the usual one. */
const accountOf = (n: number): Account => (['south', 'west', 'north'] as const)[n % 3]!
async function startAll(falling: FallingPrograms, orders: string[], atOnce: number): Promise<void> {
  const rest = orders.map((order, n) => ({ order, account: accountOf(n) }))
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let one = rest.shift(); one; one = rest.shift()) {
      const { order, account } = one
      await falling.again(order, (url) =>
        call({ url } as Program, paula, 'POST', '/api/v1/areas/finance/workflows/returns/runs', { input: { order }, ...(account !== 'north' && { connections: { shop: account } }) }, { 'idempotency-key': order }))
    }
  }))
}
const runs = async (prefix: string) =>
  ((await t.owner`select c.key, r.state, count(*) over (partition by c.key)::int as n from runs r join cases c on c.id = r.case_id and c.area_id = r.area_id where c.key like ${`${prefix}%`} order by c.key`) as Array<{ key: string; state: string; n: number }>).map(({ key, state, n }) => [key, n === 1 ? state : `${n} runs`])
/** For each order the shops that paid it back, each as often as it did. */
const paid = (orders: string[]) => orders.map((order) => [order, ACCOUNTS.flatMap((account) => world.shops[account].did.filter((did) => did === `booked ${order}`).map(() => account))])
const readBy = (orders: string[]) => orders.map((order) => [order, world.who('read', order)])
const wanted = (orders: string[]) => orders.map((order, n) => [order, [accountOf(n)]])

test('200 orders while programs fall fifty times: none is lost, none is paid back twice, and none by another shop', async () => {
  for (const shop of Object.values(world.shops)) shop.slowMs = 60
  const falling = new FallingPrograms(() => t, () => text)
  const orders = names('fall-1-', 200)
  const falls = await falling.while([startAll(falling, orders, 8)], 50)
  expect(falls).toBeGreaterThanOrEqual(50)
  await untilSame('the runs', () => runs('fall-'), allDone(orders), 120_000)
  expect(paid(orders)).toEqual(wanted(orders))
  expect(readBy(orders)).toEqual(wanted(orders))
}, 480_000)

test('the database is away for 30 seconds in the middle: the work goes on with the accounts that it had', async () => {
  for (const shop of Object.values(world.shops)) shop.slowMs = 20
  const falling = new FallingPrograms(() => t, () => text)
  await Promise.all([falling.start(), falling.start()])
  const orders = names('away-1-', 60)
  const starting = startAll(falling, orders, 4)
  await Bun.sleep(400)
  await line.fault('not_reachable')
  await Bun.sleep(30_000)
  await line.fault('none')
  await starting
  await untilSame('the runs', () => runs('away-'), allDone(orders), 120_000)
  expect(paid(orders)).toEqual(wanted(orders))
  expect(readBy(orders)).toEqual(wanted(orders))
}, 300_000)
