/** The company gives the address of a pooler in front of its database: each transaction gets another connection, and what the pooler says itself has one code for everything. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createServer, type AddressInfo, type Server } from 'node:net'
import pg from 'pg'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { startTransactionPooler } from '../../../testing/transaction-pooler.ts'
import { BY_ID, SECRET, callOf, openShop, rows, type Shop } from './world.ts'

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
})
afterAll(() => shop?.close())

const read = (operation: JsonObject, input: JsonObject = {}, more: Partial<ToolCall> = {}): Promise<ToolOutcome> => shop.connector.read(callOf(operation, input, { connection: 'pooled', ...more }))
const leadTo = (port: number): void => { shop.connections.pooled = { settings: { ...shop.settings, port }, password: SECRET } }

describe('a pooler that gives each transaction another connection', () => {
  let pooler: { url: string; close(): void }
  beforeAll(async () => {
    const { host, port, database, user } = shop.settings
    pooler = await startTransactionPooler(`postgres://${user}:${SECRET}@${host}:${port}/${database}`)
    leadTo(Number(new URL(pooler.url).port))
  })
  afterAll(() => pooler?.close())

  test('of 100 reads at once for two persons, each sees the rows of its own person', async () => {
    const tickets: JsonObject = { query: "select owner as id, current_setting('app.person') as person, pg_sleep(0.01)::text as slept from shop.tickets", person: 'row_rules', limit: 40 }
    const persons = Array.from({ length: 100 }, (_, n) => (n % 3 === 0 ? 'ben@acme.test' : 'mia@acme.test'))
    const seen = await Promise.all(persons.map((forPerson) => read(tickets, {}, { forPerson, outputSchema: rows({ id: { type: 'string' }, person: { type: 'string' } }, ['id', 'person']) })))
    expect(seen.map((outcome) => (outcome.kind === 'done' ? outcome.output : outcome))).toEqual(persons.map((person) => Array(20).fill({ id: person, person })))
  }, 30_000)

  test('nothing of a read stays on the connection for the next one, and one that takes too long is ended at the database', async () => {
    expect(await read({ query: 'select pg_sleep(20)::text as id', limit: 1 }, {}, { timeoutMs: 400 })).toMatchObject({ kind: 'not_known', code: 'timeout' })
    const working = async () => (await shop.admin.query(`select query from pg_stat_activity where usename = $1 and state <> 'idle'`, [shop.reader])).rows
    for (const end = Date.now() + 5_000; (await working()).length > 0 && Date.now() < end; ) await Bun.sleep(20)
    expect(await working()).toEqual([])
    const url = new URL(pooler.url)
    const next = new pg.Client({ host: url.hostname, port: Number(url.port), database: shop.settings.database, user: shop.reader, password: SECRET })
    await next.connect()
    const { rows: found } = await next.query(`select current_setting('statement_timeout') as timeout, current_setting('transaction_read_only') as reading, coalesce(current_setting('app.person', true), '') as person`)
    await next.end()
    expect(found).toEqual([{ timeout: '0', reading: 'off', person: '' }])
  })

  test('the test of the connection and the look at its tables say what they say without it', async () => {
    const direct = await shop.connector.test!({ areaId: 'sales', connection: 'warehouse' } as never)
    const pooled = await shop.connector.test!({ areaId: 'sales', connection: 'pooled' } as never)
    const states = (report: unknown) => (report as { steps: Array<{ question: string; state: string }> }).steps.map(({ question, state }) => [question, state])
    expect(states(pooled)).toEqual(states(direct))
    expect(states(pooled)).toContainEqual(['sign_in', 'yes'])
  })
})

/** A pooler that says these words instead of letting anybody in, or at the first statement, as PgBouncer 1.22 and 1.26 do. Everything has the code 08P01. */
async function says(words: string, when: 'sign in' | 'statement' = 'sign in'): Promise<Server> {
  const message = (letter: string, body: Buffer) => Buffer.concat([Buffer.from(letter), Buffer.from(new Uint32Array([body.length + 4]).buffer).reverse(), body])
  const refusal = message('E', Buffer.from(`SFATAL\0C08P01\0M${words}\0\0`))
  const server = createServer((client) => {
    client.on('error', () => {})
    let isIn = false
    client.on('data', () => {
      if (when === 'sign in' || isIn) return void client.end(refusal)
      isIn = true
      client.write(Buffer.concat([message('R', Buffer.alloc(4)), message('Z', Buffer.from('I'))]))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  leadTo((server.address() as AddressInfo).port)
  return server
}

describe('what a pooler of PostgreSQL says itself', () => {
  const cases: Array<[string, 'sign in' | 'statement', string, string]> = [
    ['SASL authentication failed', 'sign in', 'refused no_login', 'The database did not accept the account of the connection.'],
    ['password authentication failed', 'sign in', 'refused no_login', 'The database did not accept the account of the connection.'],
    ['no such user', 'sign in', 'refused no_login', 'The database did not accept the account of the connection.'],
    ['no such database: sales', 'sign in', 'refused no_login', 'The database of the connection does not exist.'],
    ['no more connections allowed (max_client_conn)', 'sign in', 'not_sent busy', 'The database takes no new connection at the moment.'],
    ['server login has been failing, try again later (server_login_retry)', 'sign in', 'not_sent not_reachable', 'The pooler in front of the database cannot sign in at the database. Its administrator sees why in the log of the pooler.'],
    ['query_wait_timeout', 'statement', 'not_sent busy', 'The database has no free connection at the moment.'],
    ['transaction blocks not allowed in statement pooling mode', 'statement', 'refused failed', 'The pooler in front of the database gives each statement another connection, and a read needs one for all of its own. Let its administrator set "pool_mode" to "transaction" for this account.'],
  ]
  test.each(cases)('"%s"', async (words, when, code, message) => {
    const server = await says(words, when)
    try {
      const outcome = await read(BY_ID, { id: 'r-1' })
      expect(outcome.kind === 'done' ? outcome : [`${outcome.kind} ${outcome.code}`, outcome.message]).toEqual([code, message])
    } finally {
      server.close()
    }
  })
})

/** As ProxySQL 3.1 does: the account is let in, and the first statement hears what is wrong between the pooler and the server. */
test.each([
  [1045, "Access denied for user 'reader'@'10.0.0.7' (using password: YES)", 'refused no_login', 'The database did not accept the account of the connection.'],
  [1044, "Access denied for user 'reader'@'%' to database 'sales'", 'refused no_login', 'The account of the connection may not use this database.'],
  [1226, "User 'reader' has exceeded the 'max_user_connections' resource (current value: 1)", 'not_sent busy', 'The database takes no new connection at the moment.'],
  [9001, 'Max connect timeout reached while reaching hostgroup 0 after 10000ms', 'not_sent not_reachable', expect.stringMatching(/^The database could not be reached/)],
  [9002, "Can't connect to server on '10.0.0.8' (111)", 'not_sent not_reachable', expect.stringMatching(/^The database could not be reached/)],
])('a pooler of MySQL says %d at the first statement', async (number, words, code, message) => {
  const packet = (place: number, ...parts: Array<Buffer | string | number[]>) => {
    const body = Buffer.concat(parts.map((part) => Buffer.from(part as string)))
    return Buffer.concat([Buffer.from([body.length & 255, body.length >> 8, 0, place]), body])
  }
  const OK = [0, 0, 0, 2, 0, 0, 0]
  const server = createServer((client) => {
    client.on('error', () => {})
    // version 10, a number of the connection, 8 bytes to sign, what it can do, the letters, its state, how long the bytes to sign are, 12 more of them
    client.write(packet(0, [10], '8.4.0\0', [1, 0, 0, 0], '12345678', [0, 0xff, 0xf7, 45, 2, 0, 0x7f, 0, 21], Buffer.alloc(10), '123456789012\0', 'mysql_native_password\0'))
    let isIn = false
    client.on('data', (bytes: Buffer) => {
      if (!isIn) client.write(packet(bytes[3]! + 1, OK))
      // 31: the connection goes back to how it was
      else client.write(bytes[4] !== 31 ? packet(1, [0xff, number & 255, number >> 8], '#HY000', words) : packet(1, OK))
      isIn = true
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  shop.connections.pooled = { settings: { system: 'mysql', host: '127.0.0.1', port: (server.address() as AddressInfo).port, database: 'sales', user: 'reader', tls: 'off' }, password: SECRET }
  try {
    const outcome = await read(BY_ID, { id: 'r-1' })
    expect(outcome.kind === 'done' ? outcome : [`${outcome.kind} ${outcome.code}`, outcome.message]).toEqual([code, message])
  } finally {
    server.close()
  }
})
