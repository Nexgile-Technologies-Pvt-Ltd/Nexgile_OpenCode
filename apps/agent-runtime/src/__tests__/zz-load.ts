import { createHmac } from 'node:crypto'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { ADDRESSES, shopFiles } from './event-address-things.ts'
import { activate } from './orders.ts'
import { killProcess, startProcess } from './own-process.ts'
import { createInstallation, withFeatures } from './test-program.ts'
const OWN = 'shop.returns._killed01', SECRET = 'the-first-secret-of-the-made-up-shop'
const [RATE, SECONDS] = [Number(process.argv[2] ?? 200), Number(process.argv[3] ?? 60)]
let text = ''
const address = '      shop_returns__killed01: { title: Shop, sign: { form: hmac, header: x-shop-signature }, event: body.type, id: headers.x-shop-id, most: { perMinute: 60000 }, input: { order: { from: body.id } } }\n'
const t = await createInstallation((own) => (text = `${withFeatures('event_addresses')(own).replace(/^( {2}finance:\n)/m, `$1    eventAddresses:\n${address}`)}`))
const program = await t.start()
await activate(program, shopFiles(), 'finance', 'shop')
const ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] })
await call(program, ada, 'POST', `${ADDRESSES}/${OWN}/secret`, { value: SECRET })
await program.stop()
const one = await startProcess(t, text)
const note = 'x'.repeat(1500)
const times: number[] = [], codes: Record<string, number> = {}
let early = 0, lag = 0
const send = async (n: number) => {
  const id = `load-${String(n).padStart(6, '0')}`
  const body = JSON.stringify({ type: 'order.returned', id, note })
  const headers = { 'content-type': 'application/json', 'x-shop-id': id, 'x-shop-signature': createHmac('sha256', SECRET).update(body).digest('hex') }
  const from = performance.now()
  const response = await fetch(`${one.url}/api/v1/events/finance.${OWN}`, { method: 'POST', headers, body }).catch(() => null)
  await response?.text()
  times.push(performance.now() - from)
  codes[response?.status ?? 'lost'] = (codes[response?.status ?? 'lost'] ?? 0) + 1
}
const begin = performance.now(), all: Promise<void>[] = []
for (let n = 0; n < RATE * SECONDS; n++) {
  const due = begin + (n * 1000) / RATE, wait = due - performance.now()
  if (wait > 2) await Bun.sleep(wait); else lag = Math.max(lag, -wait)
  all.push(send(n))
}
await Promise.all(all)
const took = performance.now() - begin
const p = (list: number[], q: number) => Math.round([...list].sort((a, b) => a - b)[Math.floor(list.length * q)]!)
console.log({ sent: all.length, codes, seconds: +(took / 1000).toFixed(1), lag: Math.round(lag), p50: p(times, 0.5), p95: p(times, 0.95), p99: p(times, 0.99), max: p(times, 0.9999) })
const count = async () => (await t.owner`select count(*)::int as n, count(*) filter (where state = 'done')::int as done, count(distinct case_id)::int as cases from runs`)[0]
console.log('runs', await count(), 'arrivals', (await t.owner`select outcome, count(*)::int as n from event_arrivals group by 1`).map((r: object) => ({ ...r })))
const reads: Record<string, number[]> = {}
for (let i = 0; i < 40; i++) for (const [name, path] of [['list', ADDRESSES], ['arrivals', `${ADDRESSES}/${OWN}/arrivals?limit=50`], ['arrivals200', `${ADDRESSES}/${OWN}/arrivals?limit=200`], ['none', `${ADDRESSES}/${OWN}/arrivals?only=none`], ['find', `${ADDRESSES}/${OWN}/arrivals?find=load-000500`]] as const) {
  const from = performance.now()
  const { status } = await call({ url: one.url } as Program, ada, 'GET', path)
  if (status !== 200) throw new Error(String(status));
  (reads[name] ??= []).push(performance.now() - from)
}
console.log('while its runs go on, p95 of', Object.fromEntries(Object.entries(reads).map(([k, v]) => [k, p(v, 0.95)])))
const until = Date.now() + 100_000
while (Date.now() < until && (await count()).done < all.length) await Bun.sleep(1000)
console.log('runs', await count(), `after ${((performance.now() - begin) / 1000).toFixed(0)} s`)
await killProcess(one, 'SIGTERM')
await t.drop()
process.exit(0)
