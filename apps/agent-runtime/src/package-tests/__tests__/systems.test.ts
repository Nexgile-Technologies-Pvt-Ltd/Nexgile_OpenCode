/** The business systems of one test, with the made-up ones of `bun run agents:dev`, and with places that answer wrongly. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { DEV_LEDGERLY, DEV_SERVICELY, type FakeBusiness, startFakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import { startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import type { ConnectionSettings } from '../../connectors-part.ts'
import { isShared, openSystems, without } from '../systems.ts'

let business: FakeBusiness
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
})
afterAll(() => business.stop())

const CLERK = { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'content-type': 'application/json' }
const connection = (name: string, system: string, more: Partial<ConnectionSettings> = {}): ConnectionSettings => ({ name, kind: 'http', settings: { url: `https://${system}.example.com` }, forTests: false, secret: null, test: { worlds: `${business.url}/_dev/worlds`, system, leaveOut: [] }, ...more })
const open = (connections: ConnectionSettings[], start: Record<string, Json> = {}) => openSystems(connections, start, fetch, acts, new Map())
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

describe('the accounts of a person', () => {
  const { oauth } = DEV_SERVICELY
  const desk = (name: string, more: Partial<ConnectionSettings> = {}, tokenUrl = `https://servicely.example.com${oauth.tokenPath}`) =>
    connection(name, 'servicely', { settings: { url: 'https://servicely.example.com/', sign_in: { person: { authorize_url: 'https://servicely.example.com/a', token_url: tokenUrl, client_id: oauth.clientId } } }, ...more })

  test('one for each connection on which each person uses their own, and none for the others', async () => {
    const mine = await open([connection('ledgerly', 'ledgerly'), desk('desk'), desk('desk-too', { kind: 'servicenow' })])
    const accounts = await mine.accountsOf('mia.member')
    expect([...accounts.keys()]).toEqual(['desk', 'desk-too'])
    const { access, refresh, seconds } = accounts.get('desk')!
    expect([refresh?.startsWith('made-up-servicely-refresh-'), seconds]).toEqual([true, oauth.expiresIn - 1])
    // it is theirs, and only in the world of this test
    const seen = async (url: string) => (await fetch(`${url}/api/now/table/sys_user?sysparm_query=user_name=mia.member&sysparm_fields=mobile_phone`, { headers: { authorization: `Bearer ${access}` } })).status
    expect([await seen(mine.urls.get('desk')!), await seen(business.urls.servicely)]).toEqual([200, 401])
    await mine.close()
  })

  test('a service for tokens beside the system is not asked, so what the place gave holds until the end', async () => {
    const elsewhere = await open([desk('desk', {}, 'https://servicely.example.com.login.example.com/token')])
    expect((await elsewhere.accountsOf('mia.member')).get('desk')).toEqual({ access: expect.stringContaining('made-up-servicely-access-'), refresh: null, seconds: null })
    await elsewhere.close()
  })

  test('nobody can have one at a system that all tests share, and an unknown one is refused', async () => {
    const shared = await open([desk('desk', { test: true })])
    expect(await problem(shared.accountsOf('mia.member'))).toEqual(['no_accounts', 'The test runs for "mia.member", who needs an account at "desk". Only a system that is made for each test can give one: "test: { worlds, system }".'])
    const made = await open([desk('desk')])
    expect(await problem(made.accountsOf('nora'))).toEqual(['refused_by_systems', expect.stringMatching(/servicely has no user "nora"\. It has adam\.admin, /)])
    await made.close()
    // without one that needs an account, nothing is asked
    expect((await shared.accountsOf('nora').catch(() => null)) === null && (await (await open([connection('ledgerly', 'ledgerly', { test: true })])).accountsOf('nora')).size).toBe(0)
  })
})

test('a worker without a system of its own is one that all tests share as soon as the package lets it act, and a database is only read', async () => {
  const worker = connection('prices', '', { kind: 'worker', settings: { functions: {} }, test: true })
  const [acts, asks] = [() => true, (name: string) => name !== 'prices']
  expect([isShared(worker, acts), isShared(worker, asks), isShared({ ...worker, kind: 'http' }, asks), isShared({ ...worker, kind: 'sql' }, acts), isShared(connection('prices', 'ledgerly', { kind: 'worker' }), acts)]).toEqual([true, false, true, false, false])
  const [some, none] = [await openSystems([worker], {}, fetch, acts, new Map()), await openSystems([worker], {}, fetch, asks, new Map())]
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
  const { systems, close } = await openSystems([connection('ledgerly', 'ledgerly'), connection('tickets', 'servicely', { kind: 'servicenow', test: worlds }), connection('tools', 'servicely', { kind: 'mcp', test: worlds })], {}, spy, acts, new Map())
  const [ledgerly, tickets, tools] = [systems.get('ledgerly')!, systems.get('tickets')!, systems.get('tools')!]
  await ledgerly.fault({ fault: 'slow', times: 2, call: null, delayMs: 1500 })
  await ledgerly.fault({ fault: 'limit_429', times: 1, call: { method: 'GET', path: '/invoices/{invoiceId}' }, delayMs: 2400 })
  await tickets.fault({ fault: 'error_500', times: 1, call: { table: 'incident' }, delayMs: null })
  await tickets.fault({ fault: 'late', times: 1, call: { table: 'incident', change: {} }, delayMs: 5000 })
  await tickets.fault({ fault: 'twice', times: 1, call: { table: 'incident', change: {}, record: '${input.id}' }, delayMs: null })
  const of = { table: 'incident', record: '${input.id}' }
  await tickets.fault({ fault: 'error_500', times: 1, call: { files_in: of, limit: 5 }, delayMs: null })
  await tickets.fault({ fault: 'error_500', times: 1, call: { fetch: '${input.name}', from: of }, delayMs: null })
  await tickets.fault({ fault: 'lost_answer', times: 1, call: { put: '${input.letter}', into: of }, delayMs: null })
  await tickets.fault({ fault: 'error_500', times: 1, call: { remove_file: '${input.file}', from: of }, delayMs: null })
  expect(seen).toEqual([
    { system: 'ledgerly', fault: 'slow', times: 2, ms: 1500 },
    { system: 'ledgerly', fault: 'limit_429', times: 1, retry_after: 2, method: 'GET', pattern: '/invoices/{invoiceId}' },
    { system: 'servicely', fault: 'error_500', times: 1, method: 'GET', pattern: '/api/now/table/incident' },
    { system: 'servicely', fault: 'late', times: 1, after_ms: 5000, method: 'POST', pattern: '/api/now/table/incident' },
    { system: 'servicely', fault: 'twice', times: 1, method: 'PATCH', pattern: '/api/now/table/incident/{record}' },
    { system: 'servicely', fault: 'error_500', times: 1, method: 'GET', pattern: '/api/now/attachment' },
    { system: 'servicely', fault: 'error_500', times: 1, method: 'GET', pattern: '/api/now/attachment/{file}/file' },
    { system: 'servicely', fault: 'lost_answer', times: 1, method: 'POST', pattern: '/api/now/attachment/file' },
    { system: 'servicely', fault: 'error_500', times: 1, method: 'DELETE', pattern: '/api/now/attachment/{file}' },
  ])
  expect(await problem(tools.fault({ fault: 'slow', times: 1, call: { tool: 'find' }, delayMs: null }))).toEqual(['bad_fault', 'The test orders "slow" for one read or action of a connection of the kind "mcp". There, only an order without "tool" is possible.'])
  expect(await problem(ledgerly.fault({ fault: 'twice', times: 1, call: null, delayMs: 5 }))).toEqual(['bad_fault', 'The test orders "twice" with a "delay", and it takes none.'])
  await close()
})

describe('a system of the catalogue', () => {
  const tasks = (url: string, settings: JsonObject = { sign_in: 'key' }): ConnectionSettings => connection('to-do', 'todoist', { kind: 'app', settings: { app: 'todoist', ...settings }, test: { worlds: `${url}/_dev/worlds`, system: 'todoist', leaveOut: [] } })

  test('begins with its state, gives the access of a person, and lets one action of the package go wrong', async () => {
    const apps = await startFakeApps({ port: 0 })
    try {
      const signIn = { sign_in: { person: { client_id: 'the-app' } } }
      const made = await open([tasks(apps.url, signIn)], { 'to-do': { tasks: [{ id: 't-1', person: 'mia', title: 'Call the supplier' }] } })
      const [system, url] = [made.systems.get('to-do')!, made.urls.get('to-do')!]
      const { access } = (await made.accountsOf('mia')).get('to-do')!
      const ask = (path: string) => fetch(`${url}/api.todoist.com/api/v1${path}`, { headers: { authorization: `Bearer ${access}` } })
      await system.fault({ fault: 'error_500', times: 1, call: { action: 'read-task', version: '1' }, delayMs: null })
      expect([(await ask('/tasks/filter?query=all')).status, (await ask('/tasks/t-1')).status, (await ask('/tasks/t-1')).status]).toEqual([200, 500, 200])
      expect(await system.state()).toMatchObject({ tasks: [{ id: 't-1', content: 'Call the supplier' }] })
      await made.close()
      expect(((await (await fetch(`${apps.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds).toEqual([])
    } finally {
      await apps.stop()
    }
  })

  test('a fault for an action without a request of its own, or that nobody knows, says what is possible', async () => {
    const apps = await startFakeApps({ port: 0 })
    try {
      const { systems, close } = await open([tasks(apps.url)])
      expect(await problem(systems.get('to-do')!.fault({ fault: 'slow', times: 1, call: { action: 'fly', version: '1' }, delayMs: null }))).toEqual(['bad_fault', 'The test orders "slow" for "fly", which makes several requests in this system. There, only an order without "tool" is possible.'])
      await close()
    } finally {
      await apps.stop()
    }
  })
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
    expect(await problem(open([connection('ledgerly', 'ledgerly'), connection('stock', 'nothing')]))).toEqual(['no_such_system', `${business.url}/_dev/worlds makes no system "nothing", which the connection "stock" names. It makes ledgerly, servicely, yardly, filely.`])
    expect(await worldsOpen()).toBe(0)
    expect((await problem(open([connection('ledgerly', 'ledgerly')], { ledgerly: { invoices: [{ id: 'inv-1', customerId: 'nobody' }] } })))[0]).toBe('refused_by_systems')
  })

  test('does not give an account as a sign-in service does', async () => {
    const { settings } = connection('desk', 'ledgerly', { settings: { url: 'https://x.example.com', sign_in: { person: { authorize_url: 'https://x.example.com/a', token_url: 'https://x.example.com/t', client_id: 'c' } } } })
    for (const [answer, code] of [[{ token: 'x' }, 'systems_differ'], [{ access_token: '' }, 'systems_differ'], [{ access_token: 'x', expires_in: -1 }, 'systems_differ'], [{ access_token: 'x' }, 'nothing']] as const) {
      await place(
        (request) => (request.url.endsWith('/_dev/accounts') ? Response.json(answer) : Response.json({ id: 'w', url: new URL('/w', request.url).toString(), urls: { ledgerly: new URL('/w/l', request.url).toString() } })),
        async (worlds) => {
          const opened = await open([connection('desk', 'ledgerly', { settings, test: { worlds, system: 'ledgerly', leaveOut: [] } })])
          expect([answer, (await problem(opened.accountsOf('mia')))[0]]).toEqual([answer, code])
        },
      )
    }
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
