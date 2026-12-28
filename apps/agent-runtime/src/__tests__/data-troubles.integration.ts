/**
 * The step that reshapes data (FLW-3), with the example package "orders" in the real program, in all sorts of trouble: the program is killed
 * again and again, PostgreSQL is away, and somebody stops the area. No case is lost, none is done twice, and each has the right result.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(280_000)

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/orders')
const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const AREA = '/api/v1/areas/finance'
const RUNS = 50
/** So many that the calculation takes a while. */
const LINES = 3_000
const PLANTS = ['North', 'South', 'Köln']

const lineOf = (order: number, at: number) => ({ part: `P-${(at * 7 + order) % 1_100}`, plant: PLANTS[at % 3]!, quantity: (at % 5) + 1, delivery: `2027-03-28T0${at % 5}:30:00Z` })
/** The price book does not know the last hundred parts. */
const PRICES = Array.from({ length: 1_000 }, (_, at) => ({ number: `P-${at}`, price: `${at % 90}.25`, currency: 'EUR' }))
/** What has to come out, calculated in the plainest way and in cents. */
function plain(order: number) {
  const priced = Array.from({ length: LINES }, (_, at) => lineOf(order, at)).filter(({ part }) => Number(part.slice(2)) < 1_000)
  const cents = (plant: string) => priced.filter((line) => line.plant === plant).reduce((sum, { part, quantity }) => sum + quantity * ((Number(part.slice(2)) % 90) * 100 + 25), 0)
  return {
    count: priced.length, without: LINES - priced.length,
    plants: [...new Set(priced.map(({ plant }) => plant))].map((plant) => ({ plant, currency: 'EUR', quantity: priced.filter((line) => line.plant === plant).reduce((sum, { quantity }) => sum + quantity, 0), total: (cents(plant) / 100).toFixed(2) })),
  }
}

let settings = ''
/** The price book answers when this is over. */
let gate = Promise.resolve()
/** How many ask it at this moment. */
let asking = 0
let outside: Bun.Server<undefined>
let t: TestInstallation
let operator: TestCaller

