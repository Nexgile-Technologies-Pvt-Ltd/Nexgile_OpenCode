/** What the Runtime says about a made-up MongoDB with orders and returns, in the form in which it was once said by one with a real MongoDB behind it. */
import type { Answer } from '../../api/client.ts'
import type { Described, Drafted } from '../fields.ts'

type Field = Described['described'][number]
const field = (column: string, title: string, type: string, more: Partial<Field> = {}): Field =>
  ({ name: column.replace(/^.*\[\]\./, '').replace(/\W/g, '_'), column, title, description: null, type, format: null, currency: null, isPersonal: false, may: ['show'], ...more })
const table = (id: string, title: string, place: string, described: Field[], more: Partial<Described> = {}): Described =>
  ({ package: 'figures', id, title, place, fields: described.length, whyNot: null, packageTitle: 'Figures of the company', version: '1.0.0', description: null, also: [], zone: 'Europe/Berlin', key: ['no'], described, rows: [], numbers: [], ...more })

const OF_ORDER = [
  field('no', 'Order number', 'string'),
  field('customer.name', 'Customer', 'string', { isPersonal: true, may: null }),
  field('shippedAt', 'Shipped on', 'string', { format: 'date-time', description: 'Empty while the goods are still here.' }),
  field('total', 'Net amount', 'string', { format: 'decimal', currency: 'EUR', may: ['show', 'add_up'] }),
]
export const ORDER = table('order', 'Orders', 'shop.orders', OF_ORDER, {
  description: 'What a customer has ordered from us, one row for each order.', also: ['sales orders'],
  rows: [{ role: 'sales-de', where: 'region == "DE"' }, { role: 'finance-lead', where: null }],
  numbers: [{ id: 'turnover', title: 'Turnover', description: null, formula: 'sum(total)', where: 'state != "cancelled"', unit: 'EUR' }],
})
export const ORDER_LINE = table('order_line', 'Order lines', 'shop.orders.lines[]', [
  ...OF_ORDER.slice(0, 2), field('lines[].sku', 'Article', 'string'), field('lines[].qty', 'Pieces', 'integer', { may: ['show', 'add_up'] }),
], { description: 'The products of an order, one row for each of them.', rows: [{ role: 'finance-lead', where: null }] })
export const CUSTOMER = table('customer', 'Customers', 'shop.customers', [field('no', 'Customer number', 'string')])

export const DATABASE: Answer<'connections.questions'> = {
  system: 'mongodb', title: 'MongoDB', isOfDocuments: true, whyNot: null, studio: null,
  packages: [{ name: 'figures', title: 'Figures of the company', version: '1.0.0' }],
  tables: [CUSTOMER, ORDER, ORDER_LINE].map(({ package: own, id, title, place, fields, whyNot }) => ({ package: own, id, title, place, fields, whyNot })),
  agents: [{ package: 'figures', id: 'figures', title: 'Figures of the company', tables: ['order', 'order_line', 'customer'], takesFiles: true }],
}

const seen = (name: string, columns: number, rows: number | null, readable = true) => ({ schema: 'shop', name, kind: 'table' as const, columns, rows, readable })
export const LOOKED: NonNullable<Answer<'connections.questions.look'>['seen']> = {
  system: 'MongoDB', warnings: [], more: 0,
  tables: [seen('customers', 7, 12), seen('orders', 13, 3_000), seen('orders.lines[]', 15, 6_000), seen('returns', 7, 1_204), seen('returns.lines[]', 8, 2_400), seen('wages', 0, null, false)],
}

const OF_RETURN = {
  _id: { type: 'string', agents_may: ['show', 'join'] },
  no: { type: 'string', nullable: true, agents_may: ['show'] },
  customer_mail: { type: 'string', nullable: true, column: 'customer.mail', personal: true, agents_may: 'never' },
  total: { type: 'string', format: 'decimal', nullable: true, agents_may: ['show', 'add_up'] },
  arrived: { type: 'string', format: 'date-time', nullable: true, agents_may: ['show', 'group'] },
}
const NOTICED = { total: { missing: 0, others: [{ kind: 'text', count: 12 }], mostly: 'decimal' }, arrived: { missing: 204, others: [] } }
const source = (place: string) => ({ kind: 'database', ref: 'orders-db', place, read_at: '2026-12-31T09:00:00.000Z', found_by: { method: 'key' } })
const ZONE = { kind: 'question', code: 'time_zone', field: 'questions.time_zone', risk: 'middle', text: 'By which clock does a day begin, for "arrived"?' }

export const DRAFTED: Drafted = {
  entries: [
    {
      kind: 'object',
      content: { id: 'return', title: 'Return', table: 'shop.returns', key: ['_id'], fields: OF_RETURN, questions: { connection: 'orders-db', rows: [] }, source: source('shop.returns') },
      open: [ZONE, { kind: 'warning', code: 'seen_in_documents', field: 'fields', risk: 'low', text: '1,000 documents were looked at: "total" is a text in 12.' }],
    },
    {
      kind: 'object',
      content: {
        id: 'return-line', title: 'Return line', description: 'One row for each item of "lines" in the documents of "returns".', table: 'shop.returns.lines[]', key: ['_id', 'sku'],
        fields: { ...OF_RETURN, sku: { type: 'string', column: 'lines[].sku', agents_may: ['show', 'join'] }, count: { type: 'integer', nullable: true, column: 'lines[].count', agents_may: ['show', 'add_up'] } },
        questions: { connection: 'orders-db', rows: [] }, source: source('shop.returns.lines[]'),
      },
      open: [ZONE, { kind: 'guess', code: 'counted_key', field: 'key', risk: 'middle', text: '"shop.returns.lines[]" declares no key. Is it "_id" and "sku"?', value: ['_id', 'sku'], reason: 'It is different in each of the 1204 rows that were counted, and never empty.' }],
    },
    {
      kind: 'link',
      content: { id: 'return-line-return', title: 'Return line → Return', from: { object: 'return-line', fields: ['_id'] }, to: { object: 'return', fields: ['_id'] }, many: 'from', source: source('shop.returns.lines[]._id = shop.returns._id') },
    },
  ],
  seen: [{ place: 'shop.returns', documents: 1_000, fields: NOTICED }, { place: 'shop.returns.lines[]', documents: 1_000, fields: NOTICED }],
  leftOut: [], missed: [], broke: null,
}
