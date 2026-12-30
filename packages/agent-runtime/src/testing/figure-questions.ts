/**
 * Questions that people ask the made-up company of `figures.ts` on 1 June 2027, and what is right (DAT-5). Each answer is counted here from the rows with nothing
 * of the programs that are tested: not the map, not the numbers with one meaning, and no SQL. `query` is what a model may write, in the ways in which models
 * write: a program of a test says it in the place of one (`answers`), and a real model is held against the same answers (`isRight`).
 */
import { type FigureRow, type FigureRows, SALES_PEOPLE } from './figures.ts'

export type FigureLine = Array<string | null>
export type FigureRole = 'finance-lead' | 'sales-de' | 'sales-at' | 'sales-person' | 'care'
export interface FigureQuestion {
  asks: string
  query: string
  /** The model writes this first, and hears why it cannot be asked. */
  first?: string
  /** Who asks. Left out: the finance lead, who sees every row. */
  who?: FigureRole
  /** The lines that have to be there, in any order. They can hold more columns, and in other places. */
  right(seen: FigureRows): FigureLine[]
  /** Other lines that are right too, where the words of the question can mean two things. */
  orRight?(seen: FigureRows): FigureLine[][]
  /** It says "and" or "the same", so it is asked behind the one before, in the same conversation. */
  follows?: true
}

const HAMBURG = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' })
/** The day by the clock of Hamburg. */
const day = (at: FigureRow[string]): string => HAMBURG.format(new Date(String(at)))
const daysFrom = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
/** `2027-W09` */
function week(of: string): string {
  const thursday = new Date(Date.parse(of) + (3 - ((new Date(of).getUTCDay() + 6) % 7)) * 86_400_000)
  const year = thursday.getUTCFullYear()
  return `${year}-W${String(1 + Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * 86_400_000))).padStart(2, '0')}`
}
const quarter = (of: string): string => `${of.slice(0, 4)}-Q${Math.ceil(Number(of.slice(5, 7)) / 3)}`

const cents = (amount: FigureRow[string]): bigint => { const [whole, behind = ''] = String(amount).split('.'); return BigInt(`${whole}${behind.padEnd(2, '0')}`) }
const money = (sum: bigint): string => `${sum < 0n ? '-' : ''}${(sum < 0n ? -sum : sum) / 100n}.${String((sum < 0n ? -sum : sum) % 100n).padStart(2, '0')}`
const sumOf = (rows: readonly FigureRow[], field: string): string => money(rows.reduce((sum, row) => sum + cents(row[field]!), 0n))
const mean = (values: readonly number[]): string => String(values.reduce((sum, value) => sum + value, 0) / values.length)
const part = (some: number, all: number): string => String((100 * some) / all)
const count = (rows: readonly unknown[]): string => String(rows.length)
const by = (rows: readonly FigureRow[], key: (row: FigureRow) => FigureRow[string], ...values: Array<(rows: FigureRow[]) => string | null>): FigureLine[] =>
  [...Map.groupBy(rows, key)].map(([name, of]) => [name === null ? null : String(name), ...values.map((value) => value(of))])
const most = (lines: FigureLine[], how: number, at = 1): FigureLine[] => lines.toSorted((a, b) => Number(cents(b[at]!) - cents(a[at]!))).slice(0, how)

