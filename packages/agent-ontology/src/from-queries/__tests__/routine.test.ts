/** Procedures and functions of a database: what they count, read out of their text. */
import { describe, expect, test } from 'bun:test'
import { Parser } from '@guanmingchiu/sqlparser-ts'
import { countedIn, numbersIn, type RoutineSystem } from '../index.ts'
import { inWords, tablesOf } from './shop.ts'

const DIALECT = { postgresql: 'postgresql', sqlserver: 'mssql' } as const
function saidIn(system: RoutineSystem, text: string, parameters: Record<string, string> = {}): (Record<string, string> | string)[] {
  const parse = (query: string): unknown => { try { return (JSON.parse(Parser.parseToJson(query, DIALECT[system])) as unknown[])[0] } catch { return null } }
  return countedIn({ system, text, parameters: Object.entries(parameters).map(([name, type]) => ({ name, type })) }, parse).map((query) => {
    const { refused, columns } = numbersIn(query, tablesOf({}, DIALECT[system]))
    const why = ({ code, name }: { code: string; name?: string }) => `no: ${code}${name === undefined ? '' : ` (${name})`}`
    return refused ? why(refused) : Object.fromEntries(columns.map((one) => [one.name, one.is === 'number' ? inWords(one.number) : one.is === 'left' ? why(one.why) : one.is]))
  })
}
const SINCE = 'from 1801-02-03 to 1801-02-03'

describe('SQL Server', () => {
  test('a report with two days to choose, without a semicolon anywhere', () => {
    expect(saidIn('sqlserver', `
      create procedure [dbo].[usp_sales] @from date, @to date = null, @customer nvarchar(10) = null as
      begin
        set nocount on
        -- cancelled ones do not count; "select 1" is no query here
        if @to is null set @to = getdate()
        select o.channel, sum(o.amount) as turnover, count(*) as orders
        from orders o with (nolock)
        where o.ordered_on between @from and @to and o.state <> 'cancelled' and (@customer is null or o.customer = @customer)
        group by o.channel
        order by case when o.channel = 'web' then 1 else 2 end
        return 0
      end`, { '@from': 'date', '@to': 'date', '@customer': 'nvarchar' })).toEqual([{
      channel: 'group', turnover: `sum(orders.amount) | where orders.state != "cancelled" | by orders.ordered_on | ${SINCE} | for each channel`, orders: `count() | where orders.state != "cancelled" | by orders.ordered_on | ${SINCE} | for each channel`,
    }])
  })
  test('tables that live only inside of it, and variables that take a value', () => {
    expect(saidIn('sqlserver', `
      create procedure usp_margin as
      declare @cost decimal(18, 2), @since date = dateadd(month, -1, getdate()), @n int
      create table #o (id int, amount decimal(18, 2))
      insert into #o (id, worth) select id, amount from orders where state <> 'cancelled'
      select order_id, sum(pieces) as pieces into #l from lines group by order_id
      select @cost = sum(l.pieces * p.cost), @n = count(*) from lines l join products p on p.id = l.product
      set @n = (select count(*) from orders where ordered_on >= @since)
      select sum(worth) as worth from #o
      select sum(pieces) as pieces from #l`)).toEqual([
      { cost: 'sum(lines.pieces * products.cost)', n: 'no: twice (n)' }, { n: 'no: twice (n)' }, { worth: 'sum(orders.amount) | where orders.state != "cancelled"' }, { pieces: 'sum(lines.pieces)' },
    ])
  })
  test('what it changes inside or asks for with a value of each call is not clear', () => {
    expect(saidIn('sqlserver', `create procedure p @customer int, @days int as
      select id, amount into #t from orders
      update #t set amount = 0 where id = 3
      select sum(amount) as worth from #t
      select count(*) as open_ones from orders where customer = @customer
      select count(*) as late from orders where datediff(day, promised_on, shipped_on) > @days`, { '@customer': 'int', '@days': 'int' })).toEqual(['no: changed_table (#t)', 'no: parameter (@customer)', 'no: parameter (@days)'])
  })
  test('one that writes: what it puts into a report counts, and what it looks up on the way does not', () => {
    const writes = `create procedure usp_fill_report as begin
      declare @n int; select @n = count(*) from orders where state = 'open';
      delete from report_month;
      insert into dbo.report_month (month_of, turnover) select datefromparts(year(ordered_on), month(ordered_on), 1), sum(amount) from orders group by datefromparts(year(ordered_on), month(ordered_on), 1);
      update customers set is_test = 1 where id = 1 end`
    expect(saidIn('sqlserver', writes)).toEqual([{ month_of: 'group', turnover: 'sum(orders.amount) | by orders.ordered_on each month in month_of as first' }])
    // one that keeps a record of its calls shows a report all the same, but not what it leaves of a table
    expect(saidIn('sqlserver', `create procedure usp_sales as begin
      insert into dbo.calls (who, rows) select 'sales', count(*) from customers;
      update l set pieces = 0 from dbo.lines l where l.pieces is null;
      select sum(amount) as turnover from orders;
      select count(*) as lines from lines end`)).toEqual([{ turnover: 'sum(orders.amount)' }, { who: 'group', rows: 'count()' }])
    expect(saidIn('sqlserver', 'create procedure q @id int as update orders set state = (select max(state) from orders) where id = @id', { '@id': 'int' })).toEqual([])
  })
})

describe('PostgreSQL', () => {
  test('a function that is one query, with its values by number and by name', () => {
    expect(saidIn('postgresql', 'select sum(amount) from orders where ordered_on >= $1 and ordered_on < $2', { '': 'date', from_day: 'date' })).toEqual([{ sum: `sum(orders.amount) | by orders.ordered_on | ${SINCE.replace('to 1801-02-03', 'to 1801-02-02')}` }])
    expect(saidIn('postgresql', "select count(*) as orders from orders where ordered_on >= from_day and state = 'open'", { from_day: 'date' })).toEqual([{ orders: 'count() | where orders.state == "open" | by orders.ordered_on | from 1801-02-03 to …' }])
  })
  test('a function with steps', () => {
    expect(saidIn('postgresql', `
      declare v_total numeric; v_n int; v_since date := current_date - 30;
      begin
        create temp table if not exists good as select * from orders where state <> 'cancelled';
        select sum(amount), count(*) into strict v_total, v_n from good where ordered_on >= v_since;
        v_total := (select avg(pieces) from lines);
        for r in select channel, count(*) as n from orders group by channel loop raise notice '%', r.n; end loop;
        return query with a as (select customer, sum(amount) as worth from orders group by customer) select count(*) as buyers from a;
      end`)).toEqual([
      { total: 'no: twice (total)', n: 'no: twice (n)' }, { total: 'no: twice (total)' }, { channel: 'group', n: 'no: twice (n)' }, { buyers: expect.any(String) },
    ])
  })
})

test('800 lines are read in a moment, and nonsense gives nothing', () => {
  const lines = Array.from({ length: 400 }, (_, n) => `  if @step = ${n} print 'step ${n}'\n  select @a${n} = ${n} -- select count(*) from orders`).join('\n')
  const begun = performance.now()
  expect(saidIn('sqlserver', `create procedure long_one @step int as\n${lines}\nselect count(*) as orders from orders`, { '@step': 'int' })).toEqual([{ orders: 'count()' }])
  expect(performance.now() - begun).toBeLessThan(1_000)
  for (const text of ['', 'select', '(((', "select 'open", 'with a as (', 'begin end', "exec('select count(*) from orders')", 'declare', 'insert into', 'create temp table']) for (const system of ['sqlserver', 'postgresql'] as const) expect(saidIn(system, text)).toBeArray()
})
