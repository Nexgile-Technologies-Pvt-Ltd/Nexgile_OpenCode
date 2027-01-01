/** A number of a query in the words of the map: over an object or over a thing, with what its objects have to say for it, or with the reason why the map cannot hold it. */
import { expect, test } from 'bun:test'
import type { MapForNumbers } from '@nexgile/agent-spec/meanings'
import { LinkSchema, ObjectSchema, MapThingSchema } from '@nexgile/agent-spec/schema'
import type { z } from 'zod'
import { intoMap, type Told } from '../index.ts'
import { numberIn } from './shop.ts'

const ENTRY = { state: 'draft', source: { kind: 'database', ref: 'shop', read_at: '2027-01-01T00:00:00Z' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } } as const
const text = { type: 'string', agents_may: ['show'] }
const key = { type: 'string', agents_may: ['show', 'join'] }
const amount = { type: 'string', format: 'decimal', agents_may: ['show'] }
const day = { type: 'string', format: 'date', agents_may: ['show'] }
const byId = <Of extends { id: string }>(schema: z.ZodType<Of>, all: readonly object[]): Record<string, Of> => Object.fromEntries(all.map((one) => { const read = schema.parse({ ...ENTRY, ...one }); return [read.id, read] }))
const object = (id: string, table: string, keys: string[], fields: object, more: object = {}) => ({ id, title: id, table, key: keys, fields, questions: { connection: 'shop', rows: [] }, ...more })
const objects = [
  object('order-record', 'orders', ['id'], { id: key, customer: key, state: text, channel: { ...text, nullable: true }, currency: text, net: { ...amount, column: 'amount' }, ordered_on: day, shipped_on: day, promised_on: day }),
  object('order-line', 'lines', ['order_id', 'no'], { order_id: key, no: { type: 'integer', agents_may: ['show', 'join'] }, product: key, pieces: { type: 'integer', agents_may: ['show'] } }),
  object('product', 'products', ['id'], { id: key, cost: amount, kind: text }),
  object('customer-record', 'customers', ['id'], { id: key, country: text, is_test: { type: 'boolean', agents_may: ['show'] }, since: { ...day, agents_may: 'never' } }),
  object('rate', 'rates', ['currency', 'month'], { currency: text, month: day, rate: amount }),
]
const link = (from: string, field: string, to: string) => ({ id: `${from}-${to}`, title: `${from} to ${to}`, from: { object: from, fields: [field] }, to: { object: to, fields: ['id'] }, many: 'from' })
const map: MapForNumbers = {
  objects: byId(ObjectSchema, objects), numbers: {},
  things: byId(MapThingSchema, [{ id: 'order', title: 'Order', in: { shop: { object: 'order-record', key: 'id' } } }, { id: 'customer', title: 'Customer', in: { shop: { object: 'customer-record', key: 'id' } } }]),
  links: byId(LinkSchema, [link('order-line', 'order_id', 'order-record'), link('order-line', 'product', 'product'), link('order-record', 'customer', 'customer-record')]),
}
const TABLE: Record<string, string> = { orders: 'order-record', lines: 'order-line', products: 'product', customers: 'customer-record', rates: 'rate' }
const told = (sql: string, { into = null, without = '', at = map }: { into?: string | null; without?: string; at?: MapForNumbers } = {}): Told => intoMap(numberIn(sql, 'x'), { map: at, into, objectOf: (table) => (table === without ? null : TABLE[table] ?? null) })
const IN_EUROS = "select sum(o.amount * coalesce(r.rate, 1)) x from orders o left join rates r on r.currency = o.currency and r.month = date_trunc('month', o.ordered_on)::date where o.state <> 'cancelled' and o.ordered_on >= '2026-11-01' and o.ordered_on <= '2026-11-30'"

test('over one table it is a number of its object, with the names that the fields have there', () => {
  const found = told("select 100.0 * count(*) filter (where shipped_on <= promised_on) / count(*) x from orders where state <> 'cancelled' and ordered_on >= '2026-11-01'")
  expect(found).toMatchObject({ ok: true, instead: null, said: { object: 'order-record', formula: '100 * count(shipped_on <= promised_on) / count()', where: 'state != "cancelled"', unit: '%', day: 'ordered_on' } })
  // the day by which it counts may be used for that now
  expect(found.ok && found.objects.map(({ id, fields }) => [id, fields.ordered_on!.agents_may])).toEqual([['order-record', ['show', 'group']]])
  expect(told('select avg(shipped_on - ordered_on) x from orders')).toMatchObject({ said: { formula: 'average(days_between(ordered_on, shipped_on))', unit: 'days' } })
  expect(told('select sum(amount) x from orders')).toMatchObject({ said: { object: 'order-record', formula: 'sum(net)' }, objects: [{ id: 'order-record', fields: { net: { agents_may: ['show', 'add_up'] } } }] })
})

