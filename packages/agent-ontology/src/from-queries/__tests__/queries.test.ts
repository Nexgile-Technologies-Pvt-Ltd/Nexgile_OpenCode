/** What the queries of a company say about its numbers: each kind of query once, with the formula that comes out, or with the reason why none does. */
import { describe, expect, test } from 'bun:test'
import { numberIn, said } from './shop.ts'

const JOINED = 'from lines l join orders o on o.id = l.order_id join products p on p.id = l.product'
const IN_EUROS = `select date_trunc('month', o.ordered_on)::date as month, sum(o.amount * coalesce(r.rate, 1)) as turnover_eur, count(*) as orders
  from orders o left join rates r on r.currency = o.currency and r.month = date_trunc('month', o.ordered_on)::date where o.state <> 'cancelled' group by 1`
const BY_MONTH = 'by orders.ordered_on each month in month as first'
const RATES = 'rates of rates(currency, month, rate) for orders.amount in orders.currency on orders.ordered_on'

describe('one query over tables', () => {
  test('sums, counts and shares, with the rows that count in all of them', () => {
    expect(said("select sum(amount) a, count(*) n, avg(amount) m, count(distinct customer) c, sum(amount) / nullif(count(*), 0) each_one, max(amount) from orders where state in ('open', 'done')")).toEqual({
      a: 'sum(orders.amount) | where one_of(orders.state, "open", "done")', n: 'count() | where one_of(orders.state, "open", "done")', m: 'average(orders.amount) | where one_of(orders.state, "open", "done")',
      c: 'count_different(orders.customer) | where one_of(orders.state, "open", "done") | [blank_text customer]', each_one: 'sum(orders.amount) / count() | where one_of(orders.state, "open", "done")',
      max: 'max(orders.amount) | where one_of(orders.state, "open", "done")',
    })
  })
  test('the table of its day is one of its tables, also when nothing else of it is named', () => {
    const { tables, day } = numberIn("select date_trunc('month', c.since)::date m, sum(o.amount) n from orders o join customers c on c.id = o.customer group by 1", 'n')
    expect([tables.toSorted(), day?.column]).toEqual([['customers', 'orders'], { table: 'customers', field: 'since' }])
  })
  test('rows that are counted by their key are those of their own table, also when nothing else of it is named', () => {
    const counted = (sql: string) => { const { formula, tables } = numberIn(sql, 'n'); return { over: 'over' in formula ? formula.over : null, tables } }
    const join = 'on c.id = o.customer where not c.is_test'
    for (const sql of [`select count(o.id) n from customers c join orders o ${join}`, `select count(o.id) n from orders o join customers c ${join}`, `select count(*) n from orders o join customers c ${join}`]) {
      const { over, tables } = counted(sql)
      expect([sql, over, tables.toSorted()]).toEqual([sql, 'orders', ['customers', 'orders']])
    }
  })
  test('a share of two counts, as PostgreSQL writes it back', () => {
    expect(said(`SELECT (date_trunc('month'::text, (o.ordered_on)::timestamp with time zone))::date AS month, o.channel,
      round(((100.0 * (count(*) FILTER (WHERE (o.shipped_on <= o.promised_on)))::numeric) / (NULLIF(count(*), 0))::numeric), 1) AS on_time_pct, avg((o.shipped_on - o.ordered_on)) AS days
      FROM public.orders o WHERE (((o.state)::text <> 'cancelled'::text) AND ((o.channel)::text = ANY ((ARRAY['web'::character varying, 'shop'::character varying])::text[])) AND (o.shipped_on IS NOT NULL))
      GROUP BY ((date_trunc('month'::text, (o.ordered_on)::timestamp with time zone))::date), o.channel;`)).toEqual({
      month: 'group', channel: 'group',
      on_time_pct: `100 * count(orders.shipped_on <= orders.promised_on) / count() | where orders.state != "cancelled" and one_of(orders.channel, "web", "shop") and not is_missing(orders.shipped_on) | ${BY_MONTH} | for each channel | [rounded 1 places]`,
      days: `average(days_between(orders.ordered_on, orders.shipped_on)) | where orders.state != "cancelled" and one_of(orders.channel, "web", "shop") and not is_missing(orders.shipped_on) | ${BY_MONTH} | for each channel`,
    })
  })
  test('amounts that are changed with a table of rates, whichever way it is joined', () => {
    expect(said(IN_EUROS)).toEqual({
      month: 'group', turnover_eur: `sum(orders.amount) | where orders.state != "cancelled" | ${BY_MONTH} | ${RATES}`, orders: `count() | where orders.state != "cancelled" | ${BY_MONTH}`,
    })
    const since = 'rates of rates(currency, month, rate) for orders.amount in orders.currency on orders.ordered_on'
    expect(said("select sum(case when o.currency = 'EUR' then o.amount else o.amount * r.rate end) a from orders o left join rates r on r.currency = o.currency and r.month <= o.ordered_on")).toEqual({ a: `sum(orders.amount) | ${since}` })
    // without a table of rates it is a number of two tables like any other
    expect(said('select sum(l.pieces * p.cost) a from lines l join products p on p.id = l.product')).toEqual({ a: 'sum(lines.pieces * products.cost)' })
  })
  test('the value in the middle, and the one below which nine of ten lie', () => {
    expect(said(`select median(amount) a, percentile_cont(0.5) within group (order by amount) b, percentile_cont(0.9) within group (order by amount desc) c,
      percentile_cont(0.9) within group (order by case when state = 'done' then amount end) d, median(amount) / avg(amount) e from orders`)).toEqual({
      a: 'median(orders.amount)', b: 'median(orders.amount)', c: 'percentile(orders.amount, 0.1)', d: 'percentile(orders.amount, 0.9) | where orders.state == "done"', e: 'median(orders.amount) / average(orders.amount)',
    })
    // an order that is joined to its lines would stand several times among the others
    expect(said(`select median(o.amount) a, median(l.amount) b ${JOINED}`)).toEqual({ a: 'no: counts_twice (orders)', b: 'median(lines.amount) | [only_joined orders] | [only_joined products]' })
    // the middle of the sums of customers is no number of the map, and neither is the middle of middles
    expect(said('select median(a) m from (select customer, sum(amount) a from orders group by customer) x')).toEqual({ m: 'no: by_group' })
  })
  test('the days of a question are no part of the number', () => {
    expect(said("select count(*) n from orders where ordered_on >= '2026-11-01' and ordered_on < '2026-12-01' and state <> 'cancelled'")).toEqual({ n: 'count() | where orders.state != "cancelled" | by orders.ordered_on | from 2026-11-01 to 2026-11-30' })
    expect(said("select count(*) n from orders where ordered_on between '2026-01-01' and '2026-12-31'")).toEqual({ n: 'count() | by orders.ordered_on | from 2026-01-01 to 2026-12-31' })
    // "in the last 90 days" is one, when nothing is counted by time
    expect(said("select count(distinct customer) n from orders where ordered_on >= current_date - 90")).toEqual({ n: 'count_different(orders.customer) | where days_between(orders.ordered_on, today()) <= 90 | [blank_text customer]' })
    expect(said("select date_trunc('month', ordered_on) m, count(*) n from orders where ordered_on >= current_date - interval '365 days' group by 1")).toEqual({ m: 'group', n: 'count() | by orders.ordered_on each month in m as first' })
  })
  test('a row that is joined to several is counted once, or the number is refused', () => {
    expect(said(`select sum(o.amount) a, sum(l.amount) b, count(distinct o.id) c, count(*) d ${JOINED}`)).toEqual({
      a: 'no: counts_twice (orders)', b: 'sum(lines.amount) | [only_joined orders] | [only_joined products]', c: 'count_different(orders.id) | [only_joined products]', d: 'count() | [only_joined orders] | [only_joined products]',
    })
expect(said('select sum(orders.amount) a from orders, products')).toEqual({ a: 'no: counts_twice (orders)' })
  })
  test.each([
    ['select sum(amount) over (partition by customer) a from orders', { a: 'no: over_rows' }],
    ['select customer, sum(amount) a from orders group by customer having sum(amount) > 5', { customer: 'group', a: 'no: own_result' }],
    ['select stddev(amount) a, percentile_disc(0.9) within group (order by amount) b from orders', { a: 'no: function (stddev)', b: 'no: function (percentile_disc)' }],
    ['select percentile_cont(0.5) within group (order by amount) over () a from orders', { a: 'no: over_rows' }],
    ['select sum(amount) a from orders where exists (select 1 from lines where lines.order_id = orders.id)', 'no: query_inside'],
    ['select sum(amount) a from orders where customer in (select id from customers)', 'no: query_inside'],
    ['select sum(a.amount) s from orders a join orders b on a.id = b.id', 'no: twice (orders)'],
    ['select sum(amount) from orders union all select sum(amount) from lines', 'no: made_table'],
    ['select sum(amount) a from orders full join customers on customers.id = orders.customer', 'no: made_table'],
    ['select sum(amount) a from orders group by rollup(channel)', 'no: by_group'],
    ['select count(*) n from nobody_knows', 'no: closed_column'],
    ['select sum(nothing) a from orders', { a: 'no: does_not_fit (there is no column "nothing")' }],
    ['select sum(amount) a from orders o join customers c on c.id = o.customer and c.since < o.ordered_on', { a: 'sum(orders.amount) | where customers.since < orders.ordered_on' }],
    ['select id, amount from orders', { id: 'row', amount: 'row' }],
    ['select 1 as one from orders group by channel', { one: 'group' }],
    ['select count(*) filter (where ordered_on > now()) a from orders', { a: 'no: time_of_day' }],
    ["select sum(amount) a from orders where paid_at at time zone 'utc' > '2026-01-01'", 'no: time_of_day'],
  ])('%s', (sql, expected) => { expect(said(sql)).toEqual(expected as never) })
})

