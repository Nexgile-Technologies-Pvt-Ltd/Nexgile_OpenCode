/**
 * Addresses for events (FLW-2, #2063) with the real program as processes of its own: another system sends 300 events, each as often as its documents say
 * until somebody answers with 202, while two programs fall fifty times at any place and an administrator renews the secret; and their database goes away.
 * Each event has one run, each run one line that began it, and nothing is refused.
 */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { ADDRESSES, shopFiles } from './event-address-things.ts'
import { allDone, FallingPrograms, names, untilSame } from './falling-programs.ts'
import { activate } from './orders.ts'
import { killAll } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(240_000)

const OWN = 'shop.returns._killed01'
const FIRST = 'the-first-secret-of-the-made-up-shop'

let t: TestInstallation
let line: Proxy
let ada: TestCaller
let text = ''
beforeAll(async () => {
  const address = '      shop_returns__killed01: { title: Shop, sign: { form: hmac, header: x-shop-signature }, event: body.type, id: headers.x-shop-id, input: { order: { from: body.id } } }\n'
  t = await createInstallation((own) => (text = `${withFeatures('event_addresses')(own).replace(/^( {2}finance:\n)/m, `$1    eventAddresses:\n${address}`)}network: { noProxy: [127.0.0.1] }\n`))
  const program = await t.start()
  await activate(program, shopFiles(), 'finance', 'shop')
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  expect((await call(program, ada, 'POST', `${ADDRESSES}/${OWN}/secret`, { value: FIRST })).status).toBe(201)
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
})

const send = (id: string, secret: string) => async (url: string): Promise<{ status: number; body: unknown }> => {
  const body = JSON.stringify({ type: 'order.returned', id })
  const response = await fetch(`${url}/api/v1/events/finance.${OWN}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-shop-id': id, 'x-shop-signature': createHmac('sha256', secret).update(body).digest('hex') }, body, signal: AbortSignal.timeout(20_000) })
  return { status: response.status, body: await response.json() }
}
const runs = async (prefix: string) => ((await t.owner`select c.key, r.state from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.started_by = ${OWN} and c.key like ${`${prefix}%`} order by c.key`) as Array<{ key: string; state: string }>).map(({ key, state }) => [key, state])
const linesOf = async (prefix: string) => ((await t.owner`select event_id, count(*) filter (where outcome = 'started')::int as begun, count(distinct run_id)::int as runs, count(*) filter (where outcome not in ('started', 'again'))::int as other from event_arrivals where event_id like ${`${prefix}%`} group by event_id order by event_id`) as Array<{ event_id: string; begun: number; runs: number; other: number }>).map((row) => [row.event_id, row.begun, row.runs, row.other])
/** Ten at once. Each second one comes once more after its answer, as from a system that has not heard it. */
async function sendAll(falling: FallingPrograms, ids: string[], secretOf: () => string): Promise<void> {
  const rest = [...ids]
  await Promise.all(Array.from({ length: 10 }, async () => {
    for (let id = rest.shift(); id !== undefined; id = rest.shift()) {
      const secret = secretOf()
      await falling.again(id, send(id, secret))
      if (rest.length % 2 === 0) await falling.again(id, send(id, secret))
    }
  }))
}

test('300 events while programs fall fifty times and the secret is renewed: each has one run, and none is refused', async () => {
  const falling = new FallingPrograms(() => t, () => text)
  const ids = names('fall-', 300)
  let secret = FIRST
  let sent = 0
  const renewed = async () => {
    while (sent < 150) await Bun.sleep(20)
    let made: string | null = null
    await falling.again('the new secret', async (url) => {
      const answer = await call({ url } as Program, ada, 'POST', `${ADDRESSES}/${OWN}/secret`, {})
      made = answer.body.secret ?? null
      return answer
    })
    expect(made).not.toBeNull()
    secret = made!
  }
  const falls = await falling.while([sendAll(falling, ids, () => { sent++; return secret }), renewed()], 50)
  expect(falls).toBeGreaterThanOrEqual(50)
  expect(secret).not.toBe(FIRST)
  await untilSame('the runs', () => runs('fall-'), allDone(ids), 120_000)
  // the line stands in the transaction of the run, so there is no run without one
  expect(await linesOf('fall-')).toEqual(ids.map((id) => [id, 1, 1, 0]))
  expect((await t.owner`select code from troubles where code like 'event.%'`) as unknown[]).toEqual([])
  killAll()
}, 480_000)

test('the database is away for 20 seconds: the sender hears that nobody could take it, sends again, and no event is lost or taken twice', async () => {
  const falling = new FallingPrograms(() => t, () => text)
  const programs = [await falling.start(), await falling.start()]
  const newer = 'the-second-secret-of-the-made-up-shop'
  expect((await call({ url: programs[0]!.url } as Program, ada, 'POST', `${ADDRESSES}/${OWN}/secret`, { value: newer })).status).toBe(201)
  const ids = names('away-', 200)
  const sending = sendAll(falling, ids, () => newer)
  await Bun.sleep(300)
  await line.fault('not_reachable')
  const heard = await send('away-now', newer)(programs[0]!.url).then(({ status }) => status, () => 0)
  await Bun.sleep(20_000)
  await line.fault('none')
  await sending
  expect(heard === 0 || heard >= 500).toBe(true)
  await untilSame('the runs', async () => (await runs('away-0')).concat(await runs('away-1')), allDone(ids), 120_000)
  expect((await linesOf('away-')).filter(([id]) => id !== 'away-now')).toEqual(ids.map((id) => [id, 1, 1, 0]))
  for (const program of programs) await falling.end(program, 'SIGTERM')
}, 300_000)
