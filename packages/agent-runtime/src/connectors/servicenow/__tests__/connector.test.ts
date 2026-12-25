/** The tests of every connector, against Servicely and all that can go wrong with it. */
import { afterAll, describe, expect, test } from 'bun:test'
import { DEV_SERVICELY } from '../../../../../../infra/dev/fake-business.ts'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { connectorTests, type ConnectorRig, type SystemFault } from '../../../testing/index.ts'
import { closedPort, orderFault } from '../../http/__tests__/world.ts'
import { callOf, closeServicely, connected, deskOf, done, one, openServicely, signInAs, text } from './world.ts'

afterAll(closeServicely)

const FAULTS: Record<Exclude<SystemFault, 'none' | 'not_reachable'>, JsonObject> = {
  lost_answer: { fault: 'lost_answer', times: 1000 },
  server_error: { fault: 'late', after_ms: 0, times: 1000 },
  slow: { fault: 'slow', ms: 60_000, times: 1000 },
}
const READ: JsonObject = { table: 'incident', columns: { id: 'u_invoice_no', name: 'short_description' }, where: [{ column: 'u_invoice_no', is: 'equals', value: '${input.id}' }], limit: 2 }
const CREATE: JsonObject = { table: 'incident', change: 'create', values: { u_invoice_no: '${input.id}', short_description: 'made', state: '${input.state}' } }

describe('the shared tests of connectors', () => {
  connectorTests(async (): Promise<ConnectorRig> => {
    const world = await openServicely({ incident: [{ short_description: 'Ada ✓ 你好', u_invoice_no: 'r-1', category: 'billing' }] })
    const { sign_in, secret } = signInAs('svc.agents')
    const there = world.urls.servicely
    const { connection, connector } = connected({ url: there, sign_in }, secret)
    return {
      connector,
      read: (id): ToolCall => callOf(READ, { id }, { outputSchema: one({ id: text(), name: text() }, ['id', 'name']) }),
      // the instance has no rule against a second record with the same number, and one against a state without its reasons
      write: (id): ToolCall => callOf(CREATE, { id, state: id === 'r-1' ? 6 : 1 }, { outputSchema: one({ u_invoice_no: text(), short_description: text() }, ['u_invoice_no']), attemptId: `attempt-of-${id}` }),
      recordOf: (output) => {
        const { u_invoice_no: id, ...record } = output as Record<string, never>
        return id === undefined ? record : { id }
      },
      knowsKeys: false,
      foreignOperation: { method: 'GET', path: '/incident' },
      records: async () => (world.state() as unknown as { servicely: { tables: { incident: { u_invoice_no: string }[] } } }).servicely.tables.incident.map(({ u_invoice_no }) => u_invoice_no),
      // the lists of tables and columns are asked once a day, and what was written is read again by its id
      calls: async () => world.calls.filter(({ method, path }) => path.includes('/table/incident') && !(method === 'GET' && path.includes('/table/incident/'))).length,
      async fault(kind) {
        connection.settings.url = kind === 'not_reachable' ? `http://127.0.0.1:${await closedPort()}/servicely` : there
        await orderFault(world, null)
        if (kind !== 'none' && kind !== 'not_reachable') await orderFault(world, { ...FAULTS[kind], path: '/incident' })
      },
      secret,
      close: async () => world.close(),
    }
  })
})

const ONE: JsonObject = { table: 'incident', columns: { number: 'number' }, where: [{ column: 'number', is: 'equals', value: 'INC0010001' }], limit: 1 }

test('a failure that passes is not seen by the agent: a limit of the system, a broken line, a failure of the server', async () => {
  for (const fault of [{ fault: 'limit_429', retry_after: 0 }, { fault: 'lost_answer' }, { fault: 'error_500' }] as JsonObject[]) {
    const world = await openServicely()
    await orderFault(world, { ...fault, times: 2, path: '/incident' })
    expect([fault, done(await deskOf(world).read(callOf(ONE))).output]).toEqual([fault, [{ number: 'INC0010001' }]])
    // one of the two lists of names is met by it as well
    await orderFault(world, { ...fault, times: 2, path: '/sys_dictionary' })
    expect([fault, done(await deskOf(world).read(callOf(ONE))).output]).toEqual([fault, [{ number: 'INC0010001' }]])
  }
})

test('answers of another shape are not used', async () => {
  for (const as of ['json', 'text', 'broken_json']) {
    const world = await openServicely()
    await orderFault(world, { fault: 'wrong_shape', as, times: 1000, path: '/incident' })
    expect([as, await deskOf(world).read(callOf(ONE))]).toEqual([as, expect.objectContaining({ kind: expect.stringMatching(/^(refused|not_known)$/) })])
  }
})

test('a password that is wrong', async () => {
  const world = await openServicely()
  const { connector } = connected({ url: world.urls.servicely, sign_in: signInAs('svc.agents').sign_in }, 'wrong')
  expect(await connector.read(callOf(ONE))).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
})

test('with the account of a person the instance decides what they see. A token that is over is renewed once', async () => {
  const world = await openServicely()
  const base = world.urls.servicely
  const { clientId, clientSecret, tokenPath, authorizePath } = DEV_SERVICELY.oauth
  const tokenOf = async (user: keyof typeof DEV_SERVICELY.users): Promise<string> => {
    const form = new URLSearchParams({ grant_type: 'password', client_id: clientId, client_secret: clientSecret, username: user, password: DEV_SERVICELY.users[user].password })
    return ((await (await fetch(`${base}${tokenPath}`, { method: 'POST', body: form })).json()) as { access_token: string }).access_token
  }
  const all: JsonObject = { table: 'incident', columns: { caller: 'caller_id.user_name' }, order: [{ column: 'number', direction: 'up' }], limit: 50 }
  const { connection, connector } = connected({ url: base, sign_in: { person: { authorize_url: `${base}${authorizePath}`, token_url: `${base}${tokenPath}`, client_id: clientId } } }, await tokenOf('rita.requester'))
  const readFor = async (forPerson: string | null) => connector.read(callOf(all, {}, { forPerson }))
  const callersOf = async (forPerson: string) => [...new Set((done(await readFor(forPerson)).output as Array<{ caller: string }>).map(({ caller }) => caller))]
  expect(await callersOf('rita@acme.test')).toEqual(['rita.requester'])
  let renewed = 0
  connection.secret = 'a-token-that-is-over'
  connection.renew = async () => { renewed++; return tokenOf('mia.member') }
  expect(await callersOf('mia@acme.test')).toEqual(['mia.member'])
  expect(renewed).toBeGreaterThan(0)
  // the two ways never mix
  expect(await readFor(null)).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
  expect(await deskOf(world).read(callOf(all, {}, { forPerson: 'rita@acme.test' }))).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
})
