/** PRV-3 (#2478): after questions of every kind, nothing of a row is left on our side: no table, no log, no trace, no file holds a value that was planted in the source. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { plant, plantedIn, plantedInDatabase, plantedInFolder, shapesOf } from '../../../test/helpers/planted.ts'
import { type DataWorld, dataWorld, openShop } from './data-world.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)

test('the search finds a value in every shape and every kind of column', async () => {
  const value = plant()
  await x.w.t.admin.unsafe('create table "Planted try" (id int, a text, b jsonb, c bytea, d text[])')
  const kept = async (row: { a?: string; b?: unknown; c?: Buffer; d?: string }) => {
    await x.w.t.admin.unsafe('truncate "Planted try"')
    await x.w.t.admin`insert into "Planted try" values (1, ${row.a ?? null}, ${row.b === undefined ? null : JSON.stringify(row.b)}::text::jsonb, ${row.c ?? null}, ${row.d === undefined ? null : `{"${row.d}"}`}::text[])`
    return plantedInDatabase(x.w.t.admin, [value])
  }
  for (const { shape, text } of shapesOf(value)) expect(await kept({ a: `before ${text} after` })).toContain(`Planted try.a: ${value} ${shape}`)
  expect(await kept({ b: { rows: [[1, { name: value }]] } })).toEqual([`Planted try.b: ${value} as it is`])
  expect(await kept({ c: Buffer.from(`xx${value}`) })).toEqual([`Planted try.c: ${value} in hexadecimal`])
  expect(await kept({ c: new Bun.CryptoHasher('sha256').update(value).digest() as Buffer })).toEqual([`Planted try.c: ${value} as a plain digest (sha256)`])
  expect(await kept({ d: value })).toEqual([`Planted try.d: ${value} as it is`])
  for (const before of ['', 'a', 'ab', 'abc']) expect(await kept({ a: Buffer.from(`${before}${value}zz`).toString('base64') })).toEqual([`Planted try.a: ${value} in base64`])
  expect(await kept({ a: plant() })).toEqual([])
  await x.w.t.admin.unsafe('drop table "Planted try"')
}, 60_000)

test('the search finds a value in a file, however deep and whatever it is called', () => {
  const [value, folder] = [plant(), mkdtempSync(join(tmpdir(), 'planted-'))]
  try {
    mkdirSync(join(folder, 'a/b'), { recursive: true })
    writeFileSync(join(folder, 'a/b/core'), Buffer.concat([Buffer.from([0, 255, 200]), Buffer.from(value), Buffer.from([0])]))
    writeFileSync(join(folder, 'a/other.txt'), plant())
    expect(plantedInFolder(folder, [value])).toEqual([`${join(folder, 'a/b/core')}: ${value} as it is`])
    expect(plantedInFolder(join(folder, 'not there'), [value])).toEqual([])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('a value of a source is in the answer and nowhere else, whatever became of the question', async () => {
  const [name, mail, city, order] = [plant('Nordwerk'), plant('wanda'), plant('Lumburg'), plant('o')] as [string, string, string, string]
  await shop.admin.query(`insert into sales.customers (id, name, email, phone, city) values (9001, $1, $2, '+49 30 5559001', $3)`, [name, `${mail}@acme.test`, city])
  await shop.admin.query(`insert into sales.orders (id, customer_id, total, "order") values (9001, 9001, 4815162342.42, $1)`, [order])
  const planted = [name, mail, city, order]
  const sales = await x.connected(shop.body({ name: 'planted' }), { seen: { schemas: ['sales'], tables: [] }, hidden: [{ schema: 'sales', table: 'customers', column: 'email', shown: 'nothing' }] })

  const given = await x.ask(sales.id, 'select c.name, c.city, o."order", o.total from sales.customers c join sales.orders o on o.customer_id = c.id where c.id = 9001')
  expect(given.answer?.rows).toEqual([[name, city, order, '4815162342.42']])
  // errors of which the server says the value, in its own words
  for (const statement of ['select cast(name as int) from sales.customers where id = 9001', `select cast(city as date) from sales.customers where id = 9001`, 'select (name || city)::numeric from sales.customers where id = 9001', 'select 1 / (id - 9001) from sales.customers where id = 9001', 'select email from sales.customers where id = 9001']) {
    const no = await x.ask(sales.id, statement)
    expect([statement, no.answer, no.state === 'ok']).toEqual([statement, null, false])
    expect(plantedIn('the answer', JSON.stringify(no), planted)).toEqual([])
  }
  // what a chat asks, over the runner of a workspace, and an estimate
  const at = await x.workspace()
  const chat = await x.runner(at)('data/ask', { personId: x.P.editor.userId, connection: 'planted', id: Bun.randomUUIDv7(), sessionId: 's-1', title: 'In a chat', isEstimate: false, statement: 'select name, city from sales.customers where id = 9001' })
  expect(await chat.text()).toContain(name)
  await x.call(x.P.editor, 'POST', `${x.at(sales.id)}/estimates`, { statement: 'select name from sales.customers where id = 9001' }, 200)
  // somebody else, a pause in the middle, and a source that is gone
  await x.ask(sales.id, 'select max(name), max(city) from sales.customers where id = 9001', x.P.admin)
  await x.change(sales.id, { isPaused: true })
  await x.ask(sales.id, 'select name from sales.customers where id = 9001')
  await x.call(x.P.admin, 'DELETE', x.at(sales.id), undefined, 200)

  expect(await plantedInDatabase(x.w.t.admin, planted)).toEqual([])
  expect(plantedIn('logs', [...x.w.logs(), ...x.api.logs()].map((line) => JSON.stringify(line)).join('\n'), planted)).toEqual([])
  const traces = process.env.NEXGILE_TRACE_CAPTURE_FILE
  if (traces) expect(plantedIn('traces', readFileSync(traces, 'utf8'), planted)).toEqual([])
  const logs = process.env.NEXGILE_LOG_CAPTURE_FILE
  if (logs) expect(plantedIn('log lines', readFileSync(logs, 'utf8'), planted)).toEqual([])
}, 120_000)
