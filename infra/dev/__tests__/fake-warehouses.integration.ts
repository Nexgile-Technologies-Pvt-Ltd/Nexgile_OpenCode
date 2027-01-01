/**
 * The program of the made-up warehouses and the shop in them (DAT-2). What each warehouse refuses is tested beside the clients that ask it
 * (`packages/agent-runtime/src/connectors/sql/__tests__`). It needs `TEST_DATABASE_URL`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { keptIn, parseArgs, startFakeWarehouses } from '../fake-warehouses.ts'
import { startSnowflake } from '../fake-warehouses/snowflake.ts'
import { dropLeftStores } from '../fake-warehouses/store.ts'
import { MADE_UP_NAMES, newKept, ORDERS, SYSTEM_NAMES } from '../fake-warehouses/world.ts'

setDefaultTimeout(60_000)
const database = process.env.TEST_DATABASE_URL!
const kept = newKept()
let fake: Awaited<ReturnType<typeof startFakeWarehouses>>
beforeAll(async () => { fake = await startFakeWarehouses({ database, kept }) })
afterAll(() => fake?.close())

const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) => {
  const response = await fetch(`${fake.url}${path}`, { method, headers, ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
  return { status: response.status, text: await response.text() }
}
const json = async (method: string, path: string, body?: unknown) => {
  const { status, text } = await call(method, path, body)
  return { status, ...(JSON.parse(text) as Record<string, any>) }
}
const total = ORDERS.reduce((sum, { amount }) => sum + Math.round(amount * 100), 0) / 100

test('each warehouse has the same shop', async () => {
  for (const system of SYSTEM_NAMES) {
    const [row] = (await fake.warehouses[system].run('select count(*) as n, sum(amount) as total from shop.orders where is_open = true')) as Array<Record<string, unknown>>
    const open = ORDERS.filter(({ is_open }) => is_open)
    expect([system, ...Object.values(row!).map(Number)]).toEqual([system, open.length, Math.round(open.reduce((sum, { amount }) => sum + amount * 100, 0)) / 100])
  }
  const { Items, Count } = (await fake.warehouses.dynamodb.run('Scan {"TableName":"orders"}')) as { Items: Array<Record<string, Record<string, any>>>; Count: number }
  expect([Count, Math.round(Items.reduce((sum, { amount }) => sum + Number(amount!.N) * 100, 0)) / 100]).toEqual([ORDERS.length, total])
  const [order] = Items.filter(({ order_no }) => order_no!.S === 'A-1010')
  expect(order).toEqual({ order_no: { S: 'A-1010' }, customer_no: { S: 'C-3' }, country: { S: 'CH' }, amount: { N: '389.1' }, is_open: { BOOL: false }, placed_at: { S: '2026-11-03T22:00:00Z' }, details: { M: { gift: { BOOL: true }, items: { N: '1' } } } })
  expect(total).toBe(54_077.4)
})

describe('the address for developers', () => {
  test('says what to type, for a person as a page and for a program as JSON', async () => {
    const { warehouses } = await json('GET', '/_dev')
    expect(warehouses.map(({ title }: { title: string }) => title)).toEqual(['Snowflake', 'Databricks', 'BigQuery', 'Redshift', 'DynamoDB'])
    expect(warehouses[0].reads).toMatchObject({ settings: { system: 'snowflake', user: 'NEXGILE_READS' }, secret: { private_key: kept.key.secret } })
    const page = await call('GET', '/_dev', undefined, { accept: 'text/html' })
    for (const part of ['<h2>Snowflake</h2>', '<h2>Redshift</h2>', '<h2>DynamoDB</h2>', kept.secrets.reads, 'NEXGILE_WRITES', 'AKIANEXGILEREADS']) expect(page.text).toContain(part)
  })
  test('orders a fault of one warehouse and takes it back', async () => {
    const asked = () => fetch(`http://127.0.0.1:${fake.warehouses.databricks.reads.settings.port}/oidc/v1/token`, { method: 'POST' }).then(({ status }) => status)
    expect(await json('POST', '/_dev/faults', { system: 'databricks', fault: 'unavailable', times: 2 })).toEqual({ status: 200, ordered: true })
    expect([await asked(), (await fetch(`http://127.0.0.1:${fake.warehouses.snowflake.reads.settings.port}/api/v2/statements`, { method: 'POST' })).status]).toEqual([503, 401])
    expect(await json('DELETE', '/_dev/faults')).toEqual({ status: 200, ordered: false })
    expect(await asked()).toBeLessThan(500)
  })
  test('says what was asked, of all or of one', async () => {
    expect(await json('GET', '/_dev/questions')).toEqual({ status: 200, questions: [] })
    // nobody signed it
    await fetch(`http://127.0.0.1:${fake.warehouses.dynamodb.reads.settings.port}/`, { method: 'POST', headers: { 'content-type': 'application/x-amz-json-1.0', 'x-amz-target': 'DynamoDB_20120810.ListTables' }, body: '{}' })
    expect(await json('GET', '/_dev/questions?system=dynamodb')).toEqual({ status: 200, questions: [] })
    expect(await json('POST', '/_dev/sleep', { system: 'snowflake', seconds: 20 })).toEqual({ status: 200, sleeps: true })
    expect(fake.warehouses.fakes.snowflake.warehouse('ASKS')).toMatchObject({ state: 'SUSPENDED', wakesInMs: 20_000 })
    expect((await json('GET', '/_dev/questions?system=oracle')).status).toBe(400)
  })
  test('refuses what makes no sense, and an order from a page of another address', async () => {
    for (const body of ['x', '[]', 'null', { system: 'oracle', fault: 'broken' }, { system: 'redshift', fault: 'later' }, { system: 'redshift', fault: 'broken', times: -1 }, { system: 'redshift', fault: 'broken', path: 3 }]) expect([body, (await call('POST', '/_dev/faults', body)).status]).toEqual([body, 400])
    expect((await call('POST', '/_dev/sleep', { system: 'redshift', seconds: 1e9 })).status).toBe(400)
    expect((await call('POST', '/_dev/faults', { system: 'redshift', fault: 'broken' }, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await call('POST', '/_dev/faults', 'x'.repeat(70_000))).status).toBe(413)
    expect((await call('GET', '/')).status).toBe(404)
  })
})

test('its keys are the same after a new start, and nobody else on the machine can read them', () => {
  const folder = mkdtempSync(join(tmpdir(), 'warehouses-'))
  try {
    const file = join(folder, 'keys.json')
    const first = keptIn(file)
    expect(keptIn(file)).toEqual(first)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(first)
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('what a killed program left behind is gone after the next start, and what another one uses stays', async () => {
  const admin = new pg.Client({ connectionString: database })
  await admin.connect()
  const name = `fake_warehouse_${crypto.randomUUID().slice(0, 8)}`
  const names = async () => (await admin.query<{ name: string }>("select datname as name from pg_database where datname like 'fake%'")).rows.map((row) => row.name)
  try {
    await admin.query(`create database ${name}`)
    await admin.query(`create role ${name.replace('warehouse_', '')}_a`)
    const before = await names()
    await dropLeftStores(database)
    const after = await names()
    expect(after).not.toContain(name)
    expect((await admin.query('select 1 from pg_roles where rolname = $1', [`${name.replace('warehouse_', '')}_a`])).rowCount).toBe(0)
    // the four of this test that keep their rows there have lines to them
    expect(before.length).toBeGreaterThanOrEqual(5)
    for (const system of SYSTEM_NAMES) expect(await fake.warehouses[system].run('select 1 as one')).toHaveLength(1)
  } finally {
    await admin.end()
  }
})

test('a port that is taken is said at once, and does not wait for ever', async () => {
  const taken = createServer().listen(0, '127.0.0.1')
  await new Promise((resolve) => taken.once('listening', resolve))
  const { port } = taken.address() as AddressInfo
  try { await expect(startSnowflake({ url: database, port })).rejects.toThrow(/in use/i) } finally { taken.close() }
})

test('it takes only a PostgreSQL of this machine', () => {
  expect(parseArgs(['--database', 'postgres://postgres@127.0.0.1:5443/postgres'], {})).toEqual({ port: 4160, database: 'postgres://postgres@127.0.0.1:5443/postgres', keep: null })
  expect(parseArgs(['--database', 'postgres://x@localhost/y', '--port', '4260', '--keep', '/tmp/k'], {})).toMatchObject({ port: 4260, keep: '/tmp/k' })
  for (const wrong of [[], ['--database', 'postgres://x@db.example.com/y'], ['--database', 'x'], ['--database', 'postgres://x@localhost/y', '--port', '65535'], ['--host', '0.0.0.0']]) expect(() => parseArgs(wrong, {})).toThrow()
})