test('with a table of rates it is a number of the thing, and the objects say what is changed and how', () => {
  const found = told(IN_EUROS, { into: 'EUR' })
  expect(found).toMatchObject({ ok: true, said: { thing: 'order', formula: 'sum(net)', where: 'state != "cancelled"', unit: 'EUR', rates: { object: 'rate' }, day: 'ordered_on' } })
  expect(found.ok && found.objects.find(({ id }) => id === 'rate')!.rates).toEqual({ currency: 'currency', since: 'month', rate: 'rate', into: 'EUR' })
  expect(found.ok && found.objects.find(({ id }) => id === 'order-record')!.fields.net).toMatchObject({ currency_field: 'currency', agents_may: ['show', 'add_up'] })
  // a currency that stands nowhere is asked for, and not guessed
  expect(told(IN_EUROS)).toEqual({ ok: false, why: { code: 'rates_into', name: 'rates' } })
  // what the map says already stays
  const known = { ...map, objects: { ...map.objects, rate: ObjectSchema.parse({ ...map.objects.rate, rates: { currency: 'currency', since: 'month', rate: 'rate', into: 'CHF' } }) } }
  expect(told(IN_EUROS, { at: known })).toMatchObject({ ok: true, said: { unit: 'CHF' } })
})

test('over several tables it is a number of the thing to which they belong', () => {
  expect(told("select sum(o.amount) x from orders o join customers c on c.id = o.customer where c.country = 'DE' and not c.is_test")).toMatchObject({ said: { thing: 'order', formula: 'sum(net)', where: 'customer.country == "DE" and not customer.is_test' } })
  expect(told("select sum(l.pieces * p.cost) x from lines l join orders o on o.id = l.order_id join products p on p.id = l.product where o.state = 'done'")).toMatchObject({ said: { thing: 'order', formula: 'sum(order_line.pieces * product.cost)', where: 'state == "done"' } })
})

test('an amount of a line whose currency stands in the order is taken from the order, and that is said', () => {
  const margin = `select sum(l.amount * coalesce(r.rate, 1)) - sum(l.pieces * p.cost) x from lines l join orders o on o.id = l.order_id join products p on p.id = l.product
    left join rates r on r.currency = o.currency and r.month = date_trunc('month', o.ordered_on)::date`
  expect(told(margin, { into: 'EUR' })).toMatchObject({ ok: true, instead: { from: 'lines.amount', to: 'orders.amount' }, said: { thing: 'order', formula: 'sum(net) - sum(order_line.pieces * product.cost)', rates: { object: 'rate', day: 'ordered_on' } } })
  // worked out with something else in each line, no amount of the order can stand for it
  expect(told("select sum(l.amount * l.pieces * r.rate) x from lines l join orders o on o.id = l.order_id left join rates r on r.currency = o.currency and r.month = date_trunc('month', o.ordered_on)::date", { into: 'EUR' })).toEqual({ ok: false, why: { code: 'currency_elsewhere', name: 'lines.amount' } })
})

test.each([
  ['a table that the map does not have', () => told('select count(*) x from orders', { without: 'orders' }), { code: 'not_in_map', name: 'orders' }],
  ['a column that the object leaves out', () => told('select sum(amount) x from lines'), { code: 'closed_column', name: 'lines.amount' }],
  ['a field that no agent may use', () => told("select count(*) x from customers where since > '2026-01-01' or is_test"), { code: 'closed_column', name: 'customers.since' }],
  ['lines that are counted by something of their order', () => told("select count(*) x from lines l join orders o on o.id = l.order_id where o.state = 'done'"), { code: 'no_thing', name: 'orders, lines' }],
  ['a sum of a text', () => told('select max(amount) - max(no) x from orders, lines where lines.order_id = orders.id'), { code: 'twice', name: 'amount' }],
])('%s: the reason is said', (_, run, why) => {
  let found: Told | string
  try { found = run() } catch (error) { found = (error as Error).message }
  if (typeof found === 'string') expect(found).toContain(why.code)
  else expect(found).toEqual({ ok: false, why } as Told)
})
