/**
 * The company as it would look if somebody had tidied it up: one schema, one number for each customer, order and product, days as the clock in Berlin shows them.
 *
 * It is made twice with the same names of tables and columns. `truthTables` writes it straight from `truth.ts`. `fromSources` works it out of the tables of the
 * systems, with the rules of the right map and nothing else. A statement of a question runs on both, and a question has one answer: so the truth is right, and
 * somebody who has the right map can find it in the systems.
 */
import { berlinOf, DAY_MINUTES, money, textOfDay, textOfTime } from './numbers.ts'
import { CHANNELS, type Company, FIRST_INVOICE_NO, FIRST_ORDER_NO, STATES } from './truth.ts'
import { columns, type Table } from './tables.ts'

export const TRUTH = 'truth'
export const SOURCES = 'from_sources'
const COLUMNS = {
  customers: columns({ no: 'int', name: 'text:80', country: 'char:2', region: 'text:10', city: 'text:40', branch: 'text:20', since: 'date', is_test: 'flag', is_key_account: 'flag', has_left: 'flag', in_crm: 'flag', in_erp: 'flag', credit_limit: 'money' }),
  products: columns({ no: 'int', name: 'text:60', grp: 'text:20', price: 'money', cost: 'money', until: 'date' }),
  rates: columns({ month: 'date', to_eur: 'rate' }),
  orders: columns({ no: 'int', customer_no: 'int', ordered_on: 'date', ordered_at: 'time', state: 'text:10', channel: 'text:10', currency: 'char:3', net: 'money', promised_on: 'date', shipped_on: 'date' }),
  order_lines: columns({ order_no: 'int', pos: 'int', product_no: 'int', pieces: 'int', net: 'money' }),
  invoices: columns({ no: 'int', order_no: 'int', issued_on: 'date', due_on: 'date', paid_on: 'date', amount: 'money', is_cancelled: 'flag' }),
  contracts: columns({ no: 'int', customer_no: 'int', kind: 'text:20', begins_on: 'date', ends_on: 'date', monthly: 'money' }),
  calls: columns({ no: 'int', customer_no: 'int', called_on: 'date' }),
} as const

const yes = (is: boolean | number): string => (is ? 't' : 'f')
const dayOrNone = (day: number | null): string | null => (day === null || day < 0 ? null : textOfDay(day))

export function truthTables(company: Company): Table[] {
  const { customers, products, orders, lines, invoices, contracts, calls, rates } = company
  const noOf = (customer: number | null): number | null => (customer === null ? null : customers[customer]!.no)
  const table = (name: keyof typeof COLUMNS, key: string[], rows: Table['rows'], indexes: string[][] = [], pieces?: number): Table => ({ schema: TRUTH, name: `all_${name}`, key, columns: COLUMNS[name], rows, indexes, ...(pieces !== undefined && { pieces }) })
  return [
    table('customers', ['no'], (put) => { for (const one of customers) put(one.no, one.name.full, one.country, one.town.region, one.town.name, one.known === 'erp' ? null : one.branch, textOfDay(one.since), yes(one.isTest), yes(one.isKeyAccount), yes(one.left !== null), yes(one.known !== 'erp'), yes(one.known !== 'crm'), one.known === 'crm' ? null : money(one.creditLimit)) }),
    table('products', ['no'], (put) => { for (const { no, name, group, price, cost, until } of products) put(no, name, group, money(price), money(cost), dayOrNone(until)) }),
    table('rates', ['month'], (put) => { for (const [month, rate] of rates) put(`${1970 + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}-01`, (rate / 10_000).toFixed(4)) }),
    table('orders', ['no'], (put, from, until) => {
      for (let n = from; n < until; n++) {
        const at = orders.at[n]!
        put(FIRST_ORDER_NO + n, noOf(orders.customer[n]!), textOfDay(Math.floor(at / DAY_MINUTES)), textOfTime(at).slice(11), STATES[orders.state[n]!]!, CHANNELS[orders.channel[n]!]!, orders.dollars[n] ? 'USD' : 'EUR', money(orders.cents[n]!), textOfDay(orders.promised[n]!), dayOrNone(orders.shipped[n]!))
      }
    }, [['customer_no'], ['ordered_on']], orders.length),
    table('order_lines', ['order_no', 'pos'], (put, from, until) => {
      for (let n = from; n < until; n++) for (let line = orders.firstLine[n]!, pos = 10; line < orders.firstLine[n + 1]!; line++, pos += 10) put(FIRST_ORDER_NO + n, pos, lines.product[line]! + 1, lines.pieces[line]!, money(lines.cents[line]!))
    }, [], orders.length),
    table('invoices', ['no'], (put, from, until) => { for (let n = from; n < until; n++) put(FIRST_INVOICE_NO + n, FIRST_ORDER_NO + invoices.order[n]!, textOfDay(invoices.issued[n]!), textOfDay(invoices.due[n]!), dayOrNone(invoices.paid[n]!), money(orders.cents[invoices.order[n]!]!), yes(invoices.cancelled[n]!)) }, [['order_no']], invoices.length),
    table('contracts', ['no'], (put) => { for (const { no, customer, kind, begins, ends, monthly } of contracts) put(no, noOf(customer), kind, textOfDay(begins), dayOrNone(ends), money(monthly)) }),
    table('calls', ['no'], (put) => { for (const { no, customer, at } of calls) put(no, noOf(customer), textOfDay(Math.floor(berlinOf(at) / DAY_MINUTES))) }),
  ]
}

