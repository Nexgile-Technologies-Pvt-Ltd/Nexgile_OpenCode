/**
 * The company as it would look if somebody had tidied it up: one schema, one number for each customer, order and product, days as the clock in Berlin shows them.
 *
 * It is made twice with the same names of tables and columns. `truthTables` writes it straight from `truth.ts`. `fromSources` works it out of the tables of the
 * systems, with the rules of the right map and nothing else. A statement of a question runs on both, and a question has one answer: so the truth is right, and
 * somebody who has the right map can find it in the systems.
 */
import { berlinOf, DAY_MINUTES, money, textOfDay, textOfTime } from './numbers.ts'
import { CHANNELS, type Company, customerOf, FIRST_INVOICE_NO, FIRST_ORDER_NO, SITES, STATES, stockOf } from './truth.ts'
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
  // `by_number` is the customer whose number stands there. `customer_no` is also the one that was found by name and address
  clients: columns({ id: 'int', by_number: 'int', customer_no: 'int', has_ref: 'flag' }),
  claims: columns({ no: 'int', client_id: 'int', letters: 'int', opened_at: 'moment', closed_at: 'moment', written_on: 'date', order_no: 'int', product_no: 'int', reason: 'text:20', stars: 'int' }),
  returns: columns({ no: 'int', order_no: 'int', arrived_on: 'date', paid_back_on: 'date', amount: 'money' }),
  shipments: columns({ order_no: 'int', carrier: 'text:20', site: 'text:3', sent_on: 'date', arrived_on: 'date', cost: 'money' }),
  targets: columns({ month: 'date', region: 'text:10', eur: 'money' }),
  sellers_accounts: columns({ id: 'int', by_number: 'int', customer_no: 'int' }),
  opportunities: columns({ no: 'int', account: 'int', stage: 'text:20', eur: 'money', closes_on: 'date' }),
  stock: columns({ product_no: 'int', site: 'text:3', pieces: 'int' }),
} as const

const yes = (is: boolean | number): string => (is ? 't' : 'f')
const dayOrNone = (day: number | null): string | null => (day === null || day < 0 ? null : textOfDay(day))

export function truthTables(company: Company): Table[] {
  const { customers, products, orders, lines, invoices, contracts, calls, rates, clients, claims, returns, shipments, targets, salesforce, opportunities } = company
  const dayInBerlin = (utcMinutes: number): string => textOfDay(Math.floor(berlinOf(utcMinutes) / DAY_MINUTES))
  const accountOf = new Map(salesforce.map(({ customer }, at) => [customer, at + 1]))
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
    table('calls', ['no'], (put) => { for (const { no, customer, at } of calls) put(no, noOf(customer), dayInBerlin(at)) }),
    table('clients', ['id'], (put) => { for (const client of clients) put(client.id, noOf(customerOf(company, client, 'number')), noOf(customerOf(company, client, 'all')), yes(client.written.ref !== null)) }),
    table('claims', ['no'], (put) => { for (const { no, client, order, product, reason, letters, closed, stars } of claims) put(no, clients[client]!.id, letters.length, textOfTime(letters[0]!), closed === null ? null : textOfTime(closed), dayInBerlin(letters[0]!), order === null ? null : FIRST_ORDER_NO + order, product === null ? null : product + 1, reason, stars) }, [['client_id'], ['order_no']]),
    table('returns', ['no'], (put) => { for (const { no, order, arrived, paidBack, cents } of returns) put(no, FIRST_ORDER_NO + order, dayInBerlin(arrived), dayOrNone(paidBack), paidBack === null ? null : money(cents)) }),
    table('shipments', ['order_no'], (put, from, until) => { for (let n = from; n < until; n++) { const { order, carrier, site, sent, arrived, cents } = shipments[n]!; put(FIRST_ORDER_NO + order, carrier, site, dayInBerlin(sent), arrived === null ? null : dayInBerlin(arrived), money(cents)) } }, [], shipments.length),
    table('targets', ['month', 'region'], (put) => { for (const { month, region, euros } of targets) put(`${month}-01`, region, money(euros * 100)) }),
    table('sellers_accounts', ['id'], (put) => { for (const [at, { customer, hasNumber }] of salesforce.entries()) put(at + 1, hasNumber ? noOf(customer) : null, noOf(customer)) }),
    table('opportunities', ['no'], (put) => { for (const { no, customer, stage, cents, closes } of opportunities) put(no, accountOf.get(customer)!, stage, money(cents), textOfDay(closes)) }),
    table('stock', ['product_no', 'site'], (put) => { for (const { no } of products) for (const [at, site] of SITES.entries()) put(no, site, stockOf(no, at)) }),
  ]
}

