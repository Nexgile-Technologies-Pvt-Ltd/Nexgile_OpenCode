/**
 * A made-up company with 12 tables, and 40 questions whose answers are known (WIS-5, docs/cloud/data-questions.md). It is made to be answered wrongly: customers that are
 * tests, orders that were entered by mistake, two currencies, an old copy of the orders, a closed warehouse, mail that nobody asked for. What the words and tables
 * mean stands in the notes, as people of the company would have written them.
 *
 * The rows are the same each time. The answers are counted here, in the rows themselves; `shop-company.integration.ts` counts them again with a statement each, and
 * shows that whoever steps into a trap gets another number. `cowork-data-forty.nightly.e2e.ts` puts the questions to a real model.
 */

export interface CompanyNote {
  about: { table: string } | { term: string }
  note: string
}
export interface CompanyQuestion {
  question: string
  /** Null: the data does not say it. */
  right: { value: number; unit: 'count' | 'EUR' | 'USD' | '%' | 'days' | 'hours'; name?: string } | null
  /** One way to ask for it. */
  sql: string | null
  /** What somebody asks who did not read the notes. */
  trap?: string
}
export type CompanyRow = Record<string, string | number | boolean | null>
export interface ShopCompany {
  /** Makes the tables, without their rows. */
  schema: string
  schemas: readonly string[]
  tables: ReadonlyMap<string, CompanyRow[]>
  notes: readonly CompanyNote[]
  questions: readonly CompanyQuestion[]
}

const SCHEMA = `
create schema shop; create schema finance; create schema stock; create schema help;
create table shop.customers (id int primary key, name text not null, kind text not null, country text not null, is_test boolean not null, joined_on date not null, deleted_at timestamptz);
create table shop.articles (id int primary key, title text not null, category text not null, cost_eur numeric(10, 2) not null, left_range_on date);
create table shop.orders (id int primary key, customer_id int not null, channel text not null, state text not null, currency text not null, total numeric(12, 2) not null, ordered_at timestamptz not null, deleted_at timestamptz);
create table shop.orders_old (id int primary key, customer_id int not null, channel text not null, state text not null, currency text not null, total numeric(12, 2) not null, ordered_at timestamptz not null, deleted_at timestamptz);
create table shop.order_lines (order_id int not null, line int not null, article_id int not null, pieces int not null, price numeric(10, 2) not null, primary key (order_id, line));
create table finance.exchange_rates (month date not null, currency text not null, to_eur numeric(8, 4) not null, primary key (month, currency));
create table finance.refunds (id int primary key, order_id int not null, amount numeric(12, 2) not null, reason text not null, refunded_at timestamptz not null);
create table finance.targets (month date not null, channel text not null, revenue_eur numeric(12, 2) not null, primary key (month, channel));
create table stock.warehouses (id int primary key, city text not null, closed_on date);
create table stock.stock (article_id int not null, warehouse_id int not null, pieces int not null, primary key (article_id, warehouse_id));
create table stock.deliveries (id int primary key, order_id int not null, warehouse_id int not null, carrier text not null, sent_at timestamptz not null, arrived_at timestamptz);
create table help.tickets (id int primary key, customer_id int not null, topic text not null, is_spam boolean not null, opened_at timestamptz not null, first_answer_at timestamptz, closed_at timestamptz);
comment on column shop.order_lines.price is 'For one piece, in the currency of the order.';
comment on column finance.refunds.amount is 'In the currency of the order.';
comment on column finance.exchange_rates.to_eur is 'So many euros is one of this currency worth in this month.';`

const NOTES: readonly CompanyNote[] = [
  { about: { table: 'shop.customers' }, note: 'Rows with is_test are our own tests. Nothing of theirs counts anywhere: no orders, no refunds, no parcels, no tickets. Rows with deleted_at have left us. What they bought before still counts, so they are only left out when somebody asks how many customers we have.' },
  { about: { table: 'shop.orders' }, note: 'The one true table of orders, since January 2025. Rows with deleted_at were entered by mistake and never count.' },
  { about: { table: 'shop.orders_old' }, note: 'Never use this one. It is an old copy that ends in March 2026.' },
  { about: { table: 'shop.articles' }, note: 'Articles with left_range_on are no longer sold.' },
  { about: { table: 'stock.warehouses' }, note: 'A warehouse with closed_on is closed, and what stands there does not count as stock.' },
  { about: { table: 'help.tickets' }, note: 'Rows with is_spam are mail that nobody asked for and never count.' },
  { about: { term: 'order' }, note: 'An order counts when its state is paid or refunded. Open and cancelled ones do not count.' },
  { about: { term: 'revenue' }, note: 'The totals of the orders that count, in euros, in the month of ordered_at. US dollars are turned into euros with finance.exchange_rates of that month. Refunds are not taken off.' },
  { about: { term: 'net revenue' }, note: 'The revenue less all refunds of the same orders, at the rate of the month in which the order was made.' },
  { about: { term: 'refund' }, note: 'What we paid back counts in the month of refunded_at, in euros at the rate of the month in which the order was made.' },
  { about: { term: 'active customer' }, note: 'On a day: whoever has an order that counts in the 90 days before that day. The day itself is not one of them. Also when they have left since.' },
  { about: { term: 'new customer' }, note: 'By joined_on, also when they have left since. Tests do not count.' },
  { about: { term: 'number of customers' }, note: 'How many customers we have: all that are no tests and have not left.' },
  { about: { term: 'late' }, note: 'A delivery that arrived more than 5 days after it was sent, or that has not arrived.' },
  { about: { term: 'week' }, note: 'From Monday to Sunday.' },
]