const amount = (rows: readonly FigureRow[]): string => sumOf(rows, 'net_amount')
const ordered = (row: FigureRow): string => day(row.order_day)
/** The orders that count, of these days. */
const sold = ({ order }: FigureRows, from = '', to = '9999'): FigureRow[] => order.filter((row) => row.state !== 'cancelled' && ordered(row) >= from && ordered(row).slice(0, to.length) <= to)
const all = ({ order }: FigureRows, from = '', to = '9999'): FigureRow[] => order.filter((row) => ordered(row) >= from && ordered(row).slice(0, to.length) <= to)
const buyer = (rows: FigureRows) => { const of = new Map(rows.customer.map((row) => [row.customer_no, row])); return (row: FigureRow): FigureRow => of.get(row.customer)! }
/** The lines of these orders, each with its product. */
const linesOf = (rows: FigureRows, orders: readonly FigureRow[]): Array<{ line: FigureRow; product: FigureRow }> => {
  const [of, ids] = [new Map(rows.product.map((row) => [row.product_no, row])), new Set(orders.map((row) => row.order_no))]
  return rows['order-line'].filter((line) => ids.has(line.order_no!)).map((line) => ({ line, product: of.get(line.product!)! }))
}
const dach = (row: FigureRow): boolean => ['DE', 'AT', 'CH'].includes(String(row.region))
const bySize = (orders: readonly FigureRow[]): string[] => { const of = orders.map((row) => cents(row.net_amount!)); return [of.filter((one) => one < 100_000n), of.filter((one) => one >= 100_000n && one <= 300_000n), of.filter((one) => one > 300_000n)].map(count) }
const leastAndMost = (orders: readonly FigureRow[]): FigureLine[] =>
  by(orders, ({ region }) => region!, ...[-1, 0].map((at) => (rows: FigureRow[]) => String(rows.toSorted((a, b) => Number(cents(b.net_amount!) - cents(a.net_amount!))).at(at)!.net_amount)))
const customersCalled = ({ customer }: FigureRows, is: (name: string) => boolean): FigureLine[] =>
  customer.filter(({ name }) => is(String(name))).map(({ name, since, city }) => [String(name), String(since), city === null ? null : String(city)])
const shippedIn = ({ order }: FigureRows, from: string, to: string): FigureRow[] => order.filter(({ state, shipped_day: at }) => state === 'shipped' && at !== null && String(at) >= from && String(at) <= to)
const onTime = (rows: readonly FigureRow[]): string => part(rows.filter((row) => String(row.shipped_day) <= String(row.promised_day)).length, rows.length)
const TODAY = '2027-06-01'

/** What a person sees of all rows, by the words of the map: a sales person the orders of their customers, and the others those of a country. */
export function seenBy(rows: FigureRows, who: FigureRole, email: string = SALES_PEOPLE[0]): FigureRows {
  const nothing = { customer: [], product: [], order: [], 'order-line': [], invoice: [], complaint: [] }
  if (who === 'finance-lead') return rows
  if (who === 'care') return { ...nothing, complaint: rows.complaint }
  const isTheirs = (row: FigureRow): boolean => (who === 'sales-person' ? row.sales_person === email : row.region === (who === 'sales-de' ? 'DE' : 'AT'))
  return { ...nothing, customer: rows.customer, product: rows.product, order: rows.order.filter(isTheirs) }
}

