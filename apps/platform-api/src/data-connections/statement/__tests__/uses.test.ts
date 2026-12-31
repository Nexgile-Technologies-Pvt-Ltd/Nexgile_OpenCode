import { describe, expect, test } from 'bun:test'
import { SYSTEM_KINDS } from '../systems.ts'
import { usesOf } from '../uses.ts'

describe('what a view takes its rows from', () => {
  test.each([...SYSTEM_KINDS])('%s: every table, wherever it stands', async (system) => {
    const text = `select o.id, (select max(c.city) from sales.customers c where c.id = o.customer_id) as city from orders o
      join (select order_id from lines where order_id in (select order_id from sales.returns)) l on l.order_id = o.id
      where exists (select 1 from hr.people p where p.id = o.id) union all select id, name from sales.old_orders`
    const names = [['sales', 'customers'], ['orders'], ['lines'], ['sales', 'returns'], ['hr', 'people'], ['sales', 'old_orders']]
    for (const definition of [text, `${text};`, `create view sales.v as ${text}`, `create or replace view sales.v (id, city) as ${text}`]) {
      const uses = await usesOf(system, definition)
      if (uses === null && definition.startsWith('create or') && system === 'sqlserver') continue
      expect(uses?.tables.map((path) => path.join('.')).sort(), definition.slice(0, 30)).toEqual(names.map((path) => path.join('.')).sort())
      expect(uses?.own).toEqual([])
    }
  })

  test.each([...SYSTEM_KINDS])('%s: what a "with" makes is told apart, and is named too', async (system) => {
    expect(await usesOf(system, 'with Newest as (select id from sales.orders), n2 as (select id from newest) select * from n2 join sales.lines on lines.id = n2.id')).toEqual({ tables: [['sales', 'orders'], ['newest'], ['n2'], ['sales', 'lines']], own: ['newest', 'n2'] })
  })

  test.each([...SYSTEM_KINDS])('%s: what could read by itself is unclear', async (system) => {
    for (const text of ['select sales.secrets(id) from orders', 'select * from sales.everybody(1)', 'select * from orders where hr.salary_of(id) > 3', 'select 1 from orders o, my_rows(o.id) r', 'select id from', 'delete from orders', 'select 1 from a; select 2 from b', '', 'with x as (select my_own(1) as a) select * from x']) {
      expect(await usesOf(system, text), text).toBeNull()
    }
    expect(await usesOf(system, 'select upper(name), count(*) from customers group by upper(name)')).toEqual({ tables: [['customers']], own: [] })
  })

  test('each system in its own way of writing', async () => {
    expect((await usesOf('snowflake', 'select f.value:name::string as n from DB.SALES.ORDERS o, lateral flatten(input => o.items) f'))?.tables).toEqual([['DB', 'SALES', 'ORDERS']])
    expect((await usesOf('bigquery', 'select i.sku from `proj-1.sales.orders` o, unnest(o.items) i'))?.tables.flat().join('.')).toContain('sales')
    expect((await usesOf('bigquery', 'select i.sku from `proj-1`.sales.orders o, unnest(o.items) i'))?.tables).toContainEqual(['proj-1', 'sales', 'orders'])
    expect((await usesOf('databricks', 'select id, x from main.sales.orders lateral view explode(items) t as x'))?.tables).toEqual([['main', 'sales', 'orders']])
    expect((await usesOf('sqlserver', 'create view [sales].[v] as select top (5) [id] from [sales].[orders] cross apply string_split([a], \',\')'))?.tables).toEqual([['sales', 'orders']])
    expect((await usesOf('postgresql', ' SELECT o.id,\n    lower(o.name) AS name\n   FROM (sales.orders o\n     LEFT JOIN "Sales"."Odd ""one" x ON ((x.id = o.id)));'))?.tables).toEqual([['sales', 'orders'], ['Sales', 'Odd "one']])
    expect(await usesOf('postgresql', `select ${'1 + '.repeat(60_000)}1`)).toBeNull()
  })
})
