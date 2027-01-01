/**
 * 1,000 starts that work with different accounts at the same time (TOL-2, #2151): by a person, a program, an event of another system and a step of another
 * workflow. None touches the account of another one, the lists and the numbers say the same as the shops, and the choice costs a start next to nothing.
 */
import { createHmac } from 'node:crypto'
import { choose, type ConnectionChoices } from '@nexgile/agent-runtime/connection-choices'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type Account, ACCOUNTS, CHOICES, ChoicesWorld, openAccounts, reads, returns } from './choices-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

const AREA = '/api/v1/areas/finance'
const HOOK = 'a secret of the made-up warehouse, long enough'
const ALL = 1_000
const world = new ChoicesWorld()
let t: TestInstallation
let program: Program
let [ada, paula, shop]: TestCaller[] = []

beforeAll(async () => {
  t = await createInstallation(world.settings({ features: ['connections', 'settings', 'runs', 'event_addresses', 'flows', 'usage'] }))
  Object.assign(t.env, world.env)
  program = await t.start({ fetch: undefined, env: t.env })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  paula = await addPerson(program, 'Paula', { finance: ['operator', 'purchasing-head'] })
  shop = await addKey(program, 'finance', 'operator')
  await openAccounts(program, returns(), reads('look'), returns('by-event', { triggers: '[{ id: warehouse, kind: event, proof: signature }]' }), {
    'workflows/west-below.yaml': 'id: west-below\ntitle: The west does it\ntime_zone: Europe/Berlin\ncase: { key: "${input.order}" }\ntriggers: [{ id: by-hand, kind: manual }]\ninput: { type: object, properties: { order: { type: string, maxLength: 200 } }, required: [order] }\nsteps:\n  - { id: go, title: There, kind: workflow, workflow: returns, connections: { shop: west }, with: { order: "${input.order}" } }\n  - { id: done, title: Done, kind: end, result: taken }\ndeadline: 1d\n',
  })
  const value = { sign: { form: 'hmac', header: 'x-signature' }, input: { order: { from: 'body.id' } }, connections: { shop: { from: 'body.branch', keys: { berlin: 'south', oslo: 'west' } } } }
  expect((await ask(ada!, 'PUT', '/settings/eventAddresses.orders_by-event_warehouse', { value, replaces: null, reason: 'For a test' })).status).toBe(200)
  expect((await ask(ada!, 'POST', '/event-addresses/orders.by-event.warehouse/secret', { value: HOOK, endsOld: true })).status).toBe(201)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

const ask = (who: TestCaller, method: string, path: string, body?: unknown) => call(program, who, method, `${AREA}${path}`, body)
const start = (who: TestCaller, workflow: string, order: string, key?: Account) => ask(who, 'POST', `/workflows/${workflow}/runs`, { input: { order }, ...(key && { connections: { shop: key } }) })
const event = (id: string, branch?: string) => {
  const body = JSON.stringify({ id, branch })
  return fetch(`${program.url}/api/v1/events/finance.orders.by-event.warehouse`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature': createHmac('sha256', HOOK).update(body).digest('hex') }, body })
}
/** Each way once, with the account that has to do it. */
const WAYS: ReadonlyArray<[Account, (order: string) => Promise<{ status: number }>]> = [
  ['north', (order) => start(shop!, 'returns', order, 'north')], ['south', (order) => start(shop!, 'returns', order, 'south')], ['west', (order) => start(paula!, 'returns', order, 'west')],
  ['north', (order) => start(shop!, 'returns', order)], ['south', (order) => event(order, 'berlin')], ['west', (order) => event(order, 'oslo')], ['north', (order) => event(order)],
  ['west', (order) => start(paula!, 'west-below', order)], ['west', (order) => start(paula!, 'west-below', order, 'south')], ['south', (order) => start(paula!, 'returns', order, 'south')],
]

test('1,000 mixed starts: no order is read or booked with a wrong account, and the lists and numbers know which one it was', async () => {
  const orders = Array.from({ length: ALL }, (_, n) => ({ order: `M1-${n + 1}`, way: WAYS[(n * 7) % WAYS.length]! }))
  const rest = [...orders]
  await Promise.all(Array.from({ length: 24 }, async () => {
    for (let next = rest.shift(); next; next = rest.shift()) expect([next.order, Math.floor((await next.way[1](next.order)).status / 100)]).toEqual([next.order, 2])
  }))
  // a run that only starts another one has none of its own to work with
  const runs = ALL * 1.2
  await until('all of them are over', async () => ((await t.owner`select count(*)::int as n from runs where state = 'done'`) as unknown as [{ n: number }])[0].n === runs, 200_000)
  const wrong = orders.filter(({ order, way: [account] }) => world.who('read', order).join() !== account || world.who('booked', order).join() !== account)
  expect(wrong.map(({ order }) => order)).toEqual([])
  const should = Object.fromEntries(ACCOUNTS.map((account) => [account, orders.filter(({ way }) => way[0] === account).length]))
  // each was booked once. An order is read again right before
  for (const account of ACCOUNTS) expect([account, world.shops[account].did.filter((did) => did.startsWith('booked ')).length, new Set(world.shops[account].did).size, world.shops[account].refused]).toEqual([account, should[account]!, should[account]! * 2, 0])

  // the list of the runs of one account has these and no others
  for (const account of ACCOUNTS) {
    const found = new Set<string>()
    for (let before = ''; ; ) {
      const { status, body } = await ask(paula!, 'GET', `/runs?choice=shop:${account}&workflow=returns&limit=100${before && `&before=${encodeURIComponent(before)}`}`)
      expect(status).toBe(200)
      for (const { caseKey } of body.runs) found.add(caseKey)
      if (!(before = body.next ?? '')) break
    }
    expect([account, [...found].sort()]).toEqual([account, orders.filter(({ way }) => way[0] === account && way !== WAYS[4] && way !== WAYS[5] && way !== WAYS[6]).map(({ order }) => order).sort()])
  }
})

test('the choice adds less than 5 ms to a start, also among 1,000 choices', async () => {
  const release = await program.runtime.releases.active('finance', 'orders')
  const many: ConnectionChoices = { orders_shop: { usual: 'c-1', choices: Object.fromEntries(Array.from({ length: 1_000 }, (_, n) => [`c-${n + 1}`, { connection: 'shop-north', for: { roles: ['operator'] } }])) } }
  const times: number[] = []
  for (let n = 0; n < 500; n++) {
    const before = performance.now()
    const chosen = choose(many, release!, { part: 'workflows', id: 'returns' }, { shop: `c-${n + 1}` }, { roles: ['operator'], keys: [] })
    times.push(performance.now() - before)
    expect(chosen).toEqual({ connections: { shop: { key: `c-${n + 1}`, connection: 'shop-north' } } })
  }
  // the whole request, in turns, so that both have the same machine
  const [without, withOne]: [number[], number[]] = [[], []]
  for (let n = 0; n < 150; n++) for (const [key, list] of n % 2 ? [[undefined, without], ['north', withOne]] as const : [['north', withOne], [undefined, without]] as const) {
    const before = performance.now()
    expect((await start(shop!, 'look', `T-${n}-${key}`, key)).status).toBe(201)
    list.push(performance.now() - before)
  }
  const at = (list: number[], part: number) => [...list].sort((a, b) => a - b)[Math.floor(list.length * part)]!
  const found = { alone: { p50: at(times, 0.5), p95: at(times, 0.95) }, without: { p50: at(without, 0.5), p95: at(without, 0.95) }, with: { p50: at(withOne, 0.5), p95: at(withOne, 0.95) } }
  console.log(JSON.stringify(found))
  expect(found.alone.p95).toBeLessThan(5)
  expect(found.with.p50 - found.without.p50).toBeLessThan(5)
})