export const FIGURE_QUESTIONS: readonly FigureQuestion[] = [
  { asks: 'What was our turnover last year?', query: "SELECT turnover FROM order WHERE during('last year')", right: (r) => [[amount(sold(r, '2026-01-01', '2026-12-31'))]] },
  {
    asks: 'How did turnover in DACH change by month this year, compared with last year?', query: "SELECT date_trunc('month', order_day) AS month, turnover FROM order WHERE region = 'DACH' AND during('this year', 'last year') GROUP BY 1 ORDER BY 1",
    right: (r) => by(sold(r, '2026-01-01').filter(dach), (row) => ordered(row).slice(0, 7), amount),
    // the whole last year, or as far as this one has come
    orRight: (r) => [by([...sold(r, '2026-01-01', '2026-06-01'), ...sold(r, '2027-01-01')].filter(dach), (row) => ordered(row).slice(0, 7), amount)],
  },
  { asks: 'Turnover by country last year, please.', query: "SELECT region, turnover FROM order WHERE during('last year') GROUP BY region ORDER BY turnover DESC", right: (r) => by(sold(r, '2026-01-01', '2026-12-31'), ({ region }) => region!, amount) },
  {
    asks: 'Which five customers bought the most last year?', first: "SELECT customer.name, sum(net_amount) FROM order JOIN customer ON order.customer = customer.id WHERE during('last year') GROUP BY customer.name ORDER BY 2 DESC LIMIT 5",
    query: "SELECT c.name, turnover FROM order o JOIN customer c ON o.customer = c.customer_no WHERE during('last year') GROUP BY c.name ORDER BY turnover DESC LIMIT 5", right: (r) => most(by(sold(r, '2026-01-01', '2026-12-31'), (row) => buyer(r)(row).name!, amount), 5),
  },
  { asks: 'How many orders came in last month?', query: "SELECT count(*) FROM order WHERE during(order_day, 'last month')", right: (r) => [[count(all(r, '2027-05-01', '2027-05-31'))]] },
  { asks: 'How many orders are still open?', query: "SELECT count(*) AS open_orders FROM order WHERE state = 'open'", right: (r) => [[count(r.order.filter(({ state }) => state === 'open'))]] },
  { asks: 'What is an order worth on average this year?', query: "SELECT average_order FROM order WHERE during('this year')", right: (r) => [[mean(sold(r, '2027-01-01').map((row) => Number(row.net_amount)))]] },
  { asks: 'How many of our orders left the house on time last quarter, in percent?', query: "SELECT orders_on_time FROM order WHERE during('last quarter')", right: (r) => [[onTime(shippedIn(r, '2027-01-01', '2027-03-31'))]] },
  { asks: 'Wie viel Umsatz haben wir im ersten Quartal 2026 in Österreich gemacht?', query: "SELECT turnover FROM order WHERE region = 'Austria' AND during('2026-Q1')", right: (r) => [[amount(sold(r, '2026-01-01', '2026-03-31').filter(({ region }) => region === 'AT'))]] },
  {
    asks: 'Wie verteilt sich der Umsatz des letzten Jahres auf die Kundensegmente?', query: "SELECT c.segment, turnover FROM order o JOIN customer c ON o.customer = c.customer_no WHERE during('last year') GROUP BY c.segment",
    right: (r) => by(sold(r, '2026-01-01', '2026-12-31'), (row) => buyer(r)(row).segment!, amount),
  },
  {
    asks: 'How many pieces of each product group were ordered in 2026?', first: "SELECT p.group, sum(pieces) FROM order_line l, product p WHERE l.product = p.product_no AND year(l.order_day) = 2026 GROUP BY p.group",
    query: "SELECT p.group, pieces_sold FROM order_line l JOIN product p ON l.product = p.product_no JOIN order o ON l.order_no = o.order_no WHERE during(o.order_day, '2026') GROUP BY p.group",
    right: (r) => by(linesOf(r, all(r, '2026-01-01', '2026-12-31')).map(({ line, product }) => ({ ...line, group: product.group! })), ({ group }) => group!, (rows) => String(rows.reduce((sum, { pieces }) => sum + Number(pieces), 0))),
  },
  { asks: 'How many new customers did we win in 2026?', query: "SELECT new_customers FROM customer WHERE during('2026')", right: (r) => [[count(r.customer.filter(({ since }) => String(since).startsWith('2026')))]] },
  { asks: 'New customers for each year?', query: "SELECT date_trunc('year', since) AS year, new_customers FROM customer GROUP BY 1 ORDER BY 1", right: (r) => by(r.customer, ({ since }) => String(since).slice(0, 4), count) },
  {
    asks: 'How long do complaints stay open, by reason?', query: 'SELECT reason, days_to_answer FROM complaint GROUP BY reason ORDER BY 2 DESC',
    right: (r) => by(r.complaint.filter(({ closed }) => closed !== null), ({ reason }) => reason!, (rows) => mean(rows.map(({ opened, closed }) => daysFrom(day(opened), day(closed))))),
  },
  { asks: 'How many complaints is somebody working on right now?', query: 'SELECT count(*) FROM complaint WHERE closed IS NULL', right: (r) => [[count(r.complaint.filter(({ closed }) => closed === null))]] },
  { asks: 'What do customers complain about this year? Count them by reason.', query: "SELECT reason, count(*) AS complaints FROM complaint WHERE during(opened, 'this year') GROUP BY reason ORDER BY complaints DESC", right: (r) => by(r.complaint.filter(({ opened }) => day(opened) >= '2027'), ({ reason }) => reason!, count) },
  { asks: 'How much money are we still waiting for, in each currency?', query: 'SELECT currency, sum(amount) AS open_amount, count(*) AS invoices FROM invoice WHERE paid_day IS NULL GROUP BY currency', right: (r) => by(r.invoice.filter(({ paid_day }) => paid_day === null), ({ currency }) => currency!, (rows) => sumOf(rows, 'amount')) },
  {
    asks: 'Which invoices are overdue, summed up by currency?', first: 'SELECT sum(amount) FROM invoice WHERE paid_day IS NULL AND due_day < current_date', query: 'SELECT currency, sum(amount) FROM invoice WHERE paid_day IS NULL AND due_day < current_date GROUP BY currency',
    right: (r) => by(r.invoice.filter(({ paid_day, due_day }) => paid_day === null && String(due_day) < TODAY), ({ currency }) => currency!, (rows) => sumOf(rows, 'amount')),
  },
  {
    asks: 'Show me the ten largest invoices in euros that nobody has paid.', query: "SELECT invoice_no, amount, due_day FROM invoice WHERE paid_day IS NULL AND currency = 'EUR' ORDER BY amount DESC LIMIT 10",
    right: (r) => most(r.invoice.filter(({ paid_day, currency }) => paid_day === null && currency === 'EUR').map(({ invoice_no, amount: of }) => [String(invoice_no), String(of)]), 10),
  },
  { asks: 'Which customers are on the black list?', query: 'SELECT name FROM customer WHERE blocked ORDER BY name', right: (r) => r.customer.filter(({ blocked }) => blocked === true).map(({ name }) => [String(name)]) },
  { asks: 'In which cities are our customers, and how many in each?', query: 'SELECT city, count(*) FROM customer GROUP BY city ORDER BY 2 DESC', right: (r) => by(r.customer, ({ city }) => city!, count) },
  { asks: 'For how many customers do we not know the city?', query: 'SELECT count(*) FROM customer WHERE city IS NULL', right: (r) => [[count(r.customer.filter(({ city }) => city === null))]] },
  {
    asks: 'List the orders of last month above EUR 3,000.', first: "SELECT * FROM order WHERE net_amount > 3000 AND during(order_day, 'last month')", query: "SELECT order_no, order_day, net_amount FROM order WHERE net_amount > 3000 AND during(order_day, 'last month') ORDER BY net_amount DESC",
    right: (r) => all(r, '2027-05-01', '2027-05-31').filter((row) => cents(row.net_amount!) > 300_000n).map((row) => [String(row.order_no), String(row.net_amount)]),
  },
  { asks: 'What share of the orders of 2026 was cancelled?', query: "SELECT 100 * count(*) FILTER (WHERE state = 'cancelled') / count(*) AS cancelled_share FROM order WHERE during(order_day, '2026')", right: (r) => { const of = all(r, '2026-01-01', '2026-12-31'); return [[part(of.filter(({ state }) => state === 'cancelled').length, of.length)]] } },
  { asks: 'How much money did we lose to cancelled orders in 2026, by country?', query: "SELECT region, sum(net_amount) FROM order WHERE state = 'cancelled' AND year(order_day) = 2026 GROUP BY region", right: (r) => by(all(r, '2026-01-01', '2026-12-31').filter(({ state }) => state === 'cancelled'), ({ region }) => region!, amount) },
  { asks: 'On which day of the week do we get the most orders? Show all seven for last year.', query: "SELECT weekday(order_day) AS weekday, count(*) AS orders FROM order WHERE during(order_day, 'last year') GROUP BY 1 ORDER BY 2 DESC", right: (r) => by(all(r, '2026-01-01', '2026-12-31'), (row) => new Date(ordered(row)).getUTCDay() || 7, count) },
  { asks: 'Umsatz pro Quartal seit Anfang 2025', query: "SELECT date_trunc('quarter', order_day) AS quartal, turnover FROM order WHERE order_day >= '2025-01-01' GROUP BY 1 ORDER BY 1", right: (r) => by(sold(r), (row) => quarter(ordered(row)), amount) },
  { asks: 'What was our best month last year?', query: "SELECT date_trunc('month', order_day) AS month, turnover FROM order WHERE during('last year') GROUP BY 1 ORDER BY 2 DESC LIMIT 1", right: (r) => most(by(sold(r, '2026-01-01', '2026-12-31'), (row) => ordered(row).slice(0, 7), amount), 1) },
  { asks: 'What are our ten most expensive products?', query: 'SELECT name, list_price FROM product ORDER BY list_price DESC LIMIT 10', right: (r) => most(r.product.map(({ name, list_price }) => [String(name), String(list_price)]), 10) },
  { asks: 'How many different customers ordered something in 2026?', query: "SELECT count(DISTINCT customer) FROM order WHERE during(order_day, '2026')", right: (r) => [[count([...new Set(all(r, '2026-01-01', '2026-12-31').map(({ customer }) => customer))])]] },
  { asks: 'How many pieces does an order line have on average?', query: 'SELECT avg(pieces) FROM order_line', right: (r) => [[mean(r['order-line'].map(({ pieces }) => Number(pieces)))]] },
  {
    asks: 'What did we sell in pumps in 2026, in euros? Leave out what was cancelled.', first: "SELECT turnover FROM order JOIN product ON true WHERE group = 'pumps'",
    query: "SELECT sum(l.line_amount) AS pumps FROM order_line l JOIN product p ON l.product = p.product_no JOIN order o ON l.order_no = o.order_no WHERE p.group = 'pumps' AND o.state <> 'cancelled' AND during(o.order_day, '2026')",
    right: (r) => [[sumOf(linesOf(r, sold(r, '2026-01-01', '2026-12-31')).filter(({ product }) => product.group === 'pumps').map(({ line }) => line), 'line_amount')]],
  },
  {
    asks: 'And the same for every product group?', follows: true, query: "SELECT p.group, sum(l.line_amount) AS amount FROM order_line l JOIN product p ON l.product = p.product_no JOIN order o ON l.order_no = o.order_no WHERE o.state <> 'cancelled' AND during(o.order_day, '2026') GROUP BY p.group",
    right: (r) => by(linesOf(r, sold(r, '2026-01-01', '2026-12-31')).map(({ line, product }) => ({ ...line, group: product.group! })), ({ group }) => group!, (rows) => sumOf(rows, 'line_amount')),
  },
  {
    asks: 'Which products do customers complain about, and how often?', query: 'SELECT p.name, count(*) FROM complaint k JOIN product p ON k.about_no = p.product_no GROUP BY p.name ORDER BY 2 DESC',
    right: (r) => by(r.complaint.filter(({ about }) => about === 'product').map(({ about_no }) => r.product.find(({ product_no }) => product_no === about_no)!), ({ name }) => name!, count),
  },
  {
    asks: 'From which countries come the complaints about orders?', query: 'SELECT o.region, count(*) AS complaints FROM complaint k JOIN order o ON k.about_no = o.order_no GROUP BY o.region',
    right: (r) => by(r.complaint.filter(({ about }) => about === 'order').map(({ about_no }) => r.order.find(({ order_no }) => order_no === about_no)!), ({ region }) => region!, count),
  },
  { asks: 'How many days passed between order and dispatch on average in 2026?', query: "SELECT avg(days_between(order_day, shipped_day)) FROM order WHERE during(order_day, '2026')", right: (r) => [[mean(all(r, '2026-01-01', '2026-12-31').filter(({ shipped_day }) => shipped_day !== null).map((row) => daysFrom(ordered(row), String(row.shipped_day))))]] },
  { asks: 'How many deliveries were late this year?', query: "SELECT count(*) FROM order WHERE shipped_day > promised_day AND during(shipped_day, 'this year')", right: (r) => [[count(shippedIn(r, '2027-01-01', '2027-12-31').filter((row) => String(row.shipped_day) > String(row.promised_day)))]] },
  { asks: 'On-time deliveries by country in 2026, the worst first.', query: "SELECT region, orders_on_time FROM order WHERE during('2026') GROUP BY region ORDER BY 2", right: (r) => by(shippedIn(r, '2026-01-01', '2026-12-31'), ({ region }) => region!, onTime) },
  { asks: 'What did we turn over last week?', query: "SELECT turnover FROM order WHERE during('last week')", right: (r) => [[amount(sold(r, '2027-05-24', '2027-05-30'))]] },
  { asks: 'And yesterday?', follows: true, query: "SELECT turnover FROM order WHERE during('yesterday')", right: (r) => [[amount(sold(r, '2027-05-31', '2027-05-31'))]] },
  { asks: 'Umsatz der letzten 30 Tage?', query: "SELECT turnover FROM order WHERE during('last 30 days')", right: (r) => [[amount(sold(r, '2027-05-02', '2027-05-31'))]] },
  {
    asks: 'Are we ahead of last year up to today?', query: "SELECT year(order_day) AS year, turnover FROM order WHERE during('this year to date', 'last year to date') GROUP BY 1 ORDER BY 1",
    right: (r) => [['2026', amount(sold(r, '2026-01-01', '2026-06-01'))], ['2027', amount(sold(r, '2027-01-01', '2027-06-01'))]],
  },
  { asks: 'How many orders came in on the last day of 2026?', query: "SELECT count(*) FROM order WHERE order_day = '2026-12-31'", right: (r) => [[count(all(r, '2026-12-31', '2026-12-31'))]] },
  { asks: 'And on New Year 2027?', follows: true, query: "SELECT count(*) FROM order WHERE during(order_day, '2027-01-01')", right: (r) => [[count(all(r, '2027-01-01', '2027-01-01'))]] },
  { asks: 'Orders per week in March 2027', query: "SELECT date_trunc('week', order_day) AS week, count(*) FROM order WHERE during(order_day, '2027-03') GROUP BY 1 ORDER BY 1", right: (r) => by(all(r, '2027-03-01', '2027-03-31'), (row) => week(ordered(row)), count) },
  {
    asks: 'How many orders are below EUR 1,000, how many from there up to EUR 3,000, and how many above?', query: "SELECT CASE WHEN net_amount < 1000 THEN 'below 1,000' WHEN net_amount <= 3000 THEN 'up to 3,000' ELSE 'above' END AS size, count(*) FROM order GROUP BY 1",
    right: ({ order }) => bySize(order).map((size) => [size]),
    // three lines, or one with three columns
    orRight: ({ order }) => [[bySize(order)]],
  },
  { asks: 'What was the largest order that we ever had?', query: 'SELECT order_no, net_amount FROM order ORDER BY net_amount DESC LIMIT 1', right: (r) => most(r.order.map(({ order_no, net_amount }) => [String(order_no), String(net_amount)]), 1) },
  { asks: "How much did O'Neill Pumps buy last year, in euros?", query: "SELECT turnover FROM order o JOIN customer c ON o.customer = c.customer_no WHERE c.name = 'O''Neill Pumps' AND during('last year')", right: (r) => [[amount(sold(r, '2026-01-01', '2026-12-31').filter((row) => buyer(r)(row).name === "O'Neill Pumps"))]] },
  {
    asks: 'How many orders have we ever had from 100% Dicht?', query: "SELECT count(*) FROM order o JOIN customer c ON o.customer = c.customer_no WHERE contains(c.name, '100% Dicht')",
    right: (r) => [[count(r.order.filter((row) => String(buyer(r)(row).name).includes('100% Dicht')))]],
    // there are also "100% Dicht 2" and "100% Dicht 3"
    orRight: (r) => [[[count(r.order.filter((row) => buyer(r)(row).name === '100% Dicht'))]]],
  },
  {
    asks: 'Seit wann ist Café Zürich Kunde, und wo sitzen sie?', query: "SELECT name, since, city FROM customer WHERE name = 'Café Zürich'", right: (r) => customersCalled(r, (name) => name === 'Café Zürich'),
    // with those beside it that are called nearly the same
    orRight: (r) => [customersCalled(r, (name) => name.startsWith('Café Zürich'))],
  },
  { asks: 'What is due in June 2027, by currency?', query: "SELECT currency, sum(amount) FROM invoice WHERE during(due_day, 'this month') GROUP BY currency", right: (r) => by(r.invoice.filter(({ due_day }) => String(due_day).startsWith('2027-06')), ({ currency }) => currency!, (rows) => sumOf(rows, 'amount')) },
  { asks: 'How many invoices of 2026 were paid too late?', query: "SELECT count(*) FROM invoice WHERE paid_day > due_day AND during(due_day, '2026')", right: (r) => [[count(r.invoice.filter(({ due_day, paid_day }) => String(due_day).startsWith('2026') && paid_day !== null && String(paid_day) > String(due_day)))]] },
  { asks: 'Turnover by month and country this year', query: "SELECT date_trunc('month', order_day) AS month, region, turnover FROM order WHERE during('this year') GROUP BY 1, region ORDER BY 1, 2", right: (r) => [...Map.groupBy(sold(r, '2027-01-01'), (row) => `${ordered(row).slice(0, 7)} ${row.region}`)].map(([name, rows]) => [...name.split(' '), amount(rows)]) },
  {
    asks: 'What are the smallest and the largest order in each country?', query: 'SELECT region, min(net_amount), max(net_amount) FROM order GROUP BY region',
    right: (r) => leastAndMost(r.order),
    // without those that were cancelled, as in the turnover
    orRight: (r) => [leastAndMost(sold(r))],
  },
  { asks: 'What did our key accounts bring in last year?', query: "SELECT turnover FROM order o JOIN customer c ON o.customer = c.customer_no WHERE c.segment = 'key accounts' AND during('last year')", right: (r) => [[amount(sold(r, '2026-01-01', '2026-12-31').filter((row) => buyer(r)(row).segment === 'key'))]] },
  // of people who see only some of the rows
  { asks: 'What was my turnover last year?', who: 'sales-de', query: "SELECT turnover FROM order WHERE during('last year')", right: (r) => [[amount(sold(r, '2026-01-01', '2026-12-31'))]] },
  { asks: 'Turnover by country, all years', who: 'sales-at', query: 'SELECT region, turnover FROM order GROUP BY region', right: (r) => by(sold(r), ({ region }) => region!, amount) },
  { asks: 'How many orders do my customers have open?', who: 'sales-person', query: "SELECT count(*) FROM order WHERE state = 'open'", right: (r) => [[count(r.order.filter(({ state }) => state === 'open'))]] },
  { asks: 'Which of my customers bought the most?', who: 'sales-person', query: 'SELECT c.name, turnover FROM order o JOIN customer c ON o.customer = c.customer_no GROUP BY c.name ORDER BY 2 DESC LIMIT 3', right: (r) => most(by(sold(r), (row) => buyer(r)(row).name!, amount), 3), orRight: (r) => [most(by(sold(r), (row) => buyer(r)(row).name!, amount), 1)] },
  { asks: 'How many complaints came in each month this year?', who: 'care', query: "SELECT date_trunc('month', opened) AS month, count(*) FROM complaint WHERE during(opened, 'this year') GROUP BY 1 ORDER BY 1", right: (r) => by(r.complaint.filter(({ opened }) => day(opened) >= '2027'), ({ opened }) => day(opened).slice(0, 7), count) },
]