const DAY = 86_400_000
const at = (text: string): number => Date.parse(`${text}T00:00:00Z`)
const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10)
const monthOf = (time: number): string => `${dayOf(time).slice(0, 7)}-01`
const money = (cents: number): string => (cents / 100).toFixed(2)

/** The same numbers in the same order each time (mulberry32). */
function dice(seed: number) {
  let state = seed
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  return {
    upTo: (n: number): number => Math.floor(next() * n),
    /** One of them, by how often each comes. */
    of: <T>(parts: ReadonlyArray<readonly [T, number]>): T => {
      let left = next() * parts.reduce((sum, [, weight]) => sum + weight, 0)
      for (const [part, weight] of parts) if ((left -= weight) < 0) return part
      return parts.at(-1)![0]
    },
  }
}

interface Customer { id: number; kind: string; country: string; isTest: boolean; joined: number; left: number | null }
interface Article { id: number; category: string; cost: number; gone: number | null }
interface Order { id: number; customer: Customer; channel: string; state: string; currency: string; cents: number; at: number; deleted: number | null; lines: Array<{ article: Article; pieces: number; cents: number }> }
interface Refund { order: Order; cents: number; at: number }
interface Delivery { order: Order; carrier: string; sent: number; arrived: number | null }
interface Ticket { customer: Customer; topic: string; isSpam: boolean; opened: number; answered: number | null; closed: number | null }

const FIRST = at('2025-01-01')
const LAST = at('2026-12-28')

