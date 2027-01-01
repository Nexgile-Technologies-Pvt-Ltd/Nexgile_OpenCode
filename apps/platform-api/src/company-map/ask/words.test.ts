/** USE-10: what of a model's words may stand on a card, and which numbers a statement may bring along. */
import { describe, expect, test } from 'bun:test'
import { daysIn, inventedIn, isOfOneDay, isWrittenDown, Known, partOf, shown } from './words.ts'

const known = () => new Known().add('How many customers had an order in November 2026?', 'sales.orders', 'customer_no, order_date')

describe('words of a model on a card', () => {
  test('a unit has no number, no address, no markup and no name that nobody knows', () => {
    expect(shown('customers', 40, 'none', known())).toBe('customers')
    expect(shown('%', 40, 'none', known())).toBe('%')
    expect(shown('percent', 40, 'none', known())).toBe('percent')
    expect(shown('EUR', 40, 'none', known())).toBe('EUR')
    for (const unit of ['318 customers', 'thousand customers', 'customers of orders_old', 'https://x.example', '<b>customers</b>', '**customers**', 'm@x.example', '', '   ', 'x'.repeat(41), 7, null]) expect(shown(unit, 40, 'none', known())).toBeNull()
  })
  test('a period has only days and years that the question or the statement has', () => {
    const time = known().add(daysIn("where d >= '2026-11-01' and d < '2026-12-01'"))
    expect(shown('November 2026', 120, 'time', time)).toBe('November 2026')
    expect(shown('1 to 30 November 2026', 120, 'time', time)).toBeNull()
    expect(shown('since 1 November 2026', 120, 'time', time)).toBe('since 1 November 2026')
    expect(shown('November 2025', 120, 'time', time)).toBeNull()
    expect(shown('last week', 120, 'time', time)).toBe('last week')
    expect(shown('11 % of it', 120, 'time', time)).toBeNull()
    expect(shown('12', 120, 'time', time)).toBeNull()
  })
  test('what is said about a second way has no number but a year that is known', () => {
    expect(shown('As the sum of its days, from sales.orders', 300, 'said', known())).toBe('As the sum of its days, from sales.orders')
    expect(shown('From the closed months of 2026', 300, 'said', known())).toBe('From the closed months of 2026')
    for (const text of ['It gives 318 too', 'From sales.orders_backup', 'It doubled', 'about twelve hundred', 'From the closed months of 2019']) expect(shown(text, 300, 'said', known())).toBeNull()
    expect(shown('Orders over 500', 300, 'said', known(), 'How many orders are over 500?')).toBe('Orders over 500')
  })
  test('control signs and line breaks become one line', () => expect(shown('new\n\u0007 customers\u202e', 40, 'none', known())).toBe('new customers'))
  test('the part of a question is the words of the person', () => {
    expect(partOf('How many VIP customers will leave us?', '"vip customers"', 200)).toBe('VIP customers')
    for (const said of ['platinum customers', '', 'x', null, 4]) expect(partOf('How many VIP customers will leave us?', said, 200)).toBeNull()
  })
})

describe('a statement that is of one day', () => {
  test('days of its own make it one of a day', () => {
    expect(isOfOneDay('How many orders last week?', "select count(*) from o where d >= '2026-12-21' and d < '2026-12-28'")).toBe(true)
    expect(isOfOneDay('How many orders last week?', "select count(*) from o where d >= date_trunc('week', current_date) - interval '7 days'")).toBe(false)
    expect(isOfOneDay('How many orders in November 2026?', "select count(*) from o where d >= '2026-11-01' and d < '2026-12-01'")).toBe(false)
    expect(isOfOneDay('How many orders in 2026?', "select count(*) from o where d >= '2026-01-01' and d < '2027-01-01'")).toBe(false)
    expect(isOfOneDay('How many customers?', 'select count(*) from c')).toBe(false)
  })
})

describe('a number that a statement brings along', () => {
  const given = new Known().add('How many orders over 750?')
  test.each(['select 318 from orders', 'select count(*) + 1234 from orders', 'select count(*) from orders where id < 4711', 'with a as (select 4711 as n) select n from a'])('%s', (statement) => expect(inventedIn(statement, given)).not.toBeNull())
  test.each(['select count(*) from orders where total > 750', "select count(*) from orders where d >= '2026-11-01'", 'select round(100.0 * count(*) / 1000, 2) from orders limit 1000', 'select count(*) from orders_2026 where y = 2026', 'select count(*) from t -- 4711', 'select c4711 from t'])('%s is fine', (statement) => expect(inventedIn(statement, given)).toBeNull())
})

describe('a number that stands in the statement', () => {
  test.each([
    ['select 42 from orders limit 1', '42'], ['select 42::int as customers from orders', '42'], ["select '42' as n from orders", '42'], ['select cast(42 as int) n from orders', '42'], ['select max(o.id), 42 as n from orders o', '42'],
    ['with a as (select 42 as n) select n from a cross join orders', '42'], ['select 40 + 2 as n from orders', '42'], ['select abs(-42) from orders', '42'], ['select (select 42) from orders', '42'], ['select top 1 42 from orders', '42'], ['select -7 from orders', '-7'],
  ])('%s', (statement, value) => expect(isWrittenDown(statement, value)).toBe(true))
  test.each([
    ['select count(*) from orders', '42'], ['select count(distinct customer_no) as n from orders', '42'], ['select 100.0 * count(*) / 1000 as share from orders', '42'], ['select sum(1) from orders', '42'], ['select total from orders order by 1 limit 1', '1'],
    ['select count(*) from (select 1 from orders) x', '42'], ['select "2026" from numbers', '42'], ['select round(avg(total), 2) from orders', '42.17'], ["select 'x' as label, count(*) from orders", '42'], ['select count(*) from orders', null],
    ['with p as (select 90 as days) select count(*) from orders, p', '42'],
  ])('%s is counted', (statement, value) => expect(isWrittenDown(statement, value)).toBe(false))
})