/** Which regions somebody sees: `set company.regions = 'North,South'`. Without it, all. */
export const REGIONS_SETTING = 'company.regions'
const SEEN = `(coalesce(current_setting('${REGIONS_SETTING}', true), '') = '' or c.region = any(string_to_array(current_setting('${REGIONS_SETTING}', true), ',')))`
/**
 * What both have on top, for statements: the rows that somebody sees, and the orders that count, in euros. It is the second of two programs that know these
 * rules; the first one is `answers.ts`.
 */
const views = (schema: string): string[] => [
  `create view ${schema}.customers as select * from ${schema}.all_customers c where ${SEEN}`,
  `create view ${schema}.products as select * from ${schema}.all_products`,
  `create view ${schema}.every_order as select o.*, coalesce(r.to_eur, 1) as to_eur, o.net * coalesce(r.to_eur, 1) as eur, c.name as customer, c.country, c.region, c.branch, c.is_key_account, c.has_left, c.is_test
     from ${schema}.all_orders o join ${schema}.customers c on c.no = o.customer_no left join ${schema}.all_rates r on o.currency = 'USD' and r.month = date_trunc('month', o.ordered_on)::date`,
  `create view ${schema}.sales as select * from ${schema}.every_order where state <> 'cancelled' and not is_test`,
  `create view ${schema}.order_lines as select l.*, o.ordered_on, o.customer_no, o.country, o.region, p.name as product, p.grp, p.cost, l.net * o.to_eur as eur from ${schema}.all_order_lines l join ${schema}.sales o on o.no = l.order_no join ${schema}.all_products p on p.no = l.product_no`,
  `create view ${schema}.invoices as select i.*, i.amount * o.to_eur as eur, o.customer_no, o.customer, o.country, o.region from ${schema}.all_invoices i join ${schema}.every_order o on o.no = i.order_no where not o.is_test`,
  // a contract of nobody is seen by those who see everything
  `create view ${schema}.contracts as select k.*, c.name as customer, c.country, c.region from ${schema}.all_contracts k left join ${schema}.customers c on c.no = k.customer_no where c.no is not null or (k.customer_no is null and coalesce(current_setting('${REGIONS_SETTING}', true), '') = '')`,
  `create view ${schema}.calls as select k.* from ${schema}.all_calls k join ${schema}.customers c on c.no = k.customer_no`,
]
export const truthViews = (): string[] => views(TRUTH)