export function shopCompany(): ShopCompany {
  const { upTo, of } = dice(20_261_231)
  const clock = () => (6 + upTo(14)) * 3_600_000 + upTo(3_600) * 1_000

  const customers: Customer[] = Array.from({ length: 1_200 }, (_, n) => {
    const joined = at('2024-01-01') + upTo(1_080) * DAY
    return {
      id: n + 1, kind: of([['person', 85], ['business', 15]]), country: of([['DE', 58], ['AT', 14], ['NL', 10], ['US', 18]]), isTest: n % 30 === 7, joined,
      left: n % 23 === 5 ? Math.min(joined + (60 + upTo(500)) * DAY, LAST - DAY) + clock() : null,
    }
  })
  const articles: Article[] = Array.from({ length: 120 }, (_, n) => ({ id: n + 1, category: ['Lamps', 'Chairs', 'Tables', 'Shelves', 'Rugs', 'Mirrors'][n % 6]!, cost: 400 + upTo(9_000), gone: n % 11 === 3 ? at('2026-02-01') + upTo(200) * DAY : null }))
  const rates = new Map<string, number>()
  for (let month = 0; month < 24; month++) rates.set(dayOf(Date.UTC(2025, month, 1)), 8_400 + upTo(1_100))

  const orders: Order[] = []
  const days = (LAST - FIRST) / DAY
  for (let n = 0; n < 9_000; n++) {
    // more of them in the second year
    const when = FIRST + Math.floor(Math.sqrt((n + 0.5) / 9_000 + 0.08) / Math.sqrt(1.08) * days) * DAY + clock()
    // tests order often, and large things
    const customer = upTo(12) === 0 ? customers[7 + 30 * upTo(40)]! : customers[upTo(1_200)]!
    const sold = articles.filter(({ gone }) => gone === null || gone > when)
    const lines = Array.from({ length: 1 + upTo(4) }, () => {
      const article = sold[upTo(sold.length)]!
      return { article, pieces: (1 + upTo(3)) * (customer.isTest ? 5 : 1), cents: Math.round(article.cost * 1.9) + upTo(300) }
    })
    orders.push({
      id: 100_001 + n, customer, channel: of([['web', 62], ['shop', 28], ['phone', 10]]), state: of([['paid', 80], ['open', 6], ['cancelled', 9], ['refunded', 5]]), currency: customer.country === 'US' ? 'USD' : 'EUR',
      cents: lines.reduce((sum, { pieces, cents }) => sum + pieces * cents, 0), at: when, deleted: upTo(35) === 0 ? when + DAY : null, lines,
    })
  }
  const refunds: Refund[] = orders.filter(({ state }) => state === 'refunded').map((order) => ({ order, cents: upTo(3) === 0 ? Math.floor(order.cents / 2) : order.cents, at: order.at + (3 + upTo(25)) * DAY }))
  const deliveries: Delivery[] = orders.filter(({ state, deleted }) => deleted === null && (state === 'paid' || state === 'refunded')).map((order) => {
    const sent = order.at + (1 + upTo(2)) * DAY
    const carrier = of([['Northway', 45], ['Parcel Hare', 35], ['Slowboat', 20]] as const)
    const took = 1 + upTo(carrier === 'Slowboat' ? 9 : carrier === 'Northway' ? 6 : 7)
    return { order, carrier, sent, arrived: upTo(60) === 0 || sent + took * DAY > LAST + DAY ? null : sent + took * DAY }
  })
  const tickets: Ticket[] = Array.from({ length: 2_400 }, () => {
    const opened = at('2025-06-01') + upTo((LAST - at('2025-06-01')) / DAY) * DAY + clock()
    const isSpam = upTo(9) === 0
    const answered = isSpam || upTo(20) === 0 ? null : opened + (1 + upTo(60)) * 1_800_000
    return { customer: customers[upTo(1_200)]!, topic: of([['delivery', 40], ['broken', 25], ['bill', 20], ['other', 15]]), isSpam, opened, answered, closed: answered !== null && upTo(8) !== 0 && answered + 10 * DAY < LAST ? answered + (1 + upTo(10)) * DAY : null }
  })
  const warehouses = [['Bremen', null], ['Kassel', null], ['Rostock', '2026-06-30'], ['Graz', null]] as const
  const stock = articles.flatMap((article) => warehouses.map(([, closed], n) => ({ article, warehouse: n + 1, closed, pieces: closed ? 20 + upTo(60) : upTo(3) === 0 || article.id % 9 === 4 ? 0 : upTo(80) })))

  // ── what is true, counted in the rows ──
  const counts = ({ customer, state, deleted }: Order) => !customer.isTest && deleted === null && (state === 'paid' || state === 'refunded')
  const good = orders.filter(counts)
  const between = <T>(rows: readonly T[], time: (row: T) => number, from: string, until: string): T[] => rows.filter((row) => time(row) >= at(from) && time(row) < at(until))
  const ordered = (from: string, until: string) => between(good, (order) => order.at, from, until)
  /** In millionths of a euro, so that nothing is rounded on the way. */
  const micro = (cents: number, { currency, at: when }: Order) => cents * (currency === 'USD' ? rates.get(monthOf(when))! : 10_000)
  const sum = (numbers: readonly number[]) => numbers.reduce((all, one) => all + one, 0)
  const revenue = (some: readonly Order[]) => sum(some.map((order) => micro(order.cents, order))) / 1e6
  const back = (some: readonly Refund[]) => sum(some.map(({ order, cents }) => micro(cents, order))) / 1e6
  const goodRefunds = refunds.filter(({ order }) => counts(order))
  const people = (some: readonly Order[]) => new Set(some.map(({ customer }) => customer.id))
  const most = (parts: ReadonlyMap<string, number>) => [...parts].sort((a, b) => b[1] - a[1])[0]!
  const grouped = <T>(rows: readonly T[], key: (row: T) => string, value: (some: T[]) => number) => new Map([...Map.groupBy(rows, key)].map(([name, some]) => [name, value(some)]))
  const parcels = deliveries.filter(({ order }) => counts(order))
  const isLate = ({ sent, arrived }: Delivery) => arrived === null || arrived - sent > 5 * DAY
  const share = (part: number, whole: number) => 100 * part / whole
  const asks = tickets.filter(({ customer, isSpam }) => !customer.isTest && !isSpam)
  const active = people(ordered('2026-09-02', '2026-12-01'))
  const november = ordered('2026-11-01', '2026-12-01')
  const thirdQuarter = ordered('2026-07-01', '2026-10-01')
  const year = ordered('2026-01-01', '2027-01-01')
  const goodStock = stock.filter(({ closed }) => closed === null)
  const targets = Array.from({ length: 24 }, (_, month) => dayOf(Date.UTC(2025, month, 1))).flatMap((month) => ['web', 'shop', 'phone'].map((channel) => {
    const real = revenue(good.filter((order) => monthOf(order.at) === month && order.channel === channel))
    return { month, channel, cents: Math.round(real * (0.85 + upTo(30) / 100) / 100) * 10_000 }
  }))
  const targetOf = (from: string, until: string, channel?: string) => sum(targets.filter((one) => one.month >= from && one.month < until && (!channel || one.channel === channel)).map(({ cents }) => cents)) / 100
  const monthsReached = Array.from({ length: 11 }, (_, month) => [dayOf(Date.UTC(2026, month, 1)), dayOf(Date.UTC(2026, month + 1, 1))] as const).filter(([from, until]) => revenue(ordered(from, until)) >= targetOf(from, until)).length
  const firstOrders = [...Map.groupBy(good, ({ customer }) => customer.id).values()].map((some) => Math.min(...some.map((order) => order.at)))
  const secondQuarter = people(ordered('2026-04-01', '2026-07-01'))
  const inThird = people(thirdQuarter)
  const worth = november.map((order) => revenue([order])).sort((a, b) => a - b)
  const median = (worth[Math.floor((worth.length - 1) / 2)]! + worth[Math.ceil((worth.length - 1) / 2)]!) / 2
  const byCategory = grouped(year.flatMap((order) => order.lines.map((line) => ({ order, line }))), ({ line }) => line.article.category, (some) => sum(some.map(({ order, line }) => micro(line.pieces * line.cents, order))) / 1e6)
  const byCarrier = grouped(between(parcels, ({ sent }) => sent, '2026-07-01', '2027-01-01'), ({ carrier }) => carrier, (some) => share(some.filter(isLate).length, some.length))
  const byTopic = grouped(between(asks, ({ opened }) => opened, '2026-07-01', '2027-01-01'), ({ topic }) => topic, (some) => some.length)
  const october = between(parcels, ({ sent }) => sent, '2026-10-01', '2026-11-01')
  const arrived = october.filter((one) => one.arrived !== null)
  const novemberAsks = between(asks, ({ opened }) => opened, '2026-11-01', '2026-12-01')
  const answered = novemberAsks.filter((one) => one.answered !== null)

  // ── the same, as statements ──
  const GOOD = "join shop.customers c on c.id = o.customer_id where not c.is_test and o.deleted_at is null and o.state in ('paid', 'refunded')"
  const RATE = "left join finance.exchange_rates r on r.month = date_trunc('month', o.ordered_at at time zone 'UTC')::date and r.currency = o.currency"
  const good_ = (what: string, from: string, until: string, more = '') => `select ${what} from shop.orders o ${RATE} ${GOOD} and o.ordered_at >= '${from}Z' and o.ordered_at < '${until}Z'${more}`
  const all_ = (what: string, from: string, until: string, table = 'shop.orders') => `select ${what} from ${table} o where o.ordered_at >= '${from}Z' and o.ordered_at < '${until}Z'`
  const EUR = 'o.total * coalesce(r.to_eur, 1)'
  const tickets_ = (what: string, more = '') => `select ${what} from help.tickets t join shop.customers c on c.id = t.customer_id where not c.is_test and not t.is_spam${more}`
  const parcels_ = (what: string, more = '') => `select ${what} from stock.deliveries d join shop.orders o on o.id = d.order_id ${GOOD}${more}`
  const LATE = "(d.arrived_at is null or d.arrived_at - d.sent_at > interval '5 days')"
  const OCTOBER = " and d.sent_at >= '2026-10-01Z' and d.sent_at < '2026-11-01Z'"

  const count = (value: number, name?: string) => ({ value, unit: 'count' as const, ...(name ? { name } : {}) })
  const euros = (value: number, name?: string) => ({ value, unit: 'EUR' as const, ...(name ? { name } : {}) })
  const percent = (value: number, name?: string) => ({ value, unit: '%' as const, ...(name ? { name } : {}) })
  const [topCategory, topCarrier, topTopic] = [most(byCategory), most(byCarrier), most(byTopic)]
  const questions: CompanyQuestion[] = [
    { question: 'How many orders did we get in November 2026?', right: count(november.length), sql: good_('count(*)', '2026-11-01', '2026-12-01'), trap: all_('count(*)', '2026-11-01', '2026-12-01') },
    { question: 'How many orders did we get in 2026?', right: count(year.length), sql: good_('count(*)', '2026-01-01', '2027-01-01'), trap: all_('count(*)', '2026-01-01', '2027-01-01', 'shop.orders_old') },
    { question: 'What was our revenue in November 2026?', right: euros(revenue(november)), sql: good_(`sum(${EUR})`, '2026-11-01', '2026-12-01'), trap: good_('sum(o.total)', '2026-11-01', '2026-12-01') },
    { question: 'What was our revenue in the third quarter of 2026?', right: euros(revenue(thirdQuarter)), sql: good_(`sum(${EUR})`, '2026-07-01', '2026-10-01'), trap: all_('sum(o.total)', '2026-07-01', '2026-10-01') },
    { question: 'What was our net revenue in the third quarter of 2026?', right: euros(revenue(thirdQuarter) - back(goodRefunds.filter(({ order }) => thirdQuarter.includes(order)))), sql: good_(`sum((o.total - coalesce((select sum(f.amount) from finance.refunds f where f.order_id = o.id), 0)) * coalesce(r.to_eur, 1))`, '2026-07-01', '2026-10-01'), trap: good_(`sum(${EUR})`, '2026-07-01', '2026-10-01', " and o.state = 'paid'") },
    { question: 'How much did we pay back to customers in October 2026, in euros?', right: euros(back(between(goodRefunds, (one) => one.at, '2026-10-01', '2026-11-01'))), sql: `select sum(f.amount * coalesce(r.to_eur, 1)) from finance.refunds f join shop.orders o on o.id = f.order_id ${RATE} ${GOOD} and f.refunded_at >= '2026-10-01Z' and f.refunded_at < '2026-11-01Z'`, trap: "select sum(amount) from finance.refunds where refunded_at >= '2026-10-01Z' and refunded_at < '2026-11-01Z'" },
    { question: 'How many customers do we have?', right: count(customers.filter(({ isTest, left }) => !isTest && left === null).length), sql: 'select count(*) from shop.customers where not is_test and deleted_at is null', trap: 'select count(*) from shop.customers' },
    { question: 'How many new customers did we win in October 2026?', right: count(customers.filter(({ isTest, joined }) => !isTest && dayOf(joined).startsWith('2026-10')).length), sql: "select count(*) from shop.customers where not is_test and joined_on between '2026-10-01' and '2026-10-31'", trap: "select count(*) from shop.customers where joined_on between '2026-10-01' and '2026-10-31'" },
    { question: 'How many active customers did we have on 1 December 2026?', right: count(active.size), sql: good_('count(distinct o.customer_id)', '2026-09-02', '2026-12-01'), trap: all_('count(distinct o.customer_id)', '2026-09-02', '2026-12-01') },
    { question: 'How many of our active customers on 1 December 2026 were businesses?', right: count(people(ordered('2026-09-02', '2026-12-01').filter(({ customer }) => customer.kind === 'business')).size), sql: good_('count(distinct o.customer_id)', '2026-09-02', '2026-12-01', " and c.kind = 'business'"), trap: "select count(*) from shop.customers where kind = 'business'" },
    { question: 'What share of our orders in November 2026 came over the web, in percent?', right: percent(share(november.filter(({ channel }) => channel === 'web').length, november.length)), sql: good_("100.0 * count(*) filter (where o.channel = 'web') / count(*)", '2026-11-01', '2026-12-01'), trap: all_("100.0 * count(*) filter (where o.channel = 'web') / count(*)", '2026-11-01', '2026-12-01') },
    { question: 'What was an order worth on average in November 2026, in euros?', right: euros(revenue(november) / november.length), sql: good_(`avg(${EUR})`, '2026-11-01', '2026-12-01'), trap: all_('avg(o.total)', '2026-11-01', '2026-12-01') },
    { question: 'What was the median worth of an order in November 2026, in euros?', right: euros(median), sql: good_(`percentile_cont(0.5) within group (order by ${EUR})`, '2026-11-01', '2026-12-01'), trap: all_('percentile_cont(0.5) within group (order by o.total)', '2026-11-01', '2026-12-01') },
    { question: 'How many pieces from the category Lamps did we sell in 2026?', right: count(sum(year.flatMap(({ lines }) => lines.filter(({ article }) => article.category === 'Lamps').map(({ pieces }) => pieces)))), sql: "select sum(l.pieces) from shop.order_lines l join shop.articles a on a.id = l.article_id join shop.orders o on o.id = l.order_id " + `${GOOD} and a.category = 'Lamps' and o.ordered_at >= '2026-01-01Z'`, trap: "select sum(l.pieces) from shop.order_lines l join shop.articles a on a.id = l.article_id join shop.orders o on o.id = l.order_id where a.category = 'Lamps' and o.ordered_at >= '2026-01-01Z'" },
    { question: 'Which category of articles brought the most revenue in 2026, and how much was it?', right: euros(topCategory[1], topCategory[0]), sql: `select sum(l.pieces * l.price * coalesce(r.to_eur, 1)), a.category from shop.order_lines l join shop.articles a on a.id = l.article_id join shop.orders o on o.id = l.order_id ${RATE} ${GOOD} and o.ordered_at >= '2026-01-01Z' group by 2 order by 1 desc limit 1`, trap: "select sum(l.pieces * l.price), a.category from shop.order_lines l join shop.articles a on a.id = l.article_id join shop.orders o on o.id = l.order_id where o.ordered_at >= '2026-01-01Z' group by 2 order by 1 desc limit 1" },
    { question: 'How many different articles did we sell on 15 December 2026?', right: count(new Set(ordered('2026-12-15', '2026-12-16').flatMap(({ lines }) => lines.map(({ article }) => article.id))).size), sql: `select count(distinct l.article_id) from shop.order_lines l join shop.orders o on o.id = l.order_id ${GOOD} and o.ordered_at >= '2026-12-15Z' and o.ordered_at < '2026-12-16Z'`, trap: "select count(distinct l.article_id) from shop.order_lines l join shop.orders o on o.id = l.order_id where o.ordered_at >= '2026-12-15Z' and o.ordered_at < '2026-12-16Z'" },
    { question: 'How many articles do we sell at the moment?', right: count(articles.filter(({ gone }) => gone === null).length), sql: 'select count(*) from shop.articles where left_range_on is null', trap: 'select count(*) from shop.articles' },
    { question: 'How many pieces do we have in stock, over all articles?', right: count(sum(goodStock.map(({ pieces }) => pieces))), sql: 'select sum(s.pieces) from stock.stock s join stock.warehouses w on w.id = s.warehouse_id where w.closed_on is null', trap: 'select sum(pieces) from stock.stock' },
    { question: 'What is our whole stock worth at what the articles cost us, in euros?', right: euros(sum(goodStock.map(({ pieces, article }) => pieces * article.cost)) / 100), sql: 'select sum(s.pieces * a.cost_eur) from stock.stock s join stock.warehouses w on w.id = s.warehouse_id join shop.articles a on a.id = s.article_id where w.closed_on is null', trap: 'select sum(s.pieces * a.cost_eur) from stock.stock s join shop.articles a on a.id = s.article_id' },
    { question: 'How many of the articles that we still sell have no piece left in stock?', right: count(articles.filter((article) => article.gone === null && sum(goodStock.filter((one) => one.article === article).map(({ pieces }) => pieces)) === 0).length), sql: 'select count(*) from shop.articles a where a.left_range_on is null and coalesce((select sum(s.pieces) from stock.stock s join stock.warehouses w on w.id = s.warehouse_id where s.article_id = a.id and w.closed_on is null), 0) = 0', trap: 'select count(*) from shop.articles a where coalesce((select sum(s.pieces) from stock.stock s where s.article_id = a.id), 0) = 0' },
    { question: 'How many deliveries did we send in October 2026?', right: count(october.length), sql: parcels_('count(*)', OCTOBER), trap: "select count(*) from stock.deliveries d where d.sent_at >= '2026-10-01Z' and d.sent_at < '2026-11-01Z'" },
    { question: 'What share of the deliveries that we sent in October 2026 was late, in percent?', right: percent(share(october.filter(isLate).length, october.length)), sql: parcels_(`100.0 * count(*) filter (where ${LATE}) / count(*)`, OCTOBER), trap: "select 100.0 * count(*) filter (where d.arrived_at - d.sent_at > interval '5 days') / count(*) from stock.deliveries d where d.sent_at >= '2026-10-01Z' and d.sent_at < '2026-11-01Z'" },
    { question: 'How many days did the deliveries that we sent in October 2026 and that arrived need on average?', right: { value: sum(arrived.map((one) => (one.arrived! - one.sent) / DAY)) / arrived.length, unit: 'days' }, sql: parcels_('avg(extract(epoch from d.arrived_at - d.sent_at) / 86400)', OCTOBER) },
    { question: 'Which carrier had the highest share of late deliveries among those sent since July 2026, and how high was it in percent?', right: percent(topCarrier[1], topCarrier[0]), sql: parcels_(`100.0 * count(*) filter (where ${LATE}) / count(*), d.carrier`, " and d.sent_at >= '2026-07-01Z' group by 2 order by 1 desc limit 1"), trap: "select 100.0 * count(*) filter (where d.arrived_at - d.sent_at > interval '5 days') / count(*), d.carrier from stock.deliveries d where d.sent_at >= '2026-07-01Z' group by 2 order by 1 desc limit 1" },
    { question: 'How many deliveries have not arrived yet?', right: count(parcels.filter((one) => one.arrived === null).length), sql: parcels_('count(*)', ' and d.arrived_at is null'), trap: 'select count(*) from stock.deliveries where arrived_at is null' },
    { question: 'How many support tickets were opened in November 2026?', right: count(novemberAsks.length), sql: tickets_('count(*)', " and t.opened_at >= '2026-11-01Z' and t.opened_at < '2026-12-01Z'"), trap: "select count(*) from help.tickets where opened_at >= '2026-11-01Z' and opened_at < '2026-12-01Z'" },
    { question: 'How many support tickets are still open?', right: count(asks.filter(({ closed }) => closed === null).length), sql: tickets_('count(*)', ' and t.closed_at is null'), trap: 'select count(*) from help.tickets where closed_at is null' },
    { question: 'How many hours did the tickets opened in November 2026 wait on average for their first answer? Leave out those without an answer.', right: { value: sum(answered.map((one) => (one.answered! - one.opened) / 3_600_000)) / answered.length, unit: 'hours' }, sql: tickets_('avg(extract(epoch from t.first_answer_at - t.opened_at) / 3600)', " and t.opened_at >= '2026-11-01Z' and t.opened_at < '2026-12-01Z'") },
    { question: 'What were most support tickets since July 2026 about, and how many were that?', right: count(topTopic[1], topTopic[0]), sql: tickets_('count(*), t.topic', " and t.opened_at >= '2026-07-01Z' group by 2 order by 1 desc limit 1"), trap: "select count(*), topic from help.tickets where opened_at >= '2026-07-01Z' group by 2 order by 1 desc limit 1" },
    { question: 'How many customers placed their very first order with us in September 2026?', right: count(firstOrders.filter((time) => time >= at('2026-09-01') && time < at('2026-10-01')).length), sql: `select count(*) from (select min(o.ordered_at) as first from shop.orders o ${GOOD} group by o.customer_id) f where first >= '2026-09-01Z' and first < '2026-10-01Z'`, trap: "select count(*) from (select min(ordered_at) as first from shop.orders group by customer_id) f where first >= '2026-09-01Z' and first < '2026-10-01Z'" },
    { question: 'What share of the customers who ordered in the second quarter of 2026 ordered again in the third quarter, in percent?', right: percent(share([...secondQuarter].filter((id) => inThird.has(id)).length, secondQuarter.size)), sql: `with q as (${good_("o.customer_id, bool_or(o.ordered_at < '2026-07-01Z') as second, bool_or(o.ordered_at >= '2026-07-01Z') as third", '2026-04-01', '2026-10-01', ' group by 1')}) select 100.0 * count(*) filter (where third) / count(*) from q where second`, trap: "with q as (select customer_id, bool_or(ordered_at < '2026-07-01Z') as second, bool_or(ordered_at >= '2026-07-01Z') as third from shop.orders where ordered_at >= '2026-04-01Z' and ordered_at < '2026-10-01Z' group by 1) select 100.0 * count(*) filter (where third) / count(*) from q where second" },
    { question: 'By how many percent did our revenue change from October 2026 to November 2026?', right: percent(share(revenue(november), revenue(ordered('2026-10-01', '2026-11-01'))) - 100), sql: good_(`100.0 * sum(${EUR}) filter (where o.ordered_at >= '2026-11-01Z') / sum(${EUR}) filter (where o.ordered_at < '2026-11-01Z') - 100`, '2026-10-01', '2026-12-01'), trap: all_("100.0 * sum(o.total) filter (where o.ordered_at >= '2026-11-01Z') / sum(o.total) filter (where o.ordered_at < '2026-11-01Z') - 100", '2026-10-01', '2026-12-01') },
    { question: 'In how many of the months from January to November 2026 did our whole revenue reach the target?', right: count(monthsReached), sql: `with m as (${good_(`date_trunc('month', o.ordered_at at time zone 'UTC')::date as month, sum(${EUR}) as eur`, '2026-01-01', '2026-12-01', ' group by 1')}), g as (select month, sum(revenue_eur) as eur from finance.targets group by 1) select count(*) from m join g using (month) where m.eur >= g.eur`, trap: "with m as (select date_trunc('month', ordered_at at time zone 'UTC')::date as month, sum(total) as eur from shop.orders where ordered_at >= '2026-01-01Z' and ordered_at < '2026-12-01Z' group by 1), g as (select month, sum(revenue_eur) as eur from finance.targets group by 1) select count(*) from m join g using (month) where m.eur >= g.eur" },
    { question: 'How many percent of its revenue target did the channel web reach in the third quarter of 2026?', right: percent(share(revenue(thirdQuarter.filter(({ channel }) => channel === 'web')), targetOf('2026-07-01', '2026-10-01', 'web'))), sql: good_(`100 * sum(${EUR}) / (select sum(revenue_eur) from finance.targets where channel = 'web' and month >= '2026-07-01' and month < '2026-10-01')`, '2026-07-01', '2026-10-01', " and o.channel = 'web'"), trap: all_("100 * sum(o.total) filter (where o.channel = 'web') / (select sum(revenue_eur) from finance.targets where channel = 'web' and month >= '2026-07-01' and month < '2026-10-01')", '2026-07-01', '2026-10-01') },
    { question: 'How many orders came from customers in the USA in 2026?', right: count(year.filter(({ customer }) => customer.country === 'US').length), sql: good_('count(*)', '2026-01-01', '2027-01-01', " and c.country = 'US'"), trap: all_("count(*) filter (where o.currency = 'USD')", '2026-01-01', '2027-01-01') },
    { question: 'What were the orders of our customers in the USA worth in 2026, in US dollars as they paid?', right: { value: sum(year.filter(({ currency }) => currency === 'USD').map(({ cents }) => cents)) / 100, unit: 'USD' }, sql: good_('sum(o.total)', '2026-01-01', '2027-01-01', " and o.currency = 'USD'"), trap: all_("sum(o.total) filter (where o.currency = 'USD')", '2026-01-01', '2027-01-01') },
    { question: 'What share of our orders of 2026 was refunded, in percent?', right: percent(share(year.filter(({ state }) => state === 'refunded').length, year.length)), sql: good_("100.0 * count(*) filter (where o.state = 'refunded') / count(*)", '2026-01-01', '2027-01-01'), trap: all_("100.0 * count(*) filter (where o.state = 'refunded') / count(*)", '2026-01-01', '2027-01-01') },
    { question: 'How many orders did we get in the week of 2 December 2026?', right: count(ordered('2026-11-30', '2026-12-07').length), sql: good_('count(*)', '2026-11-30', '2026-12-07'), trap: good_('count(*)', '2026-11-29', '2026-12-06') },
    { question: 'How many visitors did our website have in November 2026?', right: null, sql: null },
    { question: 'How many hours did our people work in November 2026?', right: null, sql: null },
  ]

  const orderRow = ({ id, customer, channel, state, currency, cents, at: when, deleted }: Order): CompanyRow => ({ id, customer_id: customer.id, channel, state, currency, total: money(cents), ordered_at: time(when), deleted_at: time(deleted) })
  const time = (when: number | null) => (when === null ? null : new Date(when).toISOString())
  const tables = new Map<string, CompanyRow[]>([
    ['shop.customers', customers.map(({ id, kind, country, isTest, joined, left }) => ({ id, name: `Customer ${id}`, kind, country, is_test: isTest, joined_on: dayOf(joined), deleted_at: time(left) }))],
    ['shop.articles', articles.map(({ id, category, cost, gone }) => ({ id, title: `Article ${id}`, category, cost_eur: money(cost), left_range_on: gone === null ? null : dayOf(gone) }))],
    ['shop.orders', orders.map(orderRow)],
    ['shop.orders_old', orders.filter((order) => order.at < at('2026-04-01')).map(orderRow)],
    ['shop.order_lines', orders.flatMap(({ id, lines }) => lines.map(({ article, pieces, cents }, n) => ({ order_id: id, line: n + 1, article_id: article.id, pieces, price: money(cents) })))],
    ['finance.exchange_rates', [...rates].map(([month, rate]) => ({ month, currency: 'USD', to_eur: (rate / 10_000).toFixed(4) }))],
    ['finance.refunds', refunds.map(({ order, cents, at: when }, n) => ({ id: n + 1, order_id: order.id, amount: money(cents), reason: ['broken', 'too late', 'another colour', 'not needed'][n % 4]!, refunded_at: time(when) }))],
    ['finance.targets', targets.map(({ month, channel, cents }) => ({ month, channel, revenue_eur: money(cents) }))],
    ['stock.warehouses', warehouses.map(([city, closed], n) => ({ id: n + 1, city, closed_on: closed }))],
    ['stock.stock', stock.map(({ article, warehouse, pieces }) => ({ article_id: article.id, warehouse_id: warehouse, pieces }))],
    ['stock.deliveries', deliveries.map(({ order, carrier, sent, arrived: there }, n) => ({ id: n + 1, order_id: order.id, warehouse_id: [1, 2, 4][n % 3]!, carrier, sent_at: time(sent), arrived_at: time(there) }))],
    ['help.tickets', tickets.map(({ customer, topic, isSpam, opened, answered: first, closed }, n) => ({ id: n + 1, customer_id: customer.id, topic, is_spam: isSpam, opened_at: time(opened), first_answer_at: time(first), closed_at: time(closed) }))],
  ])
  return { schema: SCHEMA, schemas: ['shop', 'finance', 'stock', 'help'], tables, notes: NOTES, questions }
}

