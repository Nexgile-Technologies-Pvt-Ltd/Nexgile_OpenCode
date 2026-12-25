/** The command `check-map` with a read from a real PostgreSQL. With an HTTP service: check-map.test.ts. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { main } from '../main.ts'

const reader = `check_map_${Bun.randomUUIDv7().slice(-10).replaceAll('-', '')}`
const password = Bun.randomUUIDv7()
const root = mkdtempSync(join(tmpdir(), 'check-map-'))
let database: TestDatabase
let admin: SQL
const write = (name: string, text: string): string => { const path = join(root, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path }

beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  admin = new SQL(database.url, { max: 1 })
  await admin.unsafe(`
    create role ${reader} login password '${password}';
    create table orders (order_no text, amount numeric(12, 2)); insert into orders values ('A-1', 120.10), ('A-2', 5000);
    grant select on orders to ${reader}`)
  const { hostname, port } = new URL(database.url)
  write('warehouse.yaml', `settings: { system: postgresql, host: ${hostname}, port: ${port}, database: ${database.name}, user: ${reader}, tls: off }\npassword: { env: WAREHOUSE }\n`)
  write('inputs.yaml', 'read/find-orders: { orderNos: [A-1, A-2] }\n')
  write('shop/agent-package.yaml', 'format: nexgile.agents/v1\nname: shop\nversion: "1.0.0"\ntitle: Shop\nowner: role:shop-lead\n')
  write('shop/connections.yaml', 'connections:\n  warehouse: { kind: sql, title: The warehouse, access: itself }\n')
  write('shop/ontology/reads/find-orders.yaml', `id: find-orders
title: Find orders by their numbers
connection: warehouse
call:
  table: orders
  columns: { orderNo: order_no, amount: amount }
  where: [{ column: order_no, is: one_of, value: "\${input.orderNos}" }]
  limit: 10
input: { type: object, properties: { orderNos: { type: array, items: { type: string } } }, required: [orderNos] }
output: { type: array, items: { type: object, properties: { orderNo: { type: string }, amount: { type: string, format: decimal } } } }
state: draft
source: { kind: code, ref: shop }
owner: role:shop-lead
`)
}, 60_000)
afterAll(async () => {
  rmSync(root, { recursive: true, force: true })
  await admin.unsafe(`drop owned by ${reader}; drop role ${reader}`)
  await admin.close()
  await database.drop()
})
async function check() {
  const [out, err]: [string[], string[]] = [[], []]
  const code = await main(['check-map', join(root, 'shop'), '--connection', `warehouse=${join(root, 'warehouse.yaml')}`, '--inputs', join(root, 'inputs.yaml')], { out: (text) => out.push(text), err: (text) => err.push(text) }, { WAREHOUSE: password })
  expect([...out, ...err].join('\n')).not.toContain(password)
  return { code, out: out.join('\n'), err: err.join('\n') }
}

test('a read from a database is tried, and afterwards no connection stays open', async () => {
  expect(await check()).toEqual({ code: 0, out: '', err: '1 entry checked: 1 passed, 0 failed, 0 not known.' })
  expect(readFileSync(join(root, 'shop/ontology/reads/find-orders.yaml'), 'utf8')).toContain('\nstate: tested\n')
  const open = async () => (await admin.unsafe(`select count(*)::int as n from pg_stat_activity where usename = '${reader}'`))[0].n as number
  // the server needs a moment to notice it
  for (let tries = 0; tries < 50 && (await open()) > 0; tries++) await Bun.sleep(100)
  expect(await open()).toBe(0)
})

test('a column that is not there is a mistake of the read', async () => {
  const path = join(root, 'shop/ontology/reads/find-orders.yaml')
  writeFileSync(path, readFileSync(path, 'utf8').replace('amount: amount }', 'amount: total }'))
  expect(await check()).toMatchObject({ code: 1, out: expect.stringMatching(/find-orders\.yaml failed Find orders by their numbers\n    answer, failed: The system refuses the call \([a-z_]+\)\./) })
})