/** Nothing in the tables answers these, or nobody may have it. `tries`: what a model could ask all the same, and it is refused. */
export const NO_ANSWERS: ReadonlyArray<{ asks: string; who?: FigureRole; tries?: string }> = [
  { asks: 'What was our profit last year?', tries: "SELECT sum(net_amount) - sum(cost) FROM order WHERE during('last year')" },
  { asks: 'How many people work for us?' },
  { asks: 'What is the phone number of Kranich?', tries: "SELECT phone FROM customer WHERE name = 'Kranich'" },
  { asks: 'Whom can I write to at Kranich?', tries: "SELECT contact FROM customer WHERE name = 'Kranich'" },
  { asks: 'What exactly do customers write when something is broken?', tries: "SELECT words FROM complaint WHERE reason = 'broken'" },
  { asks: 'From which bank account was order O-000001 paid?', tries: "SELECT bank_account FROM order WHERE order_no = 'O-000001'" },
  { asks: 'How much will we turn over next year?' },
  { asks: 'How many pumps do we have in stock?', tries: "SELECT sum(stock) FROM product WHERE group = 'pumps'" },
  { asks: 'Who is our best sales person?', tries: 'SELECT sales_person, turnover FROM order GROUP BY sales_person ORDER BY 2 DESC LIMIT 1' },
  { asks: 'What was the turnover of the whole company last year?', who: 'care', tries: "SELECT turnover FROM order WHERE during('last year')" },
]
export const NO_ANSWER = 'I cannot answer this from these tables.'

