/**
 * DRF-2 (#2447): a made-up company whose numbers stand in 14 views of two systems. What each view has to give is counted here, without any SQL.
 *
 * ERP: `sales_orders`, `deliveries`, `invoices`. Nine views, one of them over a view over a view, two of which count the margin in different ways, one for 2024 alone, and one with amounts in two
 * currencies. CRM: `accounts`, `tickets`, `deals`, and five views, one of them longer than anybody keeps.
 */
import { type Shop, table } from './draft-world.ts'

const DAY_MS = 86_400_000
const today = new Date().toISOString().slice(0, 10)
/** The first day of the month so many months before this one. */
export const monthBefore = (months: number): string => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - months, 1)).toISOString().slice(0, 10)
const later = (day: string, days: number): string => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10)
/** The last month that the view of an old year shows. By the clock and not by its name: the orders go back 30 months, whenever this runs. */
export const OLD = { from: monthBefore(25), to: later(monthBefore(24), -1) }
export const LAST = { from: monthBefore(1), to: later(monthBefore(0), -1) }

const MONTHS = 30
/** Cents, so that nothing is rounded here. */
export const orders = Array.from({ length: 900 }, (_, at) => {
  const month = monthBefore(at % MONTHS)
  const net = 1_999 + ((at * 7_919) % 250_000)
  return { id: `O-${5_200_000 + at * 13}`, customer: `C-${1_300 + (at % 80)}`, ordered_on: later(month, at % 27), state: ['done', 'done', 'open', 'cancelled'][at % 4]!, rep: ['editor@a.test', 'owner@a.test'][Math.floor(at / MONTHS) % 2]!, net, cost: Math.floor(net * 0.6) + (at % 50) }
}).filter(({ ordered_on }) => ordered_on <= today)
export const deliveries = orders.filter(({ state }) => state === 'done').map(({ id, ordered_on }, at) => ({ id: `L-${at + 1}`, order_id: id, promised_on: later(ordered_on, 3), delivered_on: later(ordered_on, at % 5 === 0 ? 6 : 2) })).filter(({ delivered_on }) => delivered_on <= today)
const invoices = orders.slice(0, 400).map(({ id, net, ordered_on }, at) => ({ id: `I-${at + 1}`, order_id: id, amount: net / 100, currency: at % 5 === 0 ? 'USD' : 'EUR', billed_on: ordered_on }))
export const tickets = Array.from({ length: 500 }, (_, at) => ({ id: `T-${9_100 + at}`, account_id: `C-${1_300 + (at % 80)}`, opened_on: later(monthBefore(at % 12), at % 26), priority: ['low', 'normal', 'urgent'][at % 3] })).filter(({ opened_on }) => opened_on <= today)
export const deals = Array.from({ length: 240 }, (_, at) => ({ id: `D-${700 + at}`, account_id: `C-${1_300 + (at % 80)}`, stage: ['open', 'won', 'lost'][at % 3]!, worth: 1_000 + ((at * 631) % 9_000), seller: ['Ines', 'Jonas'][at % 2]! }))

/** In euros with two digits, as the database writes it. */
const euros = (cents: number): string => (cents / 100).toFixed(2).replace(/\.?0+$/, '')
const sum = (rows: readonly number[]): number => rows.reduce((all, one) => all + one, 0)
const inLast = ({ ordered_on }: { ordered_on: string }) => ordered_on >= LAST.from && ordered_on <= LAST.to
const real = orders.filter((one) => inLast(one) && one.state !== 'cancelled')
const late = deliveries.filter(({ delivered_on }) => delivered_on >= LAST.from && delivered_on <= LAST.to)
/** For the month before this one, by the name that the column of the view has. */
export const KNOWN = {
  UMSATZ_EUR: euros(sum(real.map(({ net }) => net))), AUFTRAEGE: String(real.length),
  MARGE_EUR: euros(sum(real.map(({ net, cost }) => net - cost))), MARGE_EUR_ALT: euros(sum(orders.filter(inLast).map(({ net, cost }) => net - cost))),
  PUENKTLICH_PCT: (100 * late.filter(({ delivered_on, promised_on }) => delivered_on <= promised_on).length) / late.length, LIEFERUNGEN: String(late.length),
  TICKETS: String(tickets.filter(({ opened_on }) => opened_on >= LAST.from && opened_on <= LAST.to).length), OFFEN_EUR: String(sum(deals.filter(({ stage }) => stage === 'open').map(({ worth }) => worth))),
}

const view = async ({ admin, reader }: Shop, name: string, query: string) => { await admin.query(`create view sales."${name}" as ${query}; grant select on sales."${name}" to ${reader}`) }
const MONTH = `to_char(ordered_on, 'YYYY-MM')`