describe('in the SQL of other databases', () => {
  const T_SQL = `create view dbo.v_sales as select datefromparts(year(o.ordered_on), month(o.ordered_on), 1) as [month], count_big(*) as n, sum(iif(c.is_test = 1, 0, o.amount)) as a
    from [dbo].[orders] as o with (nolock) inner join dbo.customers c on c.id = o.customer where isnull(o.channel, 'web') = 'web' group by year(o.ordered_on), month(o.ordered_on)`
  test('SQL Server', () => {
    const web = 'where orders.channel == "web" or is_missing(orders.channel)'
    expect(said(T_SQL, { dialect: 'mssql' })).toEqual({ month: 'group', n: `count() | ${web} | ${BY_MONTH} | [only_joined customers]`, a: `sum(orders.amount) | where (${web.slice(6)}) and not customers.is_test | ${BY_MONTH}` })
    expect(said("select convert(varchar(7), ordered_on, 120) m, count(*) n from orders where ordered_on >= dateadd(day, -30, cast(getdate() as date)) group by convert(varchar(7), ordered_on, 120)", { dialect: 'mssql' })).toEqual({ m: 'group', n: 'count() | by orders.ordered_on each month in m as YYYY-MM' })
    expect(said('select dateadd(month, datediff(month, 0, ordered_on), 0) m, sum(amount) a from orders group by dateadd(month, datediff(month, 0, ordered_on), 0)', { dialect: 'mssql' })).toEqual({ m: 'group', a: 'sum(orders.amount) | by orders.ordered_on each month in m as first' })
    expect(said('select year(ordered_on) * 100 + month(ordered_on) m, sum(amount) a from orders group by year(ordered_on) * 100 + month(ordered_on)', { dialect: 'mssql' })).toEqual({ m: 'group', a: 'sum(orders.amount) | by orders.ordered_on each month in m as YYYYMM as a number' })
    expect(said('select count(*) n from orders where channel = @channel', { dialect: 'mssql' })).toBe('no: parameter (@channel)')
  })
  test('BigQuery, Snowflake and Databricks', () => {
    const late = { m: 'group', late: 'count() | where orders.shipped_on > orders.promised_on | by orders.ordered_on each month in m as first', share: 'count(orders.shipped_on > orders.promised_on) / count() | by orders.ordered_on each month in m as first' }
    expect(said('select date_trunc(ordered_on, month) m, countif(shipped_on > promised_on) late, safe_divide(countif(shipped_on > promised_on), count(*)) share from `shop.data.orders` group by m', { dialect: 'bigquery' })).toEqual(late)
    expect(said("select date_trunc('month', ordered_on) m, count_if(shipped_on > promised_on) late, div0(count_if(shipped_on > promised_on), count(*)) share from shop.orders group by all", { dialect: 'snowflake', engine: 'snowflake' })).toEqual({ ...late, share: `${late.share} | [zero_instead]` })
    expect(said("select date_format(ordered_on, 'yyyy-MM') m, count(*) n from shop.orders group by date_format(ordered_on, 'yyyy-MM')", { dialect: 'databricks', engine: 'databricks' })).toEqual({ m: 'group', n: 'count() | by orders.ordered_on each month in m as YYYY-MM' })
    expect(said('select extract(year from ordered_on) y, extract(month from ordered_on) m, sum(amount) a from orders, customers where orders.customer = customers.id and customers.country = \'DE\' group by y, m')).toEqual({
      y: 'group', m: 'group', a: 'sum(orders.amount) | where customers.country == "DE" | by orders.ordered_on each month in y and m',
    })
  })
})

