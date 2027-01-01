/** DRF-2 (#2447): the numbers of the procedures of a real SQL Server, where most of them are: `bun run test:databases sqlserver`. None of them is run, and one whose text the account may not read is not there. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { openSqlServerShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/sqlserver-world.ts'
import { startSqlServer } from '../../../../../../packages/agent-runtime/src/testing/sqlserver.ts'
import { type AnyShop, bodyOf } from '../../../data-connections/__tests__/systems-tests.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { type DraftWorld, draftWorld } from './draft-world.ts'
import { LAST, orders } from './numbers-world.ts'

const ROUTINES = [
  `create procedure sales.usp_MonthlySales @from date, @to date, @country nvarchar(2) = null as
   begin
     set nocount on;
     declare @rows int;
     select o.id, o.net, o.cost into #real from sales.sales_orders o with (nolock) where o.state <> N'cancelled' and o.ordered_on between @from and @to and (@country is null or o.customer like @country + N'%');
     insert into sales.report_calls (rows_read) select count(*) from #real;
     select sum(net) as net_eur, sum(net - cost) as margin_eur, count(*) as orders from #real;
   end`,
  `create function sales.ufn_Open(@day date) returns int as begin declare @n int; select @n = count(*) from sales.sales_orders where state = N'open'; return @n end`,
  `create procedure sales.usp_Secret with encryption as select count(distinct customer) as buyers from sales.sales_orders`,
]
let w: DraftWorld
let machine: Awaited<ReturnType<typeof startSqlServer>>
let shop: AnyShop & { reader: string }
beforeAll(async () => {
  machine = await startSqlServer()
  shop = (await openSqlServerShop(machine)) as unknown as typeof shop
  await shop.run('create schema sales')
  await shop.run('create table sales.sales_orders (id nvarchar(20) primary key, customer nvarchar(20), net decimal(12, 2), cost decimal(12, 2), state nvarchar(20), ordered_on date)')
  await shop.run('create table sales.report_calls (rows_read int)')
  const lines = orders.map(({ id, customer, net, cost, state, ordered_on }) => `(N'${id}', N'${customer}', ${net / 100}, ${cost / 100}, N'${state}', '${ordered_on}')`)
  for (let at = 0; at < lines.length; at += 500) await shop.run(`insert into sales.sales_orders values ${lines.slice(at, at + 500).join(', ')}`)
  for (const routine of ROUTINES) await shop.run(routine)
  await shop.run(`grant select on sales.sales_orders to ${shop.reader}`)
  w = await draftWorld()
  await w.x.connected(bodyOf(shop.connections.warehouse!, 'Old shop'))
  await takeInWhatIsNew(sourcesEnv(w.x.w.deps))
}, 300_000)
afterAll(async () => { await w?.close(); await shop?.close(); await machine?.stop() }, 60_000)

const drafted = async () => { await w.empty(); const { id } = await w.start({ sources: ['old-shop'] }); await w.work(id); return w.get(id) }

test('the account that may only read the tables sees the text of no procedure, and the draft goes on without', async () => {
  const run = await drafted()
  expect([run.why, run.numbers.filter(({ places }) => places.some(({ kind }) => kind === 'procedure'))]).toEqual([null, []])
}, 120_000)

test('each number of a procedure is there as it counts it, with a value of its own, once the account may read how it is made', async () => {
  await shop.run(`grant view definition on schema::sales to ${shop.reader}`)
  const run = await drafted()
  const sold = orders.filter(({ state, ordered_on }) => state !== 'cancelled' && ordered_on >= LAST.from && ordered_on <= LAST.to)
  const euros = (of: (one: (typeof orders)[number]) => number) => String(sold.reduce((sum, one) => sum + of(one), 0) / 100)
  expect(run.numbers.map(({ title, formula, where, day, notTried, tried, places }) => ({ title, formula, where, day, notTried, value: tried?.value, places: places.map(({ name }) => name) })).toSorted((a, b) => (a.title < b.title ? -1 : 1))).toEqual([
    { title: 'Margin', formula: 'sum(net - cost)', where: 'state != "cancelled" and not is_missing(state)', day: 'ordered_on', notTried: 'never_run', value: euros(({ net, cost }) => net - cost), places: ['sales.usp_MonthlySales'] },
    { title: 'Net', formula: 'sum(net)', where: 'state != "cancelled" and not is_missing(state)', day: 'ordered_on', notTried: 'never_run', value: euros(({ net }) => net), places: ['sales.usp_MonthlySales'] },
    { title: 'Open', formula: 'count()', where: 'state == "open"', day: null, notTried: 'never_run', value: String(orders.filter(({ state }) => state === 'open').length), places: ['sales.ufn_Open'] },
    { title: 'Orders', formula: 'count()', where: 'state != "cancelled" and not is_missing(state)', day: 'ordered_on', notTried: 'never_run', value: String(sold.length), places: ['sales.usp_MonthlySales', 'sales.usp_MonthlySales'] },
  ])
}, 120_000)