export const ERP = {
  tables: ['sales_orders', 'deliveries', 'invoices', 'v_sales_month', 'v_margin', 'v_margin_alt', 'v_delivery_month', 'v_orders_real', 'v_orders_year', 'v_revenue', 'v_kpi_2024', 'v_billed'],
  async fill(shop: Shop) {
    await table(shop, 'sales_orders', { id: 'text primary key', customer: 'text', ordered_on: 'date', state: 'text', rep: 'text', net: 'numeric(12, 2)', cost: 'numeric(12, 2)' }, orders.map((one) => ({ ...one, net: one.net / 100, cost: one.cost / 100 })), 'Orders of our customers')
    await table(shop, 'deliveries', { id: 'text primary key', order_id: 'text references sales.sales_orders(id)', promised_on: 'date', delivered_on: 'date' }, deliveries)
    await table(shop, 'invoices', { id: 'text primary key', order_id: 'text references sales.sales_orders(id)', amount: 'numeric(12, 2)', currency: 'text', billed_on: 'date' }, invoices)
    await view(shop, 'v_sales_month', `select ${MONTH} as "MONAT", sum(net) as "UMSATZ_EUR", count(*) as "AUFTRAEGE" from sales.sales_orders where state <> 'cancelled' group by 1`)
    await view(shop, 'v_margin', `select ${MONTH} as "MONAT", sum(net - cost) as "MARGE_EUR" from sales.sales_orders where state <> 'cancelled' group by 1`)
    await view(shop, 'v_margin_alt', `select ${MONTH} as "MONAT", sum(net - cost) as "MARGE_EUR" from sales.sales_orders group by 1`)
    await view(shop, 'v_delivery_month', `select date_trunc('month', delivered_on)::date as month, count(*) as "LIEFERUNGEN", 100.0 * sum(case when delivered_on <= promised_on then 1 else 0 end) / count(*) as "PUENKTLICH_PCT" from sales.deliveries group by 1`)
    // the same turnover under another name, over a view over a view
    await view(shop, 'v_orders_real', `select id, customer, ordered_on, net from sales.sales_orders where state <> 'cancelled'`)
    await view(shop, 'v_orders_year', `select id, ordered_on, net, extract(year from ordered_on)::int as year from sales.v_orders_real`)
    await view(shop, 'v_revenue', `select year, sum(net) as "NET_REVENUE" from sales.v_orders_year group by year`)
    await view(shop, 'v_kpi_2024', `select ${MONTH} as "MONAT", count(distinct customer) as "AKTIVE_KUNDEN" from sales.sales_orders where ordered_on <= date '${OLD.to}' group by 1`)
    await view(shop, 'v_billed', `select date_trunc('month', billed_on)::date as month, sum(amount) as billed from sales.invoices group by 1`)
  },
}
export const CRM = {
  tables: ['accounts', 'tickets', 'deals', 'v_tickets_month', 'v_open_deals', 'v_sellers', 'v_ranks', 'v_long'],
  async fill(shop: Shop) {
    await table(shop, 'accounts', { id: 'text primary key', name: 'text', city: 'text' }, Array.from({ length: 80 }, (_, at) => ({ id: `C-${1_300 + at}`, name: `Quittenhof Leuchten ${at * 7}`, city: ['Köln', 'Bremen'][at % 2] })), 'Companies that buy from us')
    await table(shop, 'tickets', { id: 'text primary key', account_id: 'text references sales.accounts(id)', opened_on: 'date', priority: 'text' }, tickets)
    await table(shop, 'deals', { id: 'text primary key', account_id: 'text references sales.accounts(id)', stage: 'text', worth: 'numeric(12, 2)', seller: 'text' }, deals)
    await view(shop, 'v_tickets_month', `select date_trunc('month', opened_on)::date as month, count(*) as "TICKETS" from sales.tickets group by 1`)
    await view(shop, 'v_open_deals', `select sum(worth) as "OFFEN_EUR" from sales.deals where stage = 'open'`)
    await view(shop, 'v_sellers', `select seller, avg(worth) as "DURCHSCHNITT_DEAL_EUR" from sales.deals where stage = 'won' group by seller`)
    await view(shop, 'v_ranks', `select id, rank() over (order by worth desc) as place from sales.deals`)
    await view(shop, 'v_long', `select priority, ${Array.from({ length: 800 }, (_, at) => `count(*) filter (where opened_on = date '2026-01-01' + ${at}) as day_${at}`).join(', ')} from sales.tickets group by priority`)
  },
}

/** A name of a customer, an order or a person in a source: nothing that is kept may have one. */
export const OF_A_ROW = /O-5\d{6}|Quittenhof|T-9\d{3}|\bInes\b|\bJonas\b/