/** Which regions somebody sees: `set company.regions = 'North,South'`. Without it, all. */
export const REGIONS_SETTING = 'company.regions'
const SEEN = `(coalesce(current_setting('${REGIONS_SETTING}', true), '') = '' or c.region = any(string_to_array(current_setting('${REGIONS_SETTING}', true), ',')))`
/** `number`: only the customers whose number stands in Support and in Salesforce. Otherwise also those that somebody has found by name and address. */
export const MATCH_SETTING = 'company.match'
const FOUND = `case when coalesce(current_setting('${MATCH_SETTING}', true), '') = 'number' then x.by_number else x.customer_no end`
const SEES_ALL = `coalesce(current_setting('${REGIONS_SETTING}', true), '') = ''`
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
  `create view ${schema}.contracts as select k.*, c.name as customer, c.country, c.region from ${schema}.all_contracts k left join ${schema}.customers c on c.no = k.customer_no where c.no is not null or (k.customer_no is null and ${SEES_ALL})`,
  `create view ${schema}.calls as select k.* from ${schema}.all_calls k join ${schema}.customers c on c.no = k.customer_no`,
  // and so is a client whom nobody knows
  `create view ${schema}.clients as select x.id, x.has_ref, c.no as customer_no from ${schema}.all_clients x left join ${schema}.all_customers e on e.no = ${FOUND} left join ${schema}.customers c on c.no = e.no where c.no is not null or (e.no is null and ${SEES_ALL})`,
  `create view ${schema}.claims as select k.*, k.closed_at is null as is_open, x.customer_no, c.name as customer, c.country, c.region, c.branch, c.is_key_account, c.has_left, p.grp from ${schema}.all_claims k join ${schema}.clients x on x.id = k.client_id left join ${schema}.all_customers c on c.no = x.customer_no left join ${schema}.all_products p on p.no = k.product_no`,
  `create view ${schema}.returns as select k.*, o.customer_no, o.country, o.region, o.branch, k.amount * o.to_eur as amount_eur, o.eur as order_eur from ${schema}.all_returns k join ${schema}.every_order o on o.no = k.order_no`,
  // every parcel, also those to our own test accounts
  `create view ${schema}.shipments as select k.*, o.customer_no, o.country, o.region, o.branch, o.is_key_account, o.is_test, o.promised_on, o.eur from ${schema}.all_shipments k join ${schema}.every_order o on o.no = k.order_no`,
  `create view ${schema}.targets as select * from ${schema}.all_targets c where ${SEEN}`,
  `create view ${schema}.opportunities as select k.*, k.stage not like 'Closed%' as is_open, c.no as customer_no, c.name as customer, c.country, c.region, c.branch, c.is_key_account, c.has_left, c.credit_limit from ${schema}.all_opportunities k join ${schema}.all_sellers_accounts x on x.id = k.account join ${schema}.customers c on c.no = ${FOUND}`,
  // of accounts that nobody has matched with a customer, for those who see everything
  `create view ${schema}.nobodys_opportunities as select k.*, k.stage not like 'Closed%' as is_open from ${schema}.all_opportunities k join ${schema}.all_sellers_accounts x on x.id = k.account left join ${schema}.all_customers c on c.no = ${FOUND} where c.no is null and ${SEES_ALL}`,
  `create view ${schema}.stock as select * from ${schema}.all_stock`,
]
export const truthViews = (): string[] => views(TRUTH)

const DIGITS = (text: string): string => `nullif(ltrim(regexp_replace(${text}, '\\D', '', 'g'), '0'), '')::int`
const BERLIN_DAY = (moment: string): string => `(${moment} at time zone 'UTC' at time zone 'Europe/Berlin')::date`
/**
 * The rules of the right map as statements, on tables that lie in one PostgreSQL. What no rule can find are the clients whose name has a letter too few: somebody
 * looked at each pair and said yes, and these decisions are the only thing that comes out of the truth here.
 */
