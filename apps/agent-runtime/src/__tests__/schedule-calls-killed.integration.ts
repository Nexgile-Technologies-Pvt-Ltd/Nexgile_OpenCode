/**
 * Schedules that call a web address (STP-6, #2174) with the real program as processes of its own: two of them fall fifty times at any place, and their database
 * goes away. No time is lost, and the service does no work twice: what it can get twice has one key, and what it cannot goes out once at most.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { FallingPrograms, untilSame } from './falling-programs.ts'
import { killAll } from './own-process.ts'
import { withStock } from './schedule-call-things.ts'
import { openStock, STOCK_SECRET, type StockService } from './stock-service.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(240_000)

const TEN = 10 * 60_000
const CALLS = {
  readings: { connection: 'stock', method: 'GET', path: '/readings?at={{moment}}' },
  bookings: { connection: 'stock', method: 'POST', path: '/bookings', body: '{"at":"{{moment}}"}', sameTwice: {} },
  payments: { connection: 'stock', method: 'POST', path: '/payments', body: '{"at":"{{moment}}"}' },
}
type Name = keyof typeof CALLS
const NAMES = Object.keys(CALLS) as Name[]
const idOf = (name: Name) => `call._${name}`

let t: TestInstallation
let stock: StockService
let line: Proxy
let text = ''
beforeAll(async () => {
  stock = openStock()
  const lines = NAMES.map((name) => `      call__${name}: ${JSON.stringify({ title: name, at: ['*/10 * * * *'], timeZone: 'Asia/Kolkata', catchUp: { all: 100 }, call: CALLS[name] })}\n`)
  // a slow answer, so that programs fall while calls are on their way
  const change = withStock(stock.url, { features: ['schedules'], area: `    schedules:\n${lines.join('')}` })
  t = await createInstallation((own) => (text = `${change(own)}network: { noProxy: [127.0.0.1] }\n`))
  t.env.STOCK_SECRET = STOCK_SECRET
  const program = await t.start({ fetch: undefined, env: t.env })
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
  await stock?.stop()
})

const timesBefore = (count: number, now: number): string[] => Array.from({ length: count }, (_, n) => new Date((Math.floor(now / TEN) - count + 1 + n) * TEN).toISOString())
const missSince = (first: string) => t.owner`update triggers set next_at = ${new Date(first)} where area_id = 'finance' and package = 'call._'`
const runs = async (name: Name): Promise<Array<{ at: string; state: string; code: string | null }>> =>
  ((await t.owner`select s.planned_at, r.state, r.error::jsonb ->> 'code' as code from schedule_starts s join runs r on r.area_id = s.area_id and r.id = s.run_id where s.trigger_id = ${idOf(name)} order by s.planned_at`) as Array<{ planned_at: Date; state: string; code: string | null }>)
    .map(({ planned_at: at, state, code }) => ({ at: at.toISOString(), state, code }))
const over = async (name: Name) => (await runs(name)).filter(({ state }) => ['done', 'failed'].includes(state)).length
/** Not at the end of ten minutes: a time that comes in the middle would be one more. */
async function quiet(): Promise<number> {
  const left = TEN - (Date.now() % TEN)
  if (left < 200_000) await Bun.sleep(left + 1000)
  return Date.now()
}
/** What the service was asked for, by the planned time. */
function heard(path: string): Map<string, { requests: number; keys: Set<string | undefined> }> {
  const found = new Map<string, { requests: number; keys: Set<string | undefined> }>()
  for (const one of stock.asked.filter((asked) => asked.path.startsWith(`/base/${path}`))) {
    const at = one.body ? JSON.parse(one.body).at : new URL(one.path, 'http://x').searchParams.get('at')!
    const seen = found.get(at) ?? { requests: 0, keys: new Set() }
    seen.requests++
    seen.keys.add(one.headers['idempotency-key'])
    found.set(at, seen)
  }
  return found
}
async function proves(planned: string[], lost: string): Promise<void> {
  for (const name of NAMES) expect((await runs(name)).map(({ at }) => at)).toEqual(planned)
  // reading: each of them has its answer, and to read again changes nothing
  expect((await runs('readings')).filter(({ state }) => state !== 'done')).toEqual([])
  expect([...heard('readings').keys()].toSorted()).toEqual(planned)
  // what the service can get twice: each has its answer, and one key, so the work was done once
  expect((await runs('bookings')).filter(({ state }) => state !== 'done')).toEqual([])
  const bookings = heard('bookings')
  expect([...bookings.keys()].toSorted()).toEqual(planned)
  expect([...bookings.values()].filter(({ keys }) => keys.size !== 1 || keys.has(undefined))).toEqual([])
  expect(new Set([...bookings.values()].flatMap(({ keys }) => [...keys])).size).toBe(planned.length)
  // what it cannot get twice: it went out once at most, and where nobody can say whether it arrived, a person is asked
  const payments = heard('payments')
  expect([...payments.values()].filter(({ requests }) => requests !== 1)).toEqual([])
  const unclear = (await runs('payments')).filter(({ state }) => state !== 'done')
  expect(unclear.filter(({ code }) => code !== 'action_unknown')).toEqual([])
  for (const { at, state } of await runs('payments')) if (state === 'done') expect(payments.has(at)).toBe(true)
  console.log(`${lost}: ${stock.asked.length} requests for ${planned.length * 3} calls, ${unclear.length} payments wait for a person, ${[...bookings.values()].filter(({ requests }) => requests > 1).length} bookings went out again with the same key`)
}

test('programs that fall fifty times make each of 180 calls: none is lost, and no work is done twice', async () => {
  // half of the answers take a moment, so that programs fall in the middle of a call
  stock.usual = async () => void (await Bun.sleep(Math.random() < 0.5 ? 5 : 150))
  const falling = new FallingPrograms(() => t, () => text)
  const planned = timesBefore(60, await quiet())
  await missSince(planned[0]!)
  const falls = await falling.while(NAMES.map((name) => untilSame(name, async () => (await runs(name)).length, 60, 200_000)), 50, () => 900 + Math.random() * 1200)
  expect(falls).toBeGreaterThanOrEqual(50)
  for (const name of NAMES) await untilSame(name, () => over(name), 60, 120_000)
  await proves(planned, `${falls} falls`)
  killAll()
}, 480_000)

test('the database is away for 30 seconds in the middle: the same holds', async () => {
  // the times of the test before come once more, and one that has started already starts nothing
  for (const table of ['schedule_calls', 'schedule_starts', 'trigger_events']) await t.owner.unsafe(`delete from ${table}`)
  await t.owner`update cases set key = key || ' before'`
  stock.asked.length = 0
  const falling = new FallingPrograms(() => t, () => text)
  const planned = timesBefore(60, await quiet())
  // before they start: a program that has looked sleeps until the next time that it knows of
  await missSince(planned[0]!)
  const programs = [await falling.start(), await falling.start()]
  await untilSame('it works', async () => stock.asked.length > 20, true)
  await line.fault('not_reachable')
  await Bun.sleep(30_000)
  await line.fault('none')
  for (const name of NAMES) await untilSame(name, () => over(name), 60, 120_000)
  await proves(planned, 'database away')
  for (const program of programs) await falling.end(program, 'SIGTERM')
}, 300_000)
