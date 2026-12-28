/**
 * packages/agent-spec/fixtures/v1/orders in TypeScript: a process without a model, which puts the lines of an order and the prices together. Its
 * step "together" has every way to write a result down.
 */
import { agentPackage, decimal, integer, isMissing, list, not, object, optional, policy, read, role, testCase, text, workflow } from '@nexgile/adk'
import type { DecimalExpr, UnknownExpr } from '@nexgile/adk'

const LEAD = role('purchasing-lead')
const LIVE = { state: 'approved', owner: LEAD, valid: { from: '2026-12-01', until: null } } as const
const SHOP = { ...LIVE, source: { kind: 'service', ref: 'shop', place: 'GET /orders/{orderId}' } } as const
const BOOK = { ...LIVE, source: { kind: 'service', ref: 'price-book', place: 'GET /prices' } } as const

const order = object('order', { title: 'Order', key: ['orderId'], fields: { orderId: 'text', customer: 'text' }, ...SHOP })
const price = object('price', {
  title: 'Price of a part',
  key: ['number'],
  fields: { number: text({ title: 'Number of the part' }), price: decimal({ currencyField: 'currency' }), currency: 'text' },
  ...BOOK,
})

const getOrder = read('get-order', {
  title: 'Read an order with its lines',
  object: order,
  connection: 'shop',
  call: { method: 'GET', path: '/orders/{orderId}' },
  input: { orderId: text({ minLength: 1, maxLength: 40 }) },
  output: { orderId: 'text', remarks: text({ maxLength: 20_000 }), lines: list({ part: 'text', plant: 'text', quantity: 'integer', delivery: 'date-time' }) },
  ...SHOP,
})
const listPrices = read('list-prices', {
  title: 'Read the price book',
  object: price,
  connection: 'price-book',
  call: { method: 'GET', path: '/prices' },
  input: {},
  output: list({ number: 'text', price: decimal({ currencyField: 'currency' }), currency: 'text' }),
  ...BOOK,
})

export const priceOrder = workflow(
  'price-order',
  {
    title: 'Price an order',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.orderId },
    triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-shop', kind: 'api' }],
    input: { orderId: text({ minLength: 1, maxLength: 40 }) },
    deadline: '1h',
  },
  (w) => {
    const order = w.read('order', getOrder, { orderId: w.input.orderId }, { title: 'Read the order', after: [] })
    const prices = w.read('prices', listPrices, undefined, { title: 'Read the price book', after: [] })
    const together = w.data('together', (data) => {
      // every line of the order, with its price when the price book has one
      const all = data.result('all', order.output.lines.mergedWith(prices.output, 'part = number', 'left'))
      const marked = data.each('marked', all, (line) => ({ has_price: not(isMissing(line.price)) }), { only: true })
      const without_price = data.result('without_price', marked.where('has_price', '==', false).length())
      const lines = data.each('lines', all.where('price'), (line) => ({
        total: line.quantity.times(line.price),
        delivery: line.delivery.written('dd.MM.yyyy HH:mm', { zone: 'Europe/Berlin' }),
      }))
      const plants = data.result('plants', lines.sumsBy('plant, currency', 'quantity, total'))
      const remarks = data.result('remarks', order.output.remarks.asJson(), { gift: 'boolean', discount: optional('decimal') })
      return { lines, plants, without_price, remarks }
    }, { title: 'Put lines and prices together', after: [order, prices], onFailure: 'stop' })
    const supplier = w.data('supplier-list', () => ({
      table: together.output.lines.asCsv('part = Part number, quantity = Pieces, total = Amount, currency = Currency, delivery = Delivery', { separator: ';', language: 'de' }),
    }), {
      title: 'Write the list for the supplier',
      description: 'The supplier opens it in a German table program, so numbers have a comma and columns a semicolon.',
      when: together.output.lines.length().above(0),
    })
    w.end('priced', { id: 'done', title: 'Done' })
    return { lines: together.output.lines, plants: together.output.plants, without_price: together.output.without_price, table: supplier.output.table, gift: together.output.remarks.gift }
  },
)

const line = (part: string, plant: string, quantity: number, delivery: string) => ({ part, plant, quantity, delivery })
const sumOf = (plants: UnknownExpr, name: string): DecimalExpr => plants.where('currency', '==', 'EUR').where('plant', '==', name).sum('total')

export const twoPlants = testCase('two-plants', {
  title: 'Lines get their prices, and each plant its sum',
  workflow: priceOrder,
  start: {
    shop: {
      orders: [{
        orderId: 'ORD-7',
        remarks: '{ "gift": true, "discount": 2.50, "colour": "blue" }',
        lines: [line('A-1', 'North', 2, '2027-03-27T23:30:00Z'), line('B-2', 'South', 1, '2027-03-28T01:30:00Z'), line('A-1', 'North', 3, '2027-10-31T00:30:00Z'), line('C-3', 'South', 5, '2027-10-31T01:30:00Z')],
      }],
    },
    'price-book': { prices: [{ number: 'A-1', price: '3.00', currency: 'EUR' }, { number: 'B-2', price: '12.50', currency: 'EUR' }, { number: 'Z-9', price: '1.00', currency: 'EUR' }] },
  },
  input: { orderId: 'ORD-7' },
  expect: {
    result: 'priced',
    output: [
      ({ output }) => output.lines.length().is(3),
      ({ output }) => output.lines.where('currency', '==', 'EUR').sum('total').is('27.50'),
      // the first one falls on the next day in Berlin, and the two in October stand in the hour that is there twice
      ({ output }) => output.lines.pick('delivery').joined(', ').is('28.03.2027 00:30, 28.03.2027 03:30, 31.10.2027 02:30'),
      ({ output }) => sumOf(output.plants, 'North').is('15'),
      ({ output }) => sumOf(output.plants, 'South').is('12.50'),
      ({ output }) => output.without_price.is(1),
      ({ output }) => output.gift,
      ({ output }) => not(isMissing(output.table)).and(output.table.startsWith('Part number;Pieces;Amount;Currency;Delivery')),
      ({ output }) => not(isMissing(output.table)).and(output.table.contains('B-2;1;12,50;EUR;28.03.2027 03:30')),
    ],
  },
})

export default agentPackage({
  name: 'orders',
  version: '1.0.0',
  title: 'Price an order',
  description: 'The lines of an order come from one system and the prices from another. The process puts them together, adds up each plant and writes a list for the supplier.',
  owner: LEAD,
  connections: { shop: { kind: 'http', title: 'The shop, which has the orders', access: 'itself' }, 'price-book': { kind: 'http', title: 'The price book', access: 'itself' } },
  contents: [
    priceOrder, twoPlants,
    policy('orders', `// The process reads the order and the price book. It changes nothing.
permit (
  principal == Workflow::"price-order",
  action in [Action::"get-order", Action::"list-prices"],
  resource
);
`),
  ],
})
