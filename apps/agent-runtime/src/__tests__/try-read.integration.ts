/** The command `try-read` on a real PostgreSQL. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { startWarehouses, SYSTEM_NAMES, type Warehouses } from '../../../../infra/dev/fake-warehouses/world.ts'
import { main } from '../main.ts'

const reader = `try_read_${Bun.randomUUIDv7().slice(-10).replaceAll('-', '')}`
const password = Bun.randomUUIDv7()
let database: TestDatabase
let admin: SQL
let folder: string

beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  admin = new SQL(database.url, { max: 1 })
  await admin.unsafe(`
    create role ${reader} login password '${password}';
    create table orders (order_no text, amount numeric(12, 2), buyer text); insert into orders values ('A-1', 120.10, 'mia@acme.test'), ('A-2', 5000, 'ben@acme.test'), ('A-3', 'NaN', 'ben@acme.test');
    grant select on orders to ${reader}`)
}, 60_000)
afterAll(async () => {
  await admin.unsafe(`drop owned by ${reader}; drop role ${reader}`)
  await admin.close()
  await database.drop()
})
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'try-read-'))
  write('warehouse.yaml', connection())
  write('order.yaml', read())
})

const write = (name: string, text: string): void => writeFileSync(join(folder, name), text)
const connection = (more = '', place = '{ env: WAREHOUSE }', user = reader): string => {
  const { hostname, port } = new URL(database.url)
  return `settings: { system: postgresql, host: ${hostname}, port: ${port}, database: ${database.name}, user: ${user}, tls: off${more} }\npassword: ${place}\n`
}
const read = (person = ''): string => `id: order
title: One order
connection: warehouse
call:
  table: orders
  columns: { orderNo: order_no, amount: amount }
  where: [{ column: order_no, is: one_of, value: "\${input.orderNos}" }]
  order: [{ column: order_no, direction: up }]
  limit: 2${person}
input: { type: object, properties: { orderNos: { type: array, items: { type: string } } }, required: [orderNos] }
output: { type: array, items: { type: object, properties: { orderNo: { type: string }, amount: { type: string, format: decimal } } } }
state: tested
source: { kind: code, ref: shop }
owner: role:shop-lead
valid: { from: 2027-01-01, until: 2027-12-31 }
`
async function run(...args: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(['try-read', ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, { WAREHOUSE: password })
  expect([...out, ...err].join('\n')).not.toContain(password)
  return { code, out: out.join('\n'), err: err.join('\n') }
}
const at = (name: string): string => join(folder, name)

test('without a read, it says what the account may do', async () => {
  expect(await run('--connection', at('warehouse.yaml'))).toEqual({ code: 0, out: '', err: expect.stringMatching(/^Connected: PostgreSQL 1\d.*\nyes The server answers in \d+ ms\.\n- {3}The connection is not encrypted .*\nyes The server takes the account\.\nyes It can read .*\nyes It can only read\. The server refused to make a table\.$/) })
  await admin.unsafe(`grant update on orders to ${reader}`)
  // a new connection with it is not kept, and one of before goes on: its transactions can only read
  expect(await run('--connection', at('warehouse.yaml'))).toEqual({ code: 1, out: '', err: expect.stringMatching(/\nNO {2}The account can change something \(.*public\.orders.*\)\. Make an account that can only read: create role .* \(too_many_rights\)$/) })
  expect(await run('--connection', at('warehouse.yaml'), '--read', at('order.yaml'), '--input', '{"orderNos":["A-1"]}')).toMatchObject({ code: 0, err: expect.stringContaining('The account can change data, for example in public.orders') })
  await admin.unsafe(`revoke update on orders from ${reader}`)
})

test('a read of a package prints its rows, when they were read, and what is left out', async () => {
  const two = await run('--connection', at('warehouse.yaml'), '--read', at('order.yaml'), '--input', '{"orderNos":["A-1","A-2","A-3"]}')
  expect(two.code).toBe(0)
  expect(JSON.parse(two.out)).toEqual([{ orderNo: 'A-1', amount: '120.10' }, { orderNo: 'A-2', amount: '5000.00' }])
  expect(two.err).toMatch(/\n2 rows, read at 20\d\d-.*Z\. There are more\.$/)
  const lost = await run('--connection', at('warehouse.yaml'), '--read', at('order.yaml'), '--input', '{"orderNos":["A-3"]}')
  expect(JSON.parse(lost.out)).toEqual([{ orderNo: 'A-3' }])
  expect(lost.err).toContain('\nNote: In one row "amount" is no number')
  expect(await run('--connection', at('warehouse.yaml'), '--read', at('order.yaml'), '--input', '{"orderNos":[]}')).toMatchObject({ code: 0, out: '[]', err: expect.stringContaining('0 rows') })
})

test('in the name of a person, only with a read that says what limits it', async () => {
  const of = () => run('--connection', at('warehouse.yaml'), '--read', at('order.yaml'), '--input', '{"orderNos":["A-1","A-2"]}', '--for', 'mia@acme.test')
  expect(await of()).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(no_person_rule)') })
  write('order.yaml', read('\n  person: { column: buyer }'))
  const mine = await of()
  expect(JSON.parse(mine.out)).toEqual([{ orderNo: 'A-1', amount: '120.10' }])
})

test('what the database refuses ends with 1', async () => {
  write('warehouse.yaml', connection().replace(`database: ${database.name}`, 'database: nothing_here'))
  expect(await run('--connection', at('warehouse.yaml'))).toMatchObject({ code: 1, err: expect.stringContaining('(no_login)') })
  const owner = new URL(database.url)
  write('password', `${owner.password}\n`)
  if (owner.password !== '') {
    write('warehouse.yaml', connection('', `{ file: ${at('password')} }`, owner.username))
    expect(await run('--connection', at('warehouse.yaml'))).toMatchObject({ code: 1, err: expect.stringContaining('superuser') })
  }
})

test('the password can come from a file with a line feed at its end', async () => {
  write('password', `${password}\n`)
  write('warehouse.yaml', connection('', `{ file: ${at('password')} }`))
  expect((await run('--connection', at('warehouse.yaml'))).code).toBe(0)
})

test('a wrong file or argument ends with 2, and says what to repair', async () => {
  const wrong = async (...args: string[]) => {
    const { code, out, err } = await run(...args)
    expect({ code, out }).toEqual({ code: 2, out: '' })
    return err
  }
  const [warehouse, order] = [at('warehouse.yaml'), at('order.yaml')]
  expect(await wrong()).toStartWith('Usage: try-read')
  expect(await wrong('--connection', warehouse, '--input', '{}')).toStartWith('Usage: try-read')
  expect(await wrong('--conection', warehouse)).toStartWith('There is no option --conection. Did you mean --connection?\nUsage: try-read')
  expect(await wrong('--connection', at('nothing.yaml'))).toContain('cannot be read')
  expect(await wrong('--connection', warehouse, '--read', order, '--input', '{')).toContain('no JSON')
  expect(await wrong('--connection', warehouse, '--read', order, '--input', '{"orderNos":"A-1"}')).toContain('orderNos')
  expect(await wrong('--connection', warehouse, '--read', warehouse)).toContain('is no read of a package')
  write('order.yaml', read().replace('input.orderNos', 'input.orderNumbers'))
  expect(await wrong('--connection', warehouse, '--read', order, '--input', '{"orderNos":[]}')).toContain('orderNumbers')
  expect(await wrong('--connection', warehouse, '--read', join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/figures/ontology/reads/ask-figures.yaml'))).toContain('answers questions')
  write('order.yaml', read().replace(/call:[\s\S]*?limit: 2/, 'call: { method: GET, path: /orders }'))
  expect(await wrong('--connection', warehouse, '--read', order, '--input', '{"orderNos":[]}')).toContain('does not read from a database')
  // somebody writes the password into the file: it is not repeated
  write('warehouse.yaml', connection('', password))
  expect(await wrong('--connection', warehouse)).toContain('password: { env: NAME }')
  write('warehouse.yaml', connection('', '{ env: NOT_SET }'))
  expect(await wrong('--connection', warehouse)).toContain('NOT_SET')
  write('warehouse.yaml', connection(', port: 99999999'))
  expect(await wrong('--connection', warehouse)).toContain('warehouse.yaml')
})

describe('a warehouse', () => {
  let warehouses: Warehouses
  beforeAll(async () => { warehouses = await startWarehouses({ url: process.env.TEST_DATABASE_URL! }) }, 60_000)
  afterAll(() => warehouses?.close())
  const file = (system: (typeof SYSTEM_NAMES)[number], more: object = {}): void => {
    const { settings, secret } = warehouses[system].reads
    // each of the four signs in with one part, which stands in the file as it is
    write('secret', Object.values(secret)[0]!)
    write('house.yaml', Bun.YAML.stringify({ settings: { ...settings, ...more }, password: { file: at('secret') } }))
    write('open.yaml', read().replace('table: orders', 'table: shop.orders').replace(/where: .*/, 'where: [{ column: country, is: equals, value: "${input.country}" }, { column: is_open, is: equals, value: true }]').replace(/input: .*/, 'input: { type: object, properties: { country: { type: string } }, required: [country] }'))
  }

  test.each(SYSTEM_NAMES.map((name) => [name]))('%s: the rows, and what they took of what costs money', async (system) => {
    file(system)
    const { code, out, err } = await run('--connection', at('house.yaml'), '--read', at('open.yaml'), '--input', '{"country":"DE"}')
    expect([code, (JSON.parse(out) as unknown[]).length]).toEqual([0, 2])
    expect(err).toMatch(system === 'snowflake' || system === 'bigquery' ? /\nSaid before: [\d,]+ bytes\. Read: [\d,]+ bytes\. Time: \d+\.\d s\./ : /\nSaid before: unknown\. Read: [\d,]+ bytes\. Time: \d+\.\d s\./)
  }, 60_000)

  test('one that sleeps wakes up for it', async () => {
    file('snowflake')
    warehouses.snowflake.sleep(12_000)
    expect(await run('--connection', at('house.yaml'), '--read', at('open.yaml'), '--input', '{"country":"FR"}')).toMatchObject({ code: 0, err: expect.stringMatching(/Time: 1\d\.\d s\./) })
  }, 60_000)

  test('DynamoDB: a read without a key says which keys there are, and one that may read the whole table says what it took', async () => {
    const { settings, secret } = warehouses.dynamodb.reads
    write('secret', JSON.stringify(secret))
    write('house.yaml', Bun.YAML.stringify({ settings, password: { file: at('secret') } }))
    const open = (more = '') => write('open.yaml', read(more).replace(/where: .*/, 'where: [{ column: country, is: equals, value: DE }, { column: is_open, is: equals, value: true }]').replace(/input: .*/, 'input: { type: object, properties: {} }'))
    open()
    const without = await run('--connection', at('house.yaml'), '--read', at('open.yaml'), '--input', '{}')
    expect([without.code, without.out]).toEqual([1, ''])
    for (const word of ['"order_no"', 'index by_customer', 'whole_table: true']) expect(without.err).toContain(word)
    open('\n  whole_table: true')
    const { code, out, err } = await run('--connection', at('house.yaml'), '--read', at('open.yaml'), '--input', '{}')
    expect([code, JSON.parse(out)]).toEqual([0, [{ orderNo: 'A-1000', amount: '10' }, { orderNo: 'A-1012', amount: '464.92' }]])
    expect(err).toMatch(/Read: [\d,]+ bytes\. Time: \d+\.\d s\./)
  }, 60_000)
})
