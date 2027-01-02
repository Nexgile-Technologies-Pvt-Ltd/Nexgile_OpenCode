/** A database that hides rows from the account of a connection by a rule of its own (row security), as Supabase does it for every table: the answer says it, in every way to ask. Against a real PostgreSQL. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { DataConnection } from '@nexgile/platform-client'
import { type DataWorld, dataWorld, openShop } from './data-world.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let crm: DataConnection
beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  await shop.admin.query(`
    create schema crm;
    create table crm.cities (id int primary key); insert into crm.cities select generate_series(1, 5);
    create table crm.deals (id int primary key, region text, total int); insert into crm.deals select n, case when n % 4 = 0 then 'North' else 'South' end, 10 from generate_series(1, 40) n;
    alter table crm.deals enable row level security; create policy north on crm.deals using (region = 'North');
    create table crm.closed (id int primary key); insert into crm.closed select generate_series(1, 7); alter table crm.closed enable row level security;
    create table crm.open (id int primary key); insert into crm.open select generate_series(1, 9); alter table crm.open enable row level security; create policy everybody on crm.open using (true);
    create view crm.all_deals as select * from crm.deals; create view crm.my_deals with (security_invoker = true) as select * from crm.deals;
    grant usage on schema crm to ${shop.reader}; grant select on all tables in schema crm to ${shop.reader}; analyze;`)
  crm = await x.connected(shop.body({ name: 'CRM' }), { seen: { schemas: ['crm'], tables: [] } })
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)
beforeEach(async () => { await x.w.t.admin`delete from data_questions` })

const says = (...names: string[]) => [`The database shows this connection only some rows of ${names.join(' and ')}, by a rule of its own. There can be others, and nothing here counts them.`]
const ask = async (statement: string) => { const { answer } = await x.ask(crm.id, statement); return [Number(answer!.rows[0]![0]), answer!.notes] }

test('the number of the rows that it shows comes with a word that there can be others', async () => {
  expect(await ask('select count(*) from crm.deals')).toEqual([10, says('crm.deals')])
  // no rule for this account: no row at all, which looks like an empty table
  expect(await ask('select count(*) from crm.closed')).toEqual([0, says('crm.closed')])
  expect(await ask('select count(*) from crm.deals d cross join crm.closed c')).toEqual([0, says('crm.deals', 'crm.closed')])
  expect(await ask('select count(*) from crm.my_deals')).toEqual([10, says('crm.my_deals')])
})

test('the check keeps it with each table, and the page of the connection names them', async () => {
  const there = Object.fromEntries((await x.w.t.admin`select name, hides from data_tables where connection_id = ${crm.id} and schema_name = 'crm' order by name` as unknown as Array<{ name: string; hides: unknown }>).map(({ name, hides }) => [name, hides]))
  const some = { someRows: true, masked: [] }
  expect(there).toEqual({ all_deals: null, cities: null, closed: some, deals: some, my_deals: some, open: null })
  expect(((await x.get(crm.id)).proof as { warnings: string[] }).warnings).toEqual(['The database shows this account only some rows of crm.closed, crm.deals and crm.my_deals, by a rule of its own. A number counts only those.'])
})

test('nothing is said where it hides nothing', async () => {
  expect(await ask('select count(*) from crm.cities')).toEqual([5, []])
  // a rule that lets everything through, and a view that reads with the rights of its owner
  expect(await ask('select count(*) from crm.open')).toEqual([9, []])
  expect(await ask('select count(*) from crm.all_deals')).toEqual([40, []])
})

test('the database is asked for it once in ten minutes for each table', async () => {
  await ask('select count(*) from crm.cities')
  await shop.admin.query('alter table crm.cities enable row level security')
  try {
    expect(await ask('select count(*) from crm.cities')).toEqual([0, []])
    x.w.clock.now += 11 * 60_000
    expect(await ask('select count(*) from crm.cities')).toEqual([0, says('crm.cities')])
  } finally { await shop.admin.query('alter table crm.cities disable row level security') }
})