const DIGITS = (text: string): string => `nullif(ltrim(regexp_replace(${text}, '\\D', '', 'g'), '0'), '')::int`
/** The rules of the right map as statements, on tables that lie in one PostgreSQL (`installTogether`). */
export const fromSources = (): string[] => [
  `create schema ${SOURCES}`,
  // an account that counts for each one, also for those that were typed in twice
  `create table ${SOURCES}.accounts as select account_no, ${DIGITS('coalesce(merged_into, account_no)')} as customer_no from crm.accounts`,
  // and the same for the two numbers that one customer has in the ERP
  `create table ${SOURCES}.kna1 as select "KUNNR" as kunnr, ${DIGITS('coalesce("KONZS", "KUNNR")')} as customer_no from dbo."KNA1"`,
  // the CRM leads for the name, the region and everything about tests, the ERP for the country and the limit
  `create table ${SOURCES}.all_customers as select coalesce(a.no, k.no) as no, coalesce(a.name, k."NAME1") as name, coalesce(k."LAND1", a.country)::char(2) as country, coalesce(a.region, case k."VKBUR" when 'N' then 'North' when 'S' then 'South' when 'O' then 'East' else 'West' end) as region,
     coalesce(a.city, k."ORT01") as city, a.branch, coalesce(a.customer_since, k."ERDAT") as since, coalesce(a.is_test, false) as is_test, coalesce(a.key_account, false) as is_key_account, a.deleted_at is not null as has_left, a.no is not null as in_crm, k.no is not null as in_erp, k."KLIMK" as credit_limit
     from (select ${DIGITS('account_no')} as no, * from crm.accounts where merged_into is null) a full join (select ${DIGITS('"KUNNR"')} as no, * from dbo."KNA1" where "KONZS" is null) k on k.no = a.no`,
  `create table ${SOURCES}.all_products as select ${DIGITS('a."MATNR"')} as no, t."MAKTX" as name, g."WGBEZ" as grp, a."NETPR" as price, a."STPRS" as cost, a."AUSLAUF" as until from dbo."MARA" a join dbo."MAKT" t on t."MATNR" = a."MATNR" and t."SPRAS" = 'E' join dbo."T023T" g on g."MATKL" = a."MATKL" and g."SPRAS" = 'E'`,
  `create view ${SOURCES}.all_rates as select "GDATU" as month, "UKURS" as to_eur from dbo."TCURR" where "FCURR" = 'USD'`,
  `create table ${SOURCES}.all_orders as select ${DIGITS('o."VBELN"')} as no, k.customer_no, o."ERDAT" as ordered_on, o."ERZET" as ordered_at, case o."GBSTK" when 'A' then 'open' when 'C' then 'done' else 'cancelled' end as state, case o."VTWEG" when '10' then 'web' when '20' then 'shop' else 'phone' end as channel,
     o."WAERK" as currency, o."NETWR" as net, o."VDATU" as promised_on, o."WADAT" as shipped_on from dbo."VBAK" o join ${SOURCES}.kna1 k on k.kunnr = o."KUNNR"`,
  `create table ${SOURCES}.all_order_lines as select ${DIGITS('"VBELN"')} as order_no, "POSNR" as pos, ${DIGITS('"MATNR"')} as product_no, "KWMENG" as pieces, "NETWR" as net from dbo."VBAP"`,
  `create table ${SOURCES}.all_invoices as select ${DIGITS('"VBELN"')} as no, ${DIGITS('"AUBEL"')} as order_no, "FKDAT" as issued_on, "ZFBDT" as due_on, "AUGDT" as paid_on, "NETWR" as amount, "FKSTO" is not null as is_cancelled from dbo."VBRK"`,
  `create view ${SOURCES}.all_contracts as select c.contract_no as no, a.customer_no, c.kind, c.begins_on, c.ends_on, c.monthly_fee as monthly from crm.contracts c left join ${SOURCES}.accounts a on a.account_no = c.account_no`,
  `create view ${SOURCES}.all_calls as select c.id as no, a.customer_no, (c.called_at at time zone 'Europe/Berlin')::date as called_on from crm.calls c join ${SOURCES}.accounts a on a.account_no = c.account_no`,
  ...['customers (no)', 'products (no)', 'orders (no)', 'orders (customer_no)', 'orders (ordered_on)', 'order_lines (order_no)', 'invoices (order_no)'].map((place) => `create index on ${SOURCES}.all_${place}`),
  ...['customers', 'products', 'orders', 'order_lines', 'invoices'].map((name) => `analyze ${SOURCES}.all_${name}`),
  ...views(SOURCES),
]
