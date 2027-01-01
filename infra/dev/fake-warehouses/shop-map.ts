/**
 * The right company map of the made-up shop (`shop-company.ts`), written by hand from what its people say in the notes: its tables, how they belong together, and the numbers that were
 * approved. The mode Data (#2465) is measured with it. What no entry says, such as the net revenue and what counts as an order in words, stays a note, so a question can lie half in the map.
 *
 * In an order in which each entry names only what is there already. `connection`: what the map calls the source.
 */
export interface ShopMapEntry { kind: 'object' | 'thing' | 'link' | 'number' | 'word'; content: { id: string } & Record<string, unknown> }
export const SHOP_MAP_RULES = { owner: 'role:sales-head', valid: { from: '2024-01-01', until: null } } as const

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const number = (title: string, more: Field = {}): Field => ({ type: 'integer', title, agents_may: ['show', 'group', 'join'], ...more })
const money = (title: string, more: Field): Field => ({ type: 'string', format: 'decimal', title, agents_may: ['show', 'add_up'], ...more })
const time = (title: string, more: Field = {}): Field => ({ type: 'string', format: 'date-time', title, agents_may: ['show', 'group'], ...more })
const day = (title: string, more: Field = {}): Field => ({ type: 'string', format: 'date', title, agents_may: ['show', 'group'], ...more })
const yes = (title: string, description: string): Field => ({ type: 'boolean', title, description, agents_may: ['show', 'group'] })
/** An order that counts: paid or refunded, not entered by mistake, and not of our own tests. */
const COUNTS = 'one_of(state, "paid", "refunded") and is_missing(deleted_at) and not customer.is_test'
const OF_ONE_THAT_COUNTS = 'one_of(order.state, "paid", "refunded") and is_missing(order.deleted_at) and not customer.is_test'

