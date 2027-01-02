/** Which tables and columns a statement reads, without a database (CMP-8). */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { DatabaseEngine } from '@nexgile/agent-ontology/from-sql'
import { readsOf, readyToRead } from '../reads.ts'

beforeAll(readyToRead)
/** `orders.amount`, `?.day of orders, lines` for one that can lie in both, `orders.*`. */
function said(statement: string, engine: DatabaseEngine = 'postgresql'): string[] | null {
  const reads = readsOf(engine, statement)
  if (!reads) return null
  const named = reads.tables.map((parts) => parts.join('.'))
  return [...named, ...reads.columns.map(({ name, of }) => (of.length === 1 ? `${named[of[0]!]}: ${name}` : `${of.map((at) => named[at]).join(' or ')}: ${name}`)), ...reads.whole.map((at) => `${named[at]}: *`)]
}

describe('what a statement reads', () => {
  test('tables and the columns that are written with them, or alone', () => {
    expect(said('select o.amount, sum(l.net) as total from sales.orders o join sales.lines l on l.order_id = o.id where o.day >= :from group by o.amount order by total desc')).toEqual([
      'sales.orders', 'sales.lines', 'sales.lines: order_id', 'sales.orders: id', 'sales.orders: amount', 'sales.lines: net', 'sales.orders: day',
    ])
    expect(said('select amount from orders where country = :country')).toEqual(['orders', 'orders: amount', 'orders: country'])
    expect(said('select amount, net from orders, lines')).toEqual(['orders', 'lines', 'orders or lines: amount', 'orders or lines: net'])
    expect(said('select sales.orders.amount from sales.orders')).toEqual(['sales.orders', 'sales.orders: amount'])
    expect(said('select a.id from orders a join orders b using (customer)')).toEqual(['orders', 'orders: customer', 'orders: id'])
  })
  test('what becomes of each column: shown as it is, compared, or made into something else', () => {
    const useOf = (statement: string) => Object.fromEntries(readsOf('postgresql', statement)!.columns.map(({ name, use }) => [name, [...use].sort()]))
    expect(useOf('select a, sum(b) as s from t where c > 1 group by a order by d')).toMatchObject({ b: ['made'], c: ['compared'] })
    expect(useOf('select a from t')).toEqual({ a: ['shown'] })
    expect(useOf('select distinct a from t').a).toContain('made')
    expect(useOf('select a + 1 as n from t')).toEqual({ a: ['made'] })
    expect([readsOf('postgresql', 'select * from t')!.wholeShown, readsOf('postgresql', 'select count(*) from (select * from t) x')!.wholeShown].map((all) => all.length)).toEqual([1, 0])
  })
  test('capitals count as they do in that database', () => {
    expect(said('select Amount, "Net" from Orders')).toEqual(['orders', 'orders: amount', 'orders: Net'])
    expect(said('select Amount, "Net" from Orders', 'oracle')).toEqual(['ORDERS', 'ORDERS: AMOUNT', 'ORDERS: Net'])
    expect(said('select Amount, [Net] from dbo.[Order Lines]', 'sqlserver')).toEqual(['dbo.Order Lines', 'dbo.Order Lines: Amount', 'dbo.Order Lines: Net'])
    expect(said('select `Amount` from `shop`.`Orders` where `Day` > :day', 'mysql')).toEqual(['shop.Orders', 'shop.Orders: Amount', 'shop.Orders: Day'])
    expect(said('select `Amount` from `shop`.`Orders` where `Day` > :day', 'mariadb')).toEqual(['shop.Orders', 'shop.Orders: Amount', 'shop.Orders: Day'])
    expect(said('select c.address.city from `my-project.crm.customers` as c, unnest(c.tags) as tag', 'bigquery')).toEqual(['my-project.crm.customers', 'my-project.crm.customers: tags', 'my-project.crm.customers: address'])
  })
  test('what the statement makes itself is no table and no column of the source', () => {
    expect(said('with open as (select id, amount from invoices where paid is null) select o.amount, late from open o order by late')).toEqual(['invoices', 'invoices: id', 'invoices: amount', 'invoices: paid'])
    expect(said('with recursive up as (select id, parent from units union all select u.id, u.parent from units u join up on up.parent = u.id) select id from up')).toEqual(['units', 'units: id', 'units: parent'])
    expect(said('select x.total from (select sum(amount) as total from invoices) x')).toEqual(['invoices', 'invoices: amount'])
    expect(said('select extract(year from booked) as year, count(*) as n from invoices group by year having count(*) > 1 order by n')).toEqual(['invoices', 'invoices: booked'])
    expect(said('select g from generate_series(1, 5) g')).toEqual([])
    expect(said('select a, b from orders as o (a, b)')).toEqual(['orders'])
  })
  test('a question inside of another one knows the tables around it', () => {
    expect(said('select name from customers c where exists (select 1 from invoices i where i.customer = c.id and amount > 0)')).toEqual(['customers', 'invoices', 'customers: name', 'invoices: customer', 'customers: id', 'invoices or customers: amount'])
    expect(said('select name from customers union select title from leads order by name')).toEqual(['customers', 'leads', 'customers: name', 'leads: title'])
  })
  test('everything, of all tables or of one', () => {
    expect(said('select * from orders, lines')).toEqual(['orders', 'lines', 'orders: *', 'lines: *'])
    expect(said('select o.*, l.net from orders o join lines l on true')).toEqual(['orders', 'lines', 'lines: net', 'orders: *'])
    expect(said('select count(*) from orders')).toEqual(['orders'])
  })
  test('parts of a date and variables are no columns', () => {
    expect(said('select datediff(day, booked, getdate()) from dbo.invoices', 'sqlserver')).toEqual(['dbo.invoices', 'dbo.invoices: booked'])
    expect(said('select date_trunc(booked, month), day from shop.invoices', 'bigquery')).toEqual(['shop.invoices', 'shop.invoices: booked', 'shop.invoices: day'])
  })
  test('one that nobody here can read, one that changes something, and two at once say nothing', () => {
    for (const statement of ['select from where', 'delete from orders', 'select 1; select 2', '', `select ${'('.repeat(500)}1${')'.repeat(500)}`, `select '${'x'.repeat(50_001)}'`]) expect(said(statement), statement.slice(0, 30)).toBeNull()
    expect(said('select 1', 'mongodb')).toBeNull()
  })
})