beforeAll(async () => {
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, origin } = new URL(request.url)
      if (pathname.startsWith('/issuer')) return Response.json({ issuer: `${origin}/issuer`, authorization_endpoint: `${origin}/issuer/authorize`, token_endpoint: `${origin}/issuer/token`, jwks_uri: `${origin}/issuer/jwks` })
      if (pathname === '/book/prices') {
        asking++
        await gate
        asking--
        return Response.json(PRICES)
      }
      const order = Number(/^\/shop\/orders\/ORD-(\d+)$/.exec(pathname)?.[1])
      return Response.json({ orderId: `ORD-${order}`, remarks: '{"gift": true, "discount": 2.50}', lines: Array.from({ length: LINES }, (_, at) => lineOf(order, at)) })
    },
  })
  const { origin } = outside.url
  const connection = (path: string) => `{ kind: http, settings: { url: "${origin}/${path}", sign_in: none } }`
  t = await createInstallation((text) =>
    (settings = text
      .replace('https://sign-in.example.com', `${origin}/issuer`)
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:\n      shop: ${connection('shop')}\n      price-book: ${connection('book')}\n    roles:\n      administrator: { people: [owner@acme.test] }\n`)),
  )
  const program = await t.start({ env: t.env, fetch: undefined })
  operator = await addPerson(program, 'Olga', { finance: ['operator'] })
  const administrator = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const release = await installedRelease(program, { files, version: '1.0.1' })
  await program.stop()
  const first = await startProcess(t, settings)
  await fine(first, operator, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'It is tested' })
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  await fine(first, administrator, 'PUT', `${AREA}/identities/workflow/orders/price-order`, { sponsor: operator.id, until: day, connections: { shop: 'shop', 'price-book': 'price-book' } })
  await killProcess(first)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await outside?.stop(true)
})

const call = ({ url }: Pick<OwnProcess, 'url'>, person: TestCaller, method: string, path: string, body?: unknown) => callProgram({ url } as Program, person, method, path, body)
async function fine(program: OwnProcess, person: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call(program, person, method, path, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}

/** How many cases are not over yet. */
const open = async () => ((await t.owner`select count(*)::int as open from runs where area_id = 'finance' and state not in ('done', 'failed', 'canceled')`) as Array<{ open: number }>)[0]!.open
/** The same order twice within a short time is the same case: each test has orders of its own. */
const startCases = async (program: OwnProcess, orders: readonly number[]): Promise<string[]> =>
  (await Promise.all(orders.map((order) => fine(program, operator, 'POST', `${AREA}/workflows/price-order/runs`, { input: { orderId: `ORD-${order}` } })))).map(({ runId }) => runId)

/** Each of `runs`, which are about these `orders`, did each step once and has the result that `plain` has. */
async function right(program: OwnProcess, runs: readonly string[], orders: readonly number[]): Promise<void> {
  for (const [at, runId] of runs.entries()) {
    const run = await fine(program, operator, 'GET', `${AREA}/runs/${runId}`)
    expect([orders[at], run.state, run.problem ?? null]).toEqual([orders[at], 'done', null])
    const { events } = await fine(program, operator, 'GET', `${AREA}/runs/${runId}/events`)
    const of = (type: string) => events.filter(({ event }: any) => event.type === type).map(({ event }: any) => event)
    expect(of('step.finished').map(({ step, result }: any) => `${step} ${result}`).toSorted()).toEqual(['done done', 'order done', 'prices done', 'supplier-list done', 'together done'])
    expect(of('step.started')).toHaveLength(5)
    // a page of events leaves a large value out, and one event alone has it
    const { number } = events.find(({ event }: any) => event.type === 'step.finished' && event.step === 'together')
    const together = (await fine(program, operator, 'GET', `${AREA}/runs/${runId}/events?after=${number - 1}&limit=1`)).events[0].event.output
    const { count, without, plants } = plain(orders[at]!)
    expect({ count: together.lines.length, without: together.without_price, plants: together.plants }).toEqual({ count, without, plants })
    expect(together.remarks).toEqual({ gift: true, discount: '2.50' })
    // half past one in Greenwich is half past three in Berlin on this day, because the clocks went forward in between
    expect(together.lines.find(({ delivery }: any) => delivery.endsWith('03:30')).delivery).toBe('28.03.2027 03:30')
    expect((await fine(program, operator, 'GET', `${AREA}/runs/${runId}/check`)).problem).toBeNull()
  }
}

test('50 cases with a program that is killed at a random moment: nothing is lost and nothing is done twice', async () => {
  const runs: string[] = []
  let interrupted = 0
  let program = await startProcess(t, settings)
  /** Another program takes the cases of one that is gone after ten seconds, and is killed in the middle of that too. */
  const naps = [...Array.from({ length: RUNS / 5 }, () => Math.random() * 300), ...Array.from({ length: 2 }, () => 10_000 + Math.random() * 5_000)]
  for (const nap of naps) {
    const orders = Array.from({ length: Math.min(5, RUNS - runs.length) }, (_, at) => runs.length + at + 1)
    runs.push(...(await startCases(program, orders)))
    await Bun.sleep(nap)
    await killProcess(program)
    interrupted += await open()
    program = await startProcess(t, settings)
  }
  await until('every case is over', async () => (await open()) === 0, 120_000)
  expect(runs).toHaveLength(RUNS)
  expect(interrupted).toBeGreaterThan(5)
  await right(program, runs, runs.map((_, at) => at + 1))
  await killProcess(program)
  console.log(`${RUNS} cases, killed ${naps.length} times, and ${interrupted} times a case was in the middle`)
})

test('two copies of the program share the cases, and PostgreSQL is away for half a minute in the middle', async () => {
  const { hostname, port } = new URL(t.env.DB_URL!)
  const proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  const through = (url: string) => Object.assign(new URL(url), { hostname: '127.0.0.1', port: String(proxy.port) }).href
  const far = { folder: t.folder, env: { ...t.env, DB_URL: through(t.env.DB_URL!), DB_OWNER_URL: through(t.env.DB_OWNER_URL!) } }
  const copies = [await startProcess(far, settings), await startProcess(far, settings)]
  try {
    const half = await Promise.all([startCases(copies[0]!, [101, 102, 103, 104, 105, 106]), startCases(copies[1]!, [107, 108, 109, 110, 111, 112])])
    await until('a case is in the middle', async () => ((await t.owner`select count(*)::int as n from run_events where type = 'step.finished' and run_id = any(${t.owner.array(half.flat(), 'text')})`) as Array<{ n: number }>)[0]!.n > 0, 20_000)
    proxy.down()
    const interrupted = await open()
    expect(interrupted).toBeGreaterThan(0)
    await Bun.sleep(30_000)
    expect(await open()).toBe(interrupted)
    proxy.up()
    await until('every case is over', async () => (await open()) === 0, 90_000)
    expect(copies.map(({ child }) => child.exitCode)).toEqual([null, null])
    await right(copies[1]!, half.flat(), half.flat().map((_, at) => at + 101))
    console.log(`12 cases with two copies: ${interrupted} were in the middle when the database went away`)
  } finally {
    for (const copy of copies) await killProcess(copy)
    proxy.stop()
  }
})

test('the area is stopped in the middle: no case goes on until that is taken away, and then each has the right result', async () => {
  const program = await startProcess(t, settings)
  /** Cases that wait for the prices, and with them for the step that reshapes: then the area is stopped, and then the prices come. */
  const stopped = async (form: 'pause' | 'end', orders: readonly number[]) => {
    const { promise, resolve } = Promise.withResolvers<void>()
    gate = promise
    const runs = await startCases(program, orders)
    await until('each asked for the prices', () => asking === orders.length)
    const { stop } = await fine(program, operator, 'POST', `${AREA}/stops`, { covers: 'area', form, reason: 'The prices are wrong.' })
    resolve()
    return { runs, lift: () => fine(program, operator, 'DELETE', `${AREA}/stops/${stop.stopId}`, { reason: 'They are right again.' }) }
  }
  const paused = await stopped('pause', [201, 202, 203])
  await Bun.sleep(5_000)
  expect(await open()).toBe(3)
  await paused.lift()
  await until('every case is over', async () => (await open()) === 0, 60_000)
  await right(program, paused.runs, [201, 202, 203])

  const ended = await stopped('end', [301, 302, 303])
  await until('every case is over', async () => (await open()) === 0, 60_000)
  await ended.lift()
  for (const runId of ended.runs) {
    expect((await fine(program, operator, 'GET', `${AREA}/runs/${runId}`)).state).toBe('canceled')
    const { events } = await fine(program, operator, 'GET', `${AREA}/runs/${runId}/events`)
    expect(events.filter(({ event }: any) => event.type === 'step.finished' && event.step === 'together' && event.result === 'done')).toEqual([])
    expect(events.map(({ event }: any) => event.type)).toContain('run.stopped')
  }
  await killProcess(program)
})