export function shopMap(connection = 'company'): ShopMapEntry[] {
  const from = (place: string) => ({ source: { kind: 'database', ref: connection, place } })
  const table = (id: string, place: string, title: string, description: string, fields: Record<string, Field>, more: Record<string, unknown> = {}): ShopMapEntry =>
    ({ kind: 'object', content: { id, title, description, table: place, key: ['id'], questions: { connection, time_zone: 'UTC', rows: [] }, fields, ...from(place), ...more } })
  const thing = (id: string, title: string, description: string): ShopMapEntry => ({ kind: 'thing', content: { id, title, description, in: { [connection]: { object: id, key: 'id' } }, ...from(id) } })
  const link = (id: string, title: string, one: readonly [string, string], other: readonly [string, string]): ShopMapEntry =>
    ({ kind: 'link', content: { id, title, from: { object: one[0], fields: [one[1]] }, to: { object: other[0], fields: [other[1]] }, many: 'from', ...from(`${one[0]}.${one[1]}`) } })
  const counted = (id: string, title: string, description: string, over: Record<string, unknown>): ShopMapEntry => ({ kind: 'number', content: { id, title, description, ...from(id), ...over } })
  const inEuros = { unit: 'EUR', rates: { object: 'exchange-rate' }, day: 'ordered_at' }
  return [
    table('customer', 'shop.customers', 'Customers', 'One row for each customer, also for those that have left and for our own tests.', {
      id: number('Customer number'), name: text('Name', { agents_may: ['show'] }), kind: text('Kind', { enum: ['person', 'business'] }), country: text('Country', { enum: ['DE', 'AT', 'NL', 'US'], value_words: [{ word: 'USA', values: ['US'] }] }),
      is_test: yes('Our own test', 'Nothing of theirs counts anywhere.'), joined_on: day('Joined on'), deleted_at: time('Left on', { nullable: true, description: 'What they bought before still counts.' }),
    }),
    table('order', 'shop.orders', 'Orders', 'The one true table of orders, since January 2025, also with those that do not count.', {
      id: number('Order number'), customer_id: number('Customer number'), channel: text('Channel', { enum: ['web', 'shop', 'phone'] }), state: text('State', { enum: ['paid', 'open', 'cancelled', 'refunded'], description: 'Paid and refunded ones count.' }),
      currency: text('Currency', { enum: ['EUR', 'USD'] }), total: money('Total', { currency_field: 'currency', description: 'In the currency of the order.' }), ordered_at: time('Ordered at'),
      deleted_at: time('Taken away', { nullable: true, description: 'It was entered by mistake and never counts.' }),
    }),
    table('article', 'shop.articles', 'Articles', 'One row for each article, also for those that are no longer sold.', {
      id: number('Article number'), title: text('Name'), category: text('Category', { enum: ['Lamps', 'Chairs', 'Tables', 'Shelves', 'Rugs', 'Mirrors'] }), cost_eur: money('What it costs us', { currency: 'EUR', agents_may: ['show'] }),
      left_range_on: day('No longer sold since', { nullable: true }),
    }),
    table('order-line', 'shop.order_lines', 'Lines of orders', 'One row for each article of an order.', {
      order_id: number('Order number'), line: number('Line', { agents_may: ['show'] }), article_id: number('Article number'), pieces: number('Pieces', { agents_may: ['show', 'add_up'] }),
      price: money('Price of a piece', { description: 'In the currency of the order.', agents_may: ['show'] }),
    }, { key: ['order_id', 'line'] }),
    table('exchange-rate', 'finance.exchange_rates', 'Rates', 'How many euros one US dollar is worth, for each month.', {
      month: day('First day of the month', { agents_may: ['show'] }), currency: text('Currency', { agents_may: ['show'] }), to_eur: money('Euros for one', { agents_may: ['show'] }),
    }, { key: ['month', 'currency'], rates: { currency: 'currency', since: 'month', rate: 'to_eur', into: 'EUR' } }),
    table('target', 'finance.targets', 'Targets', 'The revenue that was planned for each month and channel.', {
      month: day('First day of the month'), channel: text('Channel', { enum: ['web', 'shop', 'phone'] }), revenue_eur: money('Planned revenue', { currency: 'EUR' }),
    }, { key: ['month', 'channel'] }),
    table('warehouse', 'stock.warehouses', 'Warehouses', 'What stands in a closed one does not count as stock.', { id: number('Warehouse number'), city: text('City'), closed_on: day('Closed on', { nullable: true }) }),
    table('stock', 'stock.stock', 'Stock', 'The pieces of each article in each warehouse, today.', { article_id: number('Article number'), warehouse_id: number('Warehouse number'), pieces: number('Pieces', { agents_may: ['show', 'add_up'] }) }, { key: ['article_id', 'warehouse_id'] }),
    table('delivery', 'stock.deliveries', 'Deliveries', 'One row for each parcel.', {
      id: number('Delivery number'), order_id: number('Order number'), warehouse_id: number('Warehouse number'), carrier: text('Carrier', { enum: ['Northway', 'Parcel Hare', 'Slowboat'] }), sent_at: time('Sent at'), arrived_at: time('Arrived at', { nullable: true }),
    }),
    table('ticket', 'help.tickets', 'Support tickets', 'What customers wrote to us, also mail that nobody asked for.', {
      id: number('Ticket number'), customer_id: number('Customer number'), topic: text('Topic', { enum: ['delivery', 'broken', 'bill', 'other'] }), is_spam: yes('Spam', 'These never count.'),
      opened_at: time('Opened at'), first_answer_at: time('First answer at', { nullable: true }), closed_at: time('Closed at', { nullable: true }),
    }),
    thing('customer', 'Customer', 'Who buys from us.'),
    thing('order', 'Order', 'What a customer buys from us at once.'),
    thing('delivery', 'Delivery', 'A parcel that we sent.'),
    thing('ticket', 'Support ticket', 'What a customer asked us for.'),
    link('order-customer', 'was placed by', ['order', 'customer_id'], ['customer', 'id']),
    link('order-line-order', 'belongs to', ['order-line', 'order_id'], ['order', 'id']),
    link('order-line-article', 'is for', ['order-line', 'article_id'], ['article', 'id']),
    link('delivery-order', 'brings', ['delivery', 'order_id'], ['order', 'id']),
    link('ticket-customer', 'came from', ['ticket', 'customer_id'], ['customer', 'id']),
    link('stock-article', 'is stock of', ['stock', 'article_id'], ['article', 'id']),
    link('stock-warehouse', 'stands in', ['stock', 'warehouse_id'], ['warehouse', 'id']),
    counted('orders', 'Number of orders', 'Orders that are paid or refunded. Open and cancelled ones, those that were entered by mistake and those of our own tests do not count.', { thing: 'order', formula: 'count()', where: COUNTS, unit: 'orders', day: 'ordered_at', also: ['Bestellungen'] }),
    counted('revenue', 'Revenue', 'The totals of the orders that count, in euros, in the month of the order. US dollars are changed with the rate of that month. Refunds are not taken off.', { thing: 'order', formula: 'sum(total)', where: COUNTS, ...inEuros, also: ['turnover', 'Umsatz'] }),
    counted('order-worth', 'Worth of an order', 'What an order is worth on average, in euros: the revenue for each order that counts.', { thing: 'order', formula: 'sum(total) / count()', where: COUNTS, ...inEuros }),
    counted('active-customers', 'Active customers', 'Different customers with an order that counts. On a day it is asked for the 90 days before that day, and the day itself is not one of them. Also when they have left since.', { thing: 'order', formula: 'count_different(customer_id)', where: COUNTS, unit: 'customers', day: 'ordered_at' }),
    counted('customers', 'Customers that we have', 'All that are no tests of ours and have not left.', { object: 'customer', formula: 'count()', where: 'not is_test and is_missing(deleted_at)', unit: 'customers' }),
    counted('new-customers', 'New customers', 'By the day on which they joined, also when they have left since. Our own tests do not count.', { object: 'customer', formula: 'count()', where: 'not is_test', unit: 'customers', day: 'joined_on' }),
    counted('deliveries', 'Number of deliveries', 'Parcels of orders that count, by the day on which they were sent.', { thing: 'delivery', formula: 'count()', where: OF_ONE_THAT_COUNTS, unit: 'deliveries', day: 'sent_at' }),
    counted('tickets', 'Number of support tickets', 'What customers asked us, without spam and without our own tests, by the day on which it was opened.', { thing: 'ticket', formula: 'count()', where: 'not is_spam and not customer.is_test', unit: 'tickets', day: 'opened_at' }),
    counted('articles-on-sale', 'Articles that we sell', 'Articles that are still sold.', { object: 'article', formula: 'count()', where: 'is_missing(left_range_on)', unit: 'articles' }),
    counted('revenue-target', 'Revenue target', 'The revenue that was planned, in euros.', { object: 'target', formula: 'sum(revenue_eur)', unit: 'EUR', day: 'month' }),
  ]
}