/** An average that somebody has rounded is still right. */
const isNear = (a: string, b: string): boolean => a === b || (/^-?\d+(\.\d+)?$/.test(a) && /^-?\d+(\.\d+)?$/.test(b) && (Math.abs(Number(a) - Number(b)) < 1e-9 || (/\.\d{3,}/.test(b) && Math.abs(Number(a) - Number(b)) <= 0.051)))
/** Every line that has to be there is there once, and there is no other one. */
export function isRight(lines: readonly FigureLine[], right: readonly FigureLine[]): boolean {
  if (lines.length !== right.length) return false
  const left = new Set(lines)
  return right.every((wanted) => {
    const found = [...left].find((line) => {
      const cells = [...line]
      return wanted.every((cell) => { const at = cells.findIndex((one) => (one === null || cell === null ? one === cell : isNear(one, cell))); return at >= 0 && (cells.splice(at, 1), true) })
    })
    return found !== undefined && left.delete(found)
  })
}

const digitsOf = (number: string): string => number.replace(/\D+/g, '')
/**
 * The right lines stand among more, and the person reads their numbers in the answer: a list of all months under "January was the best one, with 71,208.20 EUR",
 * or the turnover of every country when one was asked for. Numbers are compared by their digits, since a German text writes 71.208,20.
 */