describe('a query over queries', () => {
  const views = { v_month: IN_EUROS, v_open: "select * from orders where state = 'open'", v_customer: 'select customer, count(*) n, sum(amount) a from orders group by customer' }
  test('the sums of months are the sum of a year, and their average is not', () => {
    expect(said("select extract(year from month) y, sum(turnover_eur) a, sum(turnover_eur) / sum(orders) each_one, avg(turnover_eur) b, max(orders) c from v_month where month >= '2026-01-01' group by 1", { views })).toEqual({
      y: 'group', a: `sum(orders.amount) | where orders.state != "cancelled" | by orders.ordered_on each year in y | from 2026-01-01 to … | ${RATES}`,
      each_one: `sum(orders.amount) / count() | where orders.state != "cancelled" | by orders.ordered_on each year in y | from 2026-01-01 to … | ${RATES}`, b: 'no: by_group', c: 'no: by_group',
    })
  })
  test('over a view over a view over a view', () => {
    expect(said('select v3.month, v3.turnover_eur from (select * from v_month) v3', { views })).toEqual({ month: 'group', turnover_eur: `sum(orders.amount) | where orders.state != "cancelled" | ${BY_MONTH} | ${RATES}` })
    expect(said("with web as (select * from v_open where channel = 'web'), m as (select to_char(ordered_on, 'YYYY-MM') mon, count(*) n from web group by 1) select mon, n from m order by mon desc limit 12", { views })).toEqual({
      mon: 'group', n: 'count() | where orders.state == "open" and orders.channel == "web" | by orders.ordered_on each month in mon as YYYY-MM',
    })
  })
  test('one row for each customer, counted', () => {
    expect(said("select count(*) n from (select customer from orders where state <> 'cancelled' group by customer) x")).toEqual({ n: 'count_different(orders.customer) | where orders.state != "cancelled"' })
    expect(said('select count(*) n, sum(a) s from v_customer where n > 1', { views })).toBe('no: own_result')
    expect(said("select c.country, sum(v.a) a from v_customer v join customers c on c.id = v.customer where c.is_test = false group by c.country", { views })).toEqual({ country: 'group', a: 'sum(orders.amount) | where not customers.is_test | for each country' })
  })
  test('two views side by side, each with its own rows', () => {
    const late = "select date_trunc('month', shipped_on)::date as month, count(*) as sent from orders where shipped_on is not null group by 1"
    expect(said('select m.month, m.orders, s.sent, m.orders - s.sent as waiting, m.turnover_eur / m.orders as each_one from v_month m join v_sent s on s.month = m.month', { views: { ...views, v_sent: late } })).toEqual({
      month: 'group', orders: `count() | where orders.state != "cancelled" | ${BY_MONTH}`, sent: 'count() | where not is_missing(orders.shipped_on) | by orders.shipped_on each month in month as first',
      waiting: 'no: several_tables (ordered_on, shipped_on)', each_one: `sum(orders.amount) / count() | where orders.state != "cancelled" | ${BY_MONTH} | ${RATES}`,
    })
  })
  test('what goes round, goes too deep or shows only some rows is refused', () => {
    expect(said('select * from round', { views: { round: 'select r.* from square r', square: 'select * from round' } })).toBe('no: circle')
    expect(said('select * from v0', { views: Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`v${at}`, `select * from v${at + 1}`])) })).toBe('no: too_large')
    expect(said('select sum(amount) a from (select * from orders order by amount desc limit 10) x')).toBe('no: over_rows')
    expect(said('with recursive a as (select id from orders union all select id from a) select count(*) from a')).toBe('no: circle (a)')
  })
})
