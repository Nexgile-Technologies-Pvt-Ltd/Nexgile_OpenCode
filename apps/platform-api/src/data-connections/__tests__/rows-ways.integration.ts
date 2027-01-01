/** ACR-5 (#2460): every way around the rule on a real PostgreSQL (the other kinds of database: systems-tests.ts), and how much longer a question takes with it. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type DataWorld, dataWorld, openShop } from './data-world.ts'
import { rowsAreTheirs } from './systems-tests.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
const q = (name: string) => `"${name}"`
const t = (table: string) => table.split('.').map(q).join('.')

beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  await shop.admin.query('delete from sales.orders where id > 6')
}, 60_000)
afterAll(async () => { await x?.close(); await shop?.close() }, 60_000)

test('gives each person only their rows, whatever way they ask', async () => {
  const sales = await x.connected(shop.body())
  const run = async (sql: string) => (await shop.admin.query(sql)).rows as Array<Record<string, unknown>>
  const grant = (table: string) => run(`grant select on ${t(table)} to ${shop.reader}`)
  await rowsAreTheirs({ x, sales }, { t, q, types: { text: 'text', int: 'int', amount: 'numeric(38, 2)' } as never, run, grant }, async (name, columns, rows) => {
    await run(`create table ${t(`sales.${name}`)} (${columns.map(([column, type]) => `${q(column)} ${type}`).join(', ')}); insert into ${t(`sales.${name}`)} values ${rows.map((row) => `(${row})`).join(', ')}`)
    await grant(`sales.${name}`)
  }, (name) => name)
}, 60_000)

test('a question takes less than 30 ms longer with a rule, for 95 of 100', async () => {
  await shop.admin.query(`create table sales.mine (id int primary key, owner text, amount int); insert into sales.mine select n, case when n % 10 = 0 then '${x.P.editor.email}' else 'someone@acme.test' end, n from generate_series(1, 20000) n;
    create table sales.free as select * from sales.mine; grant select on sales.mine, sales.free to ${shop.reader}; analyze sales.mine; analyze sales.free`)
  const { id } = await x.connected(shop.body())
  await x.change(id, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'mine', sees: 'own', column: 'owner', is: 'address', field: null }, { schema: 'sales', name: 'free', sees: 'all', column: null, is: null, field: null }] } })
  const took: Record<'mine' | 'free', number[]> = { mine: [], free: [] }
  for (let round = 0; round < 110; round++) {
    for (const table of ['mine', 'free'] as const) {
      const from = performance.now()
      const { state, answer } = await x.ask(id, `select count(*) from ${table} where amount > ${round}`)
      if (round >= 10) took[table].push(performance.now() - from)
      expect([state, Number(answer!.rows[0]![0])]).toEqual(['ok', table === 'free' ? 20_000 - round : 2_000 - Math.floor(round / 10)])
    }
  }
  const at95 = (all: number[]) => all.sort((a, b) => a - b)[94]!
  console.log(`a question at p95: ${at95(took.free).toFixed(1)} ms without a rule, ${at95(took.mine).toFixed(1)} ms with one; in the middle ${took.free[50]!.toFixed(1)} and ${took.mine[50]!.toFixed(1)} ms`)
  expect(at95(took.mine) - at95(took.free)).toBeLessThan(30)
}, 60_000)
