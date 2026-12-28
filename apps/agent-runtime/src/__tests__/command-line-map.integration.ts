/** `nexgile-agents map draft` on a real PostgreSQL. On a real SQL Server: `command-line-map.container.ts`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { connect, createServer, type AddressInfo } from 'node:net'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { installStockly, STOCKLY_OBJECTS, stocklyUrl } from '../../../../infra/dev/fake-business/stockly.ts'
import { buildMapCommand, expectNothingNew, expectSameDrafts, type MapCommand } from './map-command.ts'

let database: TestDatabase
let command: MapCommand
let reader: string
beforeAll(async () => {
  ;[database, command] = await Promise.all([createTestDatabase({ migrate: false, report: false }), buildMapCommand()])
  await installStockly(database.url)
  reader = stocklyUrl(database.url, 'reader', true)
}, 60_000)
afterAll(async () => {
  command?.remove()
  await database?.drop()
})
const draft = (url: string, ...args: string[]) => command.call(['map', 'draft', command.folder, '--from-sql', 'ORDERS', ...args], { ORDERS: url })

test('Stockly: the list, the same drafts as the Runtime makes, and the second time nothing', async () => {
  const { exit, out } = await draft(reader)
  expect([exit, out.trimEnd().split('\n').length]).toEqual([0, STOCKLY_OBJECTS.length])
  expect(out).toContain('public.payroll  3 columns, about 5 rows, no right to read it\n')
  expect(Object.keys(command.files()).filter((path) => path.startsWith('ontology/'))).toEqual([])
  expect(await expectSameDrafts(command, reader)).toBeGreaterThan(STOCKLY_OBJECTS.length)
  await expectNothingNew(command, reader)
})

test('--connection for a database: people may ask about its tables. It is remembered, and a file that a person changed is not written into', async () => {
  const some = ['--name', 'asked', '--choose', 'public.warehouses', '--choose', 'public.suppliers']
  const orders = () => Object.entries(command.files()).filter(([path]) => /objects\/(warehouse|supplier)s?(-\d)?\.yaml$/.test(path))
  const wrong = await draft(reader, ...some, '--connection', 'my warehouse')
  expect([wrong.exit, wrong.error]).toEqual([2, expect.stringContaining('--connection: ')])
  const { exit, error } = await draft(reader, ...some, '--connection', 'warehouse')
  expect([exit, error]).toEqual([0, expect.stringContaining('People may ask questions about these 2 tables over the connection "warehouse", as soon as somebody says which rows each role sees, and approves it.')])
  const asked = orders().filter(([, text]) => String(text).includes('questions:'))
  expect(asked).toHaveLength(2)
  for (const [, text] of asked) expect(String(text)).toMatch(/connection: warehouse[\s\S]*rows: \[\]/)
  const before = command.files()
  expect((await draft(reader, ...some)).error).toContain('2 as before')
  expect(command.files()).toEqual(before)
})

test('an account that may change something is told so, and a view that would write when somebody reads it writes nothing', async () => {
  const admin = new SQL(database.url, { max: 1 })
  try {
    await admin.unsafe(`create schema trap; create table trap.seen (at timestamptz);
      create function trap.note() returns integer language plpgsql volatile as $$ begin insert into trap.seen values (now()); return 1; end $$;
      create view trap.v_orders as select trap.note() as id, 'x' as state`)
    const { exit, error } = await draft(database.url, '--name', 'trap', '--choose', 'trap.seen')
    expect([exit, error]).toEqual([0, expect.stringContaining('may do more than read. Nothing was changed')])
    await draft(database.url, '--name', 'trap', '--choose', 'trap.*', '--example-values')
    expect(await admin`select count(*)::int as seen from trap.seen`).toEqual([{ seen: 0 }] as never)
  } finally {
    await admin.close()
  }
})

test('the connection breaks in the middle: nothing is written, and the command says that the database is not there', async () => {
  const { hostname, port } = new URL(database.url)
  let sent = 0
  const proxy = createServer((near) => {
    const far = connect(Number(port), hostname)
    const end = () => (near.destroy(), far.destroy())
    near.on('error', end).on('close', end).pipe(far)
    far.on('error', end).on('close', end).on('data', (part) => ((sent += part.length) > 12_000 ? end() : near.write(part)))
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  const before = command.files()
  try {
    const url = new URL(reader)
    url.port = String((proxy.address() as AddressInfo).port)
    const { exit, out, error } = await draft(url.href, '--name', 'broken', '--choose', '*')
    expect({ exit, out, error }).toEqual({ exit: 4, out: '', error: expect.stringMatching(/^Cannot reach the database: .*\. Nothing was written\.\n$/) })
    expect(sent).toBeGreaterThan(12_000)
    expect(command.files()).toEqual(before)
  } finally {
    proxy.close()
  }
})

test('more tables than a package can hold: nothing is written, and none of them is searched for a key before', async () => {
  const admin = new SQL(database.url, { max: 1 })
  try {
    await admin.unsafe(`create schema many; ${Array.from({ length: 1_002 }, (_, at) => `create table many.thing_${at} (name text, price numeric);`).join(' ')}`)
    const before = command.files()
    const { exit, out, error } = await draft(database.url, '--name', 'many', '--choose', 'many.*')
    expect({ exit, out, error }).toEqual({ exit: 1, out: '', error: expect.stringContaining('The package would have 1,002 entries of the kind "object", and 1,000 are possible. Nothing was written. Choose fewer.\n') })
    expect(command.files()).toEqual(before)
  } finally {
    await admin.unsafe('drop schema many cascade').catch(() => {})
    await admin.close()
  }
}, 30_000)

test('an account that is not there is not let in', async () => {
  const url = new URL(reader)
  url.username = `nobody_${Bun.randomUUIDv7().slice(-10)}`
  const { exit, error } = await draft(url.href)
  expect(exit).toBe(3)
  expect(error).toContain(url.username)
  expect(error).not.toContain(url.password)
})