/** Questions of `shop-company.ts`, each with the same in the names of the map, and with the approved number that is asked for as it stands. */
export const ASKED_WITH_THE_MAP: ReadonlyArray<readonly [question: string, query: string, number: string | null]> = [
  ['How many orders did we get in November 2026?', "select orders where during('2026-11')", 'orders'],
  ['How many orders did we get in 2026?', "select orders where during('2026')", 'orders'],
  ['What was our revenue in November 2026?', "select revenue where during('2026-11')", 'revenue'],
  ['What was our revenue in the third quarter of 2026?', "select revenue where during('2026-07 to 2026-09')", 'revenue'],
  ['How many customers do we have?', 'select customers', 'customers'],
  ['How many new customers did we win in October 2026?', "select new_customers where during('2026-10')", 'new-customers'],
  ['How many active customers did we have on 1 December 2026?', "select active_customers where during('2026-09-02 to 2026-11-30')", 'active-customers'],
  ['What was an order worth on average in November 2026, in euros?', "select order_worth where during('2026-11')", 'order-worth'],
  ['How many articles do we sell at the moment?', 'select articles_on_sale', 'articles-on-sale'],
  ['How many deliveries did we send in October 2026?', "select deliveries where during('2026-10')", 'deliveries'],
  ['How many support tickets were opened in November 2026?', "select tickets where during('2026-11')", 'tickets'],
  ['How many orders came from customers in the USA in 2026?', "select orders from order join customer on order.customer_id = customer.id where customer.country = 'USA' and during('2026')", 'orders'],
  ['How many orders did we get in the week of 2 December 2026?', "select orders where during('2026-11-30 to 2026-12-06')", 'orders'],
  ['How many pieces do we have in stock, over all articles?', 'select sum(s.pieces) as pieces from stock s join warehouse w on s.warehouse_id = w.id where w.closed_on is null', null],
]