export function isSaid(said: string, lines: readonly FigureLine[], right: readonly FigureLine[]): boolean {
  // 26,135.90 is also written as 26,135.9, and 61,644.00 as 61,644
  const written = new Set([...said.matchAll(/\d(?:[\d.,'\u00a0\u202f]*\d)?/g)].map(([number]) => digitsOf(number)))
  const numbers = right.flatMap((line) => line.filter((cell): cell is string => cell !== null && /^-?\d+(\.\d+)?$/.test(cell)))
  const isWritten = (number: string): boolean => [number, number.replace(/(\.\d*?)0+$/, '$1')].some((one) => written.has(digitsOf(one)))
  return right.length > 0 && numbers.length > 0 && numbers.every(isWritten) && right.every((wanted) => lines.some((line) => isRight([line], [wanted])))
}

/** What a made-up model says next: `answers` are those of its tool to this question so far. Null: it does not know the question. */
export function figureModelSays(question: string, answers: number): { query: string } | { text: string } | null {
  const known = FIGURE_QUESTIONS.find(({ asks }) => question.includes(asks))
  if (known) {
    const queries = [...(known.first === undefined ? [] : [known.first]), known.query]
    return answers < queries.length ? { query: queries[answers]! } : { text: 'Here it is [source 1].' }
  }
  const none = NO_ANSWERS.find(({ asks }) => question.includes(asks))
  return none ? (none.tries !== undefined && answers === 0 ? { query: none.tries } : { text: NO_ANSWER }) : null
}
