/** The business systems of one test, with the made-up ones of `bun run agents:dev`, and with places that answer wrongly. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import type { ConnectionSettings } from '../../connectors-part.ts'
import { isShared, openSystems, without } from '../systems.ts'

let business: FakeBusiness
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
})
afterAll(() => business.stop())

const CLERK = { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'content-type': 'application/json' }
const connection = (name: string, system: string, more: Partial<ConnectionSettings> = {}): ConnectionSettings => ({ name, kind: 'http', settings: { url: `https://${system}.example.com` }, forTests: false, secret: null, test: { worlds: `${business.url}/_dev/worlds`, system, leaveOut: [] }, ...more })
const open = (connections: ConnectionSettings[], start: Record<string, Json> = {}) => openSystems(connections, start, fetch, acts)
const acts = () => true
const START = { ledgerly: { customers: [{ id: 'cus-1' }], invoices: [{ id: 'inv-1', customerId: 'cus-1', total: '100.00', description: 'Lamp' }] } }
const worldsOpen = async () => ((await (await fetch(`${business.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds.length
const problem = async (work: Promise<unknown>): Promise<[string, string]> => work.then(() => ['nothing', ''], (error: { code: string; message: string }) => [error.code, error.message])
const refundsIn = (state: Json) => (state as { refunds: JsonObject[] }).refunds.length

test('each test has systems of its own, with the state that it names, and nothing of them stays', async () => {
  const [one, two] = await Promise.all([open([connection('ledgerly', 'ledgerly')], START), open([connection('ledgerly', 'ledgerly')])])
  const url = one.urls.get('ledgerly')!
  expect(url).toStartWith(`${business.url}/_worlds/`)
  const book = () => fetch(`${url}/invoices/inv-1/refund`, { method: 'POST', headers: CLERK, body: JSON.stringify({ amount: '10.00' }) })
  expect((await book()).status).toBe(200)
  const [mine, other] = [one.systems.get('ledgerly')!, two.systems.get('ledgerly')!]
  expect((await mine.state()) as JsonObject).toMatchObject({ customers: [{ id: 'cus-1' }], refunds: [{ invoiceId: 'inv-1', amount: '10.00' }] })
  expect(JSON.stringify(await other.state())).not.toContain('inv-1"')

  // a fault for one call of the package only, and work that comes later
  await mine.fault({ fault: 'late', times: 1, call: { method: 'POST', path: '/invoices/{order}/refund' }, delayMs: 60_000 })
  expect((await fetch(`${url}/invoices/inv-1`, { headers: CLERK })).status).toBe(200)
  await book()
  await mine.settle(59_000)
  expect(refundsIn(await mine.state())).toBe(1)
  await mine.settle(61_000)
  expect(refundsIn(await mine.state())).toBe(2)

  await Promise.all([one.close(), two.close()])
  expect(await worldsOpen()).toBe(0)
})

describe('several connections', () => {
  test('two that lead to one system have one state, under the name of the first', async () => {
    const both = await open([connection('ledgerly', 'ledgerly'), connection('ledgerly-reader', 'ledgerly'), connection('servicely', 'servicely', { kind: 'servicenow' })], START)
    expect([both.nameOf('ledgerly-reader'), both.nameOf('ledgerly'), both.nameOf('servicely'), both.nameOf('else')]).toEqual(['ledgerly', 'ledgerly', 'servicely', 'else'])
    expect(await both.systems.get('ledgerly-reader')!.state()).toEqual({})
    expect(both.urls.get('ledgerly-reader')).toBe(both.urls.get('ledgerly')!)
    expect(await worldsOpen()).toBe(1)
    await both.close()
    expect(await problem(open([connection('ledgerly', 'ledgerly'), connection('ledgerly-reader', 'ledgerly')], { ...START, 'ledgerly-reader': START.ledgerly }))).toEqual(['bad_test', 'The test says twice with what one system begins: "ledgerly" and "ledgerly-reader" lead to it.'])
  })

  test('one that all tests share shows nothing, and takes no start and no fault', async () => {
    const shared = await open([connection('ledgerly', 'ledgerly', { test: true })])
    const system = shared.systems.get('ledgerly')!
    expect(await system.state()).toBeNull()
    await system.settle()
    expect(shared.urls.size).toBe(0)
    expect((await problem(system.fault({ fault: 'slow', times: 1, call: null, delayMs: null })))[0]).toBe('no_own_system')
    expect((await problem(open([connection('ledgerly', 'ledgerly', { test: true })], START)))[0]).toBe('no_own_system')
  })
})

test('a worker without a system of its own is one that all tests share as soon as the package lets it act', async () => {
  const worker = connection('prices', '', { kind: 'worker', settings: { functions: {} }, test: true })
  const [acts, asks] = [() => true, (name: string) => name !== 'prices']
  expect([isShared(worker, acts), isShared(worker, asks), isShared({ ...worker, kind: 'http' }, asks), isShared(connection('prices', 'ledgerly', { kind: 'worker' }), acts)]).toEqual([true, false, true, false])
  const [some, none] = [await openSystems([worker], {}, fetch, acts), await openSystems([worker], {}, fetch, asks)]
  // null says that nobody can see what changed there. A function that is only asked changes nothing
  expect([await some.systems.get('prices')!.state(), await none.systems.get('prices')!.state()]).toEqual([null, {}])
  for (const { systems } of [some, none]) expect((await problem(systems.get('prices')!.fault({ fault: 'slow', times: 1, call: null, delayMs: null })))[0]).toBe('no_own_system')
})

test('a fault names the request that a call of the package makes', async () => {
  const seen: JsonObject[] = []
  const worlds = connection('tickets', 'servicely').test as Exclude<ConnectionSettings['test'], true | undefined>
  const spy: typeof fetch = Object.assign(
    async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('/_dev/faults')) seen.push(JSON.parse(String(init!.body)) as JsonObject)
      return fetch(url, init)
    },
    { preconnect: fetch.preconnect },
  )
  const { systems, close } = await openSystems([connection('ledgerly', 'ledgerly'), connection('tickets', 'servicely', { kind: 'servicenow', test: worlds }), connection('tools', 'servicely', { kind: 'mcp', test: worlds })], {}, spy, acts)
  const [ledgerly, tickets, tools] = [systems.get('ledgerly')!, systems.get('tickets')!, systems.get('tools')!]
  await ledgerly.fault({ fault: 'slow', times: 2, call: null, delayMs: 1500 })
  await ledgerly.fault({ fault: 'limit_429', times: 1, call: { method: 'GET', path: '/invoices/{invoiceId}' }, delayMs: 2400 })
  await tickets.fault({ fault: 'error_500', times: 1, call: { table: 'incident' }, delayMs: null })
  await tickets.fault({ fault: 'late', times: 1, call: { table: 'incident', change: {} }, delayMs: 5000 })
  await tickets.fault({ fault: 'twice', times: 1, call: { table: 'incident', change: {}, record: '${input.id}' }, delayMs: null })
  expect(seen).toEqual([
    { system: 'ledgerly', fault: 'slow', times: 2, ms: 1500 },
    { system: 'ledgerly', fault: 'limit_429', times: 1, retry_after: 2, method: 'GET', pattern: '/invoices/{invoiceId}' },
    { system: 'servicely', fault: 'error_500', times: 1, method: 'GET', pattern: '/api/now/table/incident' },
    { system: 'servicely', fault: 'late', times: 1, after_ms: 5000, method: 'POST', pattern: '/api/now/table/incident' },
    { system: 'servicely', fault: 'twice', times: 1, method: 'PATCH', pattern: '/api/now/table/incident/{record}' },
  ])
  expect(await problem(tools.fault({ fault: 'slow', times: 1, call: { tool: 'find' }, delayMs: null }))).toEqual(['bad_fault', 'The test orders "slow" for one read or action of a connection of the kind "mcp". There, only an order without "tool" is possible.'])
  expect(await problem(ledgerly.fault({ fault: 'twice', times: 1, call: null, delayMs: 5 }))).toEqual(['bad_fault', 'The test orders "twice" with a "delay", and it takes none.'])
  await close()
})

describe('a place for tests that does something else', () => {
  const place = async (answer: (request: Request) => Response, work: (url: string) => Promise<void>) => {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: answer })
    await work(`http://127.0.0.1:${server.port}/worlds`).finally(() => server.stop(true))
  }
  const at = (worlds: string, system = 'ledgerly') => open([connection('ledgerly', 'ledgerly', { test: { worlds, system, leaveOut: [] } })])

  test('is away, refuses, or answers something else', async () => {
    expect((await problem(at('http://127.0.0.1:1/worlds')))[0]).toBe('systems_away')
    await place(() => Response.json({ error: 'there are 1000 worlds already' }, { status: 409 }), async (url) => expect(await problem(at(url))).toEqual(['refused_by_systems', `${url} answers 409: there are 1000 worlds already`]))
    await place(() => new Response('<html>', { status: 502 }), async (url) => expect(await problem(at(url))).toEqual(['refused_by_systems', `${url} answers 502: <html>`]))
    for (const wrong of [new Response('hello'), Response.json({ id: 'w-1' })]) await place(() => wrong, async (url) => expect((await problem(at(url)))[0]).toBe('systems_differ'))
  })

  test('makes other systems: what it made is taken away again', async () => {
    expect(await problem(open([connection('ledgerly', 'ledgerly'), connection('stock', 'nothing')]))).toEqual(['no_such_system', `${business.url}/_dev/worlds makes no system "nothing", which the connection "stock" names. It makes ledgerly, servicely.`])
    expect(await worldsOpen()).toBe(0)
    expect((await problem(open([connection('ledgerly', 'ledgerly')], { ledgerly: { invoices: [{ id: 'inv-1', customerId: 'nobody' }] } })))[0]).toBe('refused_by_systems')
  })

  test('does not show the state of a system', async () => {
    const made = (url: string) => ({ id: 'a/b', url, urls: { ledgerly: `${url}/ledgerly` } })
    const asked: string[] = []
    await place(
      (request) => {
        asked.push(`${request.method} ${new URL(request.url).pathname}`)
        return request.method === 'POST' ? Response.json(made(new URL('/w', request.url).toString()), { status: 201 }) : Response.json({ other: {} })
      },
      async (url) => {
        const { systems, close } = await at(url)
        expect((await problem(systems.get('ledgerly')!.state()))[0]).toBe('no_state')
        await close()
        // a second time there is nothing left to take away
        await close()
      },
    )
    expect(asked).toEqual(['POST /worlds', 'GET /w/_dev/state', 'DELETE /worlds/a%2Fb'])
  })
})

test('what the settings leave out of a state', () => {
  const state: Json = { tokens: [1], invoices: [{ id: 'a', lastSeen: 1, by: { name: 'x', at: 2 } }, { id: 'b' }, 'odd'], count: 3 }
  expect(without(state, [])).toEqual(state)
  expect(without(state, ['tokens', 'invoices.lastSeen', 'invoices.by.at', 'nothing', 'count.deep'])).toEqual({ invoices: [{ id: 'a', by: { name: 'x' } }, { id: 'b' }, 'odd'], count: 3 })
  expect(without(null, ['tokens'])).toBeNull()
})
