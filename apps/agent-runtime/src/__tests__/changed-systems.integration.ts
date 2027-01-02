/**
 * A shop gets an update while runs go on (#2215): with the real program, over its routes, against a shop over HTTP. Each run says what came in place of what its
 * package names, and when none gets an answer any more, the operators read it in one entry. docs/agents/changed-systems.md
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HTTP_FILES, startHttpShop } from './http-shop.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { openFilesIn, shopWorkflow } from './worker-shop.ts'

setDefaultTimeout(60_000)

/** The shop can say how much somebody may order without paying first. */
const GET_ORDER = 'ontology/reads/get-order.yaml'
const FILES = { ...HTTP_FILES, [GET_ORDER]: HTTP_FILES[GET_ORDER]!.replace(/^(output: .*)amount: (\{.*?\}) \}/m, '$1amount: $2, creditLimit: $2 }') }

const shop = startHttpShop('key-1')
const asOnTheFirstDay = shop.order
let t: TestInstallation
let program: Program
let mia: TestCaller
const start = () => t.start({ fetch: undefined, env: t.env }, t.settings((text) => text))
beforeAll(async () => {
  t = await createInstallation((text) => `${text.replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n    features: [connections, settings]\n')}models:
  connections: { made-up: { kind: openai-compatible, address: "http://127.0.0.1:9/v1", key: none } }
  exchangeRates: { EUR: "1.10" }
  areas:
    finance:
      main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } }
`)
  program = await start()
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  await api('PUT', 'connections/shop', { kind: 'http', settings: { url: shop.url, sign_in: 'bearer', test_path: '/me' }, secret: null, test: false, replaces: null, reason: 'We need the orders' }, ada)
  await api('PUT', 'connections/shop/secret', { value: 'key-1' }, ada)
  await openFilesIn('finance', program, FILES, [shopWorkflow('looks', ['read'], '{ amount: "${steps.order.output.amount}" }')])
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await shop.stop()
})

const api = async (method: string, path: string, body?: unknown, who = mia) => {
  const answer = await call(program, who, method, `/api/v1/areas/finance/${path}`, body)
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
/** A run that reads this order, until it is over. `record`: everything that is written down of it. */
async function read(order: string): Promise<{ state: string; record: string }> {
  const { runId } = await api('POST', 'workflows/looks/runs', { input: { order } })
  let state = ''
  await until(`${runId} is over`, async () => ['done', 'failed'].includes((state = (await api('GET', `runs/${runId}`)).state)))
  return { state, record: JSON.stringify((await api('GET', `runs/${runId}/events?limit=200`)).events) }
}
const reads = (from: number, count: number) => Promise.all(Array.from({ length: count }, (_, at) => read(`A-${from + at}`)))
const changed = async () => (await api('GET', 'troubles')).troubles.filter((one: { code: string }) => one.code.endsWith('.changed'))
/** What was counted is written when the program ends, and the next one goes on with it. */
const again = async () => {
  await program.stop()
  program = await start()
}

test('each run says what the shop sends now, one entry says it for all of them, and it goes when the shop answers as before', async () => {
  expect((await reads(100, 30)).every(({ state }) => state === 'done')).toBe(true)
  await again()
  expect(await changed()).toEqual([])

  shop.order = (order, amount) => ({ data: { order, amount } })
  for (const { state, record } of await reads(200, 4)) {
    expect(state).toBe('failed')
    expect(record).toContain(String.raw`What the package names lies in \"data\" of the answer: perhaps the system puts it there now.`)
  }
  await again()
  // four of four can still be four odd orders
  expect(await changed()).toEqual([])
  await reads(300, 4)
  await again()
  const [entry, ...more] = await changed()
  expect(more).toEqual([])
  expect(entry).toMatchObject({ code: 'connection.changed', about: { connection: 'shop', tool: 'read:get-order' }, times: 1 })
  expect(entry.message).toMatch(/^Since 20\d\d-\d\d-\d\d \d\d:\d\d UTC no run gets an answer from the read "get-order" of the package ".*" over the connection "shop" that it can use, 8 in a row\. Before that, 30 of 30 did\. The system answers, and its answer is another one than the package expects\. It says: .*lies in "data"/)

  shop.order = asOnTheFirstDay
  expect((await read('A-400')).state).toBe('done')
  await again()
  expect(await changed()).toEqual([])
})

test('a run goes on without a field that may be missing, and its record says what stands there now', async () => {
  shop.order = (order, amount) => ({ order, amount, creditLimit: '500.00' })
  expect((await read('A-500')).record).not.toContain('is not in this answer')
  shop.order = (order, amount) => ({ order, amount, credit_limit: '500.00' })
  const { state, record } = await read('A-501')
  expect(state).toBe('done')
  expect(record).toContain(String.raw`\"creditLimit\" is not in this answer. It has \"credit_limit\", which the package does not name: perhaps the system calls it so now.`)
})