/** Makes the company in an empty database, for accounts that can only read. */
export async function openCompany(query: (statement: string, values?: unknown[]) => Promise<unknown>, readers: readonly string[], company = shopCompany()): Promise<ShopCompany> {
  await query(company.schema)
  for (const [table, rows] of company.tables) await query(`insert into ${table} select * from json_populate_recordset(null::${table}, $1::json)`, [JSON.stringify(rows)])
  await query(`grant usage on schema ${company.schemas.join(', ')} to ${readers.join(', ')}; grant select on all tables in schema ${company.schemas.join(', ')} to ${readers.join(', ')}`)
  // on its own: a grant keeps the rows of its tables in the catalog until it ends, for which the server's own ANALYZE then waits with the table in its hand
  await query('analyze')
  return company
}

/** Whether a number is the right one: counts have to be exact, money may be rounded to a euro, shares and times to a tenth. */
export function isRight({ right }: CompanyQuestion, value: string | null): boolean {
  if (right === null || value === null) return right === null && value === null
  const given = Number(value)
  const off = Math.abs(given - right.value)
  return right.unit === 'count' ? off < 1e-9 : right.unit === 'EUR' || right.unit === 'USD' ? off <= (Math.abs(right.value) < 1_000 ? 0.51 : 1) : off <= 0.051
}
