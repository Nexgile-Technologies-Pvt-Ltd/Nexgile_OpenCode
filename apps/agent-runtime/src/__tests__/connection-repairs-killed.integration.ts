/**
 * Runs that wait for a broken connection (CNX-1, #2009), with the real program as processes of its own: two of them work at once and are killed and
 * stopped again and again, while the key of the shop runs out and is given anew. Each run ends, and each refund is booked once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HTTP_FILES, startHttpShop } from './http-shop.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { openFilesIn, shopWorkflow } from './worker-shop.ts'

setDefaultTimeout(240_000)

const AREA = '/api/v1/areas/finance'
const shop = startHttpShop('key-0')
let t: TestInstallation
let text = ''
let mia: TestCaller
let ada: TestCaller
const running = new Set<OwnProcess>()

beforeAll(async () => {
  t = await createInstallation((sound) => (text = `${sound.replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n    features: [connections, settings]\n')}models:
  connections: { nobody: { kind: openai-compatible, address: "http://127.0.0.1:9/v1", key: none } }
  exchangeRates: { EUR: "1.10" }
  areas: { finance: { main: { connection: nobody, model: made-up, prices: { input: "1.00", output: "5.00" } } } }
`))
  const program = await t.start({ fetch: undefined, env: t.env })
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const settings = { url: shop.url, sign_in: 'bearer', test_path: '/me' }
  expect((await call(program, ada, 'PUT', `${AREA}/connections/shop`, { kind: 'http', settings, secret: null, test: false, replaces: null, reason: 'New' })).status).toBe(200)
  expect((await call(program, ada, 'PUT', `${AREA}/connections/shop/secret`, { value: 'key-0' })).status).toBe(200)
  // a call that never arrived, because its program was killed at that moment, is a failed attempt: the step tries again as its workflow says
  const [[path, pays]] = Object.entries(shopWorkflow('pays', ['read', 'action'], '{ refund: "${steps.book.output.refundId}" }')) as [[string, string]]
  await openFilesIn('finance', program, HTTP_FILES, [{ [path]: pays.replaceAll('on_failure: stop', 'retry: { attempts: 9, wait: 1s }, on_failure: stop') }])
  await program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await shop.stop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, text)
  running.add(program)
  return program
}
/** Asks one of the programs until somebody answers. */
async function again(what: string, who: TestCaller, method: string, path: string, body: unknown, key = crypto.randomUUID()): Promise<any> {
  for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(50)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, who, method, `${AREA}/${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (!answer || answer.status >= 500) continue
    if (answer.status >= 400) throw new Error(`${what}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  throw new Error(`Nobody has answered: ${what}`)
}

test('two programs are killed more than 50 times while the key changes ten times under 100 runs: each ends, and each refund is booked once', async () => {
  let falls = 0
  let working = true
  const loops = [0, 400].map(async (wait) => {
    await Bun.sleep(wait)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(100 + Math.random() * 900)
      if (!working && falls >= 52) return
      running.delete(program)
      await killProcess(program, falls++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
    }
  })
  const orders = Array.from({ length: 100 }, (_, i) => `K-${i + 1}`)
  let waited = 0
  await Promise.all([
    ...orders.map(async (order) => (await Bun.sleep(Math.random() * 40_000), again(order, mia, 'POST', 'workflows/pays/runs', { input: { order } }))),
    (async () => {
      for (let round = 1; round <= 10; round++) {
        await Bun.sleep(2_000)
        // the old one holds no more, and somebody hears of it only a while later
        shop.key = `key-${round}`
        await Bun.sleep(2_500)
        waited += ((await t.owner`select count(*)::int as count from connection_waits`) as Array<{ count: number }>)[0]!.count
        await again(`key ${round}`, ada, 'PUT', 'connections/shop/secret', { value: shop.key })
      }
    })(),
  ])
  working = false
  await Promise.all(loops)
  // what a run says when it does not end stands in the message
  const open = () => t.owner`select state, error, count(*)::int as count from runs where state <> 'done' group by state, error`
  for (const last = Date.now() + 90_000; Date.now() < last && (await open()).length > 0; ) await Bun.sleep(200)
  expect(await open()).toEqual([] as never)
  expect(await t.owner`select state, count(*)::int as count from runs group by state`).toEqual([{ state: 'done', count: orders.length }] as never)
  expect([...shop.booked].sort()).toEqual([...orders].sort())
  await until('nobody waits any more', async () => (await t.owner`select 1 from connection_waits`).length === 0, 15_000)
  expect(await t.owner`select about from troubles where code = 'connection.refused'`).toHaveLength(0)
  expect(falls).toBeGreaterThan(50)
  expect(waited).toBeGreaterThan(0)
  console.log(`${falls} falls, ${waited} waits seen, ${shop.refused} calls with an old key`)
})