export const fromSources = (company: Company): string[] => [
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
  `create table ${SOURCES}.decided (client_id, customer_no) as values ${company.clients.flatMap(({ id, match, customer }) => (match === 'doubtful' ? [`(${id}, ${company.customers[customer!]!.no})`] : [])).join(', ')}`,
  // the first word of the name and the code of the town: both are in both systems, whatever somebody did to the rest
  `create table ${SOURCES}.all_clients as select c.id, n.no as by_number, coalesce(n.no, m.no, d.customer_no) as customer_no, c.ref is not null as has_ref from support.clients c left join ${SOURCES}.all_customers n on n.no = ${DIGITS('c.ref')}
     left join (select a.customer_no as no, lower(split_part(name, ' ', 1)) as word, postal_code from crm.accounts join ${SOURCES}.accounts a using (account_no) where merged_into is null) m on c.ref is null and m.word = lower(split_part(c.name, ' ', 1)) and m.postal_code = c.zip
     left join ${SOURCES}.decided d on c.ref is null and d.client_id = c.id`,
  `create table ${SOURCES}.all_claims as select k.*, o.no as order_no from (select claim_no as no, client_id, count(*)::int as letters, min(written_at) as opened_at, max(closed_at) as closed_at, ${BERLIN_DAY('min(written_at)')} as written_on, ${DIGITS('max(order_ref)')} as ref, ${DIGITS('max(item)')} as product_no, max(reason) as reason, max(stars) as stars
     from support.claims group by 1, 2) k left join ${SOURCES}.all_orders o on o.no = k.ref`,
  `create table ${SOURCES}.all_returns as select ${DIGITS('w."RETURN_NO"')} as no, w."ORDER_NO" as order_no, ${BERLIN_DAY('w."ARRIVED_AT"')} as arrived_on, r."BUDAT" as paid_back_on, r."BETRAG" as amount from "LOGISTICS"."RETURNS" w left join dbo."ZRUECK" r on r."RUECKNR" = w."RETURN_NO"`,
  `create table ${SOURCES}.all_shipments as select "ORDER_NO" as order_no, "CARRIER" as carrier, "SITE" as site, ${BERLIN_DAY('"SENT_AT"')} as sent_on, ${BERLIN_DAY('"ARRIVED_AT"')} as arrived_on, "COST_EUR" as cost from "LOGISTICS"."SHIPMENTS"`,
  `create view ${SOURCES}.all_targets as select "MONTH" as month, initcap("REGION") as region, "TARGET_EUR" as eur from "LOGISTICS"."TARGETS"`,
  `create table ${SOURCES}.all_sellers_accounts as select f."Id" as id, n.no as by_number, coalesce(n.no, m.no) as customer_no from salesforce."Account" f left join ${SOURCES}.all_customers n on n.no = ${DIGITS('f."AccountNumber"')}
     left join crm.accounts c on f."AccountNumber" is null and c.name = f."Name" and c.merged_into is null left join ${SOURCES}.all_customers m on m.no = ${DIGITS('c.account_no')}`,
  `create view ${SOURCES}.all_opportunities as select "Id" as no, "AccountId" as account, "StageName" as stage, "Amount" as eur, "CloseDate" as closes_on from salesforce."Opportunity"`,
  `create view ${SOURCES}.all_stock as select ${DIGITS('"MATNR"')} as product_no, "LGORT" as site, "LABST" as pieces from dbo."MARD"`,
  ...['customers (no)', 'products (no)', 'clients (id)', 'claims (client_id)', 'claims (order_no)', 'returns (order_no)', 'shipments (order_no)', 'orders (no)', 'orders (customer_no)', 'orders (ordered_on)', 'order_lines (order_no)', 'invoices (order_no)'].map((place) => `create index on ${SOURCES}.all_${place}`),
  ...['customers', 'products', 'orders', 'order_lines', 'invoices', 'clients', 'claims', 'returns', 'shipments'].map((name) => `analyze ${SOURCES}.all_${name}`),
  ...views(SOURCES),
]
