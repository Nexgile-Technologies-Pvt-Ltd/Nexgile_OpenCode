/** A number of a query in the words of the map: over an object or over a thing, with what its objects have to say for it, or with the reason why the map cannot hold it. */
import { describe, expect, test } from 'bun:test'
import type { MapForNumbers } from '@nexgile/agent-spec/meanings'
import { type BusinessObject, LinkSchema, type MapThing, ObjectSchema, MapThingSchema } from '@nexgile/agent-spec/schema'
import type { z } from 'zod'
import { intoMap, isLineOf, type MapAt, type SaidNumber, thingOfRows, thingsIn, type Told } from '../index.ts'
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
  object('bill', 'bills', ['id'], {
    id: key, state: text, waers: { ...text, column: 'currency' }, home: text, net: { ...amount, currency_field: 'waers' }, billed_on: day,
    kursf: { ...amount, column: 'kurs', rate: { from: 'waers', to: 'EUR' } }, factor: { ...amount, rate: { from: 'EUR', to: 'waers' } }, to_home: { ...amount, rate: { from: 'waers', to: 'home' } },
  }),
]
const link = (from: string, field: string, to: string) => ({ id: `${from}-${to}`, title: `${from} to ${to}`, from: { object: from, fields: [field] }, to: { object: to, fields: ['id'] }, many: 'from' })
const map: MapForNumbers = {
  objects: byId(ObjectSchema, objects), numbers: {},
  things: byId(MapThingSchema, [{ id: 'order', title: 'Order', in: { shop: { object: 'order-record', key: 'id' } } }, { id: 'customer', title: 'Customer', in: { shop: { object: 'customer-record', key: 'id' } } }]),
  links: byId(LinkSchema, [link('order-line', 'order_id', 'order-record'), link('order-line', 'product', 'product'), link('order-record', 'customer', 'customer-record')]),
}
const TABLE: Record<string, string> = { orders: 'order-record', lines: 'order-line', products: 'product', customers: 'customer-record', rates: 'rate', bills: 'bill' }
const told = (sql: string, { into = null, without = '', at = map, ownThing }: { into?: string | null; without?: string; at?: MapForNumbers; ownThing?: MapAt['ownThing'] } = {}): Told => intoMap(numberIn(sql, 'x'), { map: at, into, ...(ownThing && { ownThing }), objectOf: (table) => (table === without ? null : TABLE[table] ?? null) })
const IN_EUROS = "select sum(o.amount * coalesce(r.rate, 1)) x from orders o left join rates r on r.currency = o.currency and r.month = date_trunc('month', o.ordered_on)::date where o.state <> 'cancelled' and o.ordered_on >= '2026-11-01' and o.ordered_on <= '2026-11-30'"

test('over one table it is a number of its object, with the names that the fields have there', () => {
  const found = told("select 100.0 * count(*) filter (where shipped_on <= promised_on) / count(*) x from orders where state <> 'cancelled' and ordered_on >= '2026-11-01'")
  expect(found).toMatchObject({ ok: true, instead: null, said: { object: 'order-record', formula: '100 * count(shipped_on <= promised_on) / count()', where: 'state != "cancelled"', unit: '%', day: 'ordered_on' } })
  // the day by which it counts may be used for that now
  expect(found.ok && found.objects.map(({ id, fields }) => [id, fields.ordered_on!.agents_may])).toEqual([['order-record', ['show', 'group']]])
  expect(told('select avg(shipped_on - ordered_on) x from orders')).toMatchObject({ said: { formula: 'average(days_between(ordered_on, shipped_on))', unit: 'days' } })
  expect(told('select sum(amount) x from orders')).toMatchObject({ said: { object: 'order-record', formula: 'sum(net)' }, objects: [{ id: 'order-record', fields: { net: { agents_may: ['show', 'add_up'] } } }] })
  // whoever takes the average of a price adds no prices up, so nobody else may either
  const price = told('select avg(cost) x from products')
  expect([price.ok && price.said.formula, price.ok && price.objects.map(({ id }) => id)]).toEqual(['average(cost)', []])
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

describe('with the rate that stands in each row', () => {
  const euros = { ok: true, said: { object: 'bill', formula: 'sum(net * kursf)', unit: 'EUR' } }
  test('however the company writes that an invoice in its own currency has none, it is one sum in euros', () => {
    for (const by of ['net * kurs', 'net * coalesce(kurs, 1)', 'net * coalesce(nullif(kurs, 0), 1)', "case when currency = 'EUR' then net else net * kurs end", 'case when kurs = 0 then net else net * kurs end',
      "case when currency <> 'EUR' then net * kurs else net end", 'case when kurs is null or kurs = 0 then net else net * kurs end', "net * case when currency = 'EUR' then 1 else kurs end"]) {
      const found = told(`select sum(${by}) x from bills`)
      expect([by, found]).toMatchObject([by, euros])
      // nobody adds up rates
      expect(found.ok && found.objects.map(({ fields }) => [fields.net!.agents_may, fields.kursf!.agents_may])).toEqual([[['show', 'add_up'], ['show']]])
    }
    expect(told('select sum(coalesce(nullif(kurs, 0), 1) * net) x from bills')).toMatchObject({ ok: true, said: { formula: 'sum(kursf * net)', unit: 'EUR' } })
    expect(told("select date_trunc('month', billed_on)::date m, round(sum(net * coalesce(nullif(kurs, 0), 1)), 2) x from bills where state <> 'void' group by 1")).toMatchObject({ ok: true, said: { ...euros.said, where: 'state != "void"', day: 'billed_on' } })
    expect(told('select sum(net / nullif(factor, 0)) x from bills')).toMatchObject({ ok: true, said: { formula: 'sum(net / factor)', unit: 'EUR' } })
    expect(told('select avg(net * kurs) x from bills')).toMatchObject({ ok: true, said: { formula: 'average(net * kursf)', unit: 'EUR' } })
    expect(told("select sum(case when currency = home then net else net * to_home end) x from bills where home = 'CHF'")).toMatchObject({ ok: true, said: { formula: 'sum(net * to_home)', where: 'home == "CHF"', unit: 'CHF' } })
  })
  test('the wrong way round, and dollars beside euros, are no number of the map', () => {
    expect(told('select sum(net / kurs) x from bills')).toMatchObject({ ok: false, why: { code: 'does_not_fit', name: expect.stringContaining('Write net * kursf') } })
    expect(told('select sum(net) x from bills')).toMatchObject({ ok: false, why: { code: 'does_not_fit', name: expect.stringContaining('net * kursf') } })
    expect(told("select sum(case when currency = 'USD' then net else net * kurs end) x from bills")).toMatchObject({ ok: false })
  })
})

test('a sum over kilograms and pieces is none, and with one unit it is', () => {
  // (the shop has no column with units, so the channel of an order plays one)
  const order = { ...map.objects['order-record']!, fields: { ...map.objects['order-record']!.fields, net: { ...amount, column: 'amount', title: 'Ordered', unit_field: 'channel' } } }
  const at = { ...map, objects: { ...map.objects, 'order-record': ObjectSchema.parse(order) } }
  expect(told('select sum(amount) x from orders', { at })).toEqual({ ok: false, why: { code: 'does_not_fit', name: expect.stringContaining('"Ordered" is counted in the unit that "channel" names in each row') } })
  expect(told("select sum(amount) x from orders where channel = 'kg'", { at })).toMatchObject({ ok: true, said: { object: 'order-record', formula: 'sum(net)', where: 'channel == "kg"' } })
})

test('over several tables it is a number of the thing to which they belong', () => {
  expect(told("select sum(o.amount) x from orders o join customers c on c.id = o.customer where c.country = 'DE' and not c.is_test")).toMatchObject({ said: { thing: 'order', formula: 'sum(net)', where: 'customer.country == "DE" and not customer.is_test' } })
  expect(told("select sum(l.pieces * p.cost) x from lines l join orders o on o.id = l.order_id join products p on p.id = l.product where o.state = 'done'")).toMatchObject({ said: { thing: 'order', formula: 'sum(order_line.pieces * product.cost)', where: 'state == "done"' } })
})

describe('a number that no thing of the map can hold', () => {
  // the company has never said that an order is a thing
  const bare: MapForNumbers = { ...map, things: {} }
  const own = (at: MapForNumbers) => ({ at, ownThing: (object: BusinessObject) => thingOfRows(object, at) })
  const turnover = "select date_trunc('month', o.ordered_on)::date m, sum(o.amount) x from orders o join customers c on c.id = o.customer where o.state <> 'cancelled' and not c.is_test group by 1"

  test('goes over the rows of its table, and the thing stands beside it', () => {
    expect(told(turnover, { at: bare })).toEqual({ ok: false, why: { code: 'no_thing', name: 'orders, customers' } })
    const found = told(turnover, own(bare))
    expect(found).toMatchObject({
      ok: true, said: { thing: 'order-record-as-one', formula: 'sum(net)', where: 'state != "cancelled" and not customer_record.is_test', day: 'ordered_on' },
      thing: { id: 'order-record-as-one', title: 'order-record', in: { shop: { object: 'order-record', key: 'id' } }, state: 'draft', owner: 'role:finance-head' },
    })
    // the map takes it as it is written
    expect(MapThingSchema.safeParse(found.ok && found.thing).success).toBe(true)
  })
  test('takes the table whose rows are counted, whichever one the query names first', () => {
    expect(told("select count(o.id) x from customers c join orders o on c.id = o.customer where not c.is_test", own(bare))).toMatchObject({ said: { formula: 'count()' }, thing: { in: { shop: { object: 'order-record' } } } })
    // the one whose amounts are added up, then the one with the day, and then any other
    expect(told("select sum(o.amount) x from customers c join orders o on c.id = o.customer where c.country = 'DE'", own(bare))).toMatchObject({ thing: { in: { shop: { object: 'order-record' } } } })
    expect(told("select date_trunc('month', o.ordered_on)::date m, sum(l.pieces) x from customers c join orders o on c.id = o.customer join lines l on l.order_id = o.id where c.country = 'DE' group by 1", own(bare))).toMatchObject({ thing: { in: { shop: { object: 'order-record' } } } })
    const { 'customer-record': customer } = bare.objects
    const bySince = { ...bare, objects: { ...bare.objects, 'customer-record': { ...customer!, fields: { ...customer!.fields, since: { ...customer!.fields.since!, agents_may: ['show' as const] } } } } }
    expect(told("select date_trunc('month', c.since)::date m, sum(o.amount) x from customers c join orders o on c.id = o.customer group by 1", own(bySince))).toMatchObject({ said: { day: 'customer_record.since' }, thing: { in: { shop: { object: 'order-record' } } } })
    // no order is asked for here, so nothing stands in the way of its lines
    expect(told('select sum(l.pieces * p.cost) x from lines l join orders o on o.id = l.order_id join products p on p.id = l.product', own(bare))).toMatchObject({ said: { formula: 'sum(pieces * product.cost)' }, thing: { in: { shop: { object: 'order-line' } } } })
    // one table with a table of rates needs one too
    expect(told(IN_EUROS, { into: 'EUR', ...own(bare) })).toMatchObject({ said: { formula: 'sum(net)', rates: { object: 'rate' } }, thing: { in: { shop: { object: 'order-record' } } } })
  })
  test('and where the map has a thing for it, that one is taken and none is made', () => {
    const found = told(turnover, own(map))
    expect(found).toMatchObject({ ok: true, said: { thing: 'order' } })
    expect(found).not.toHaveProperty('thing')
    expect(told('select sum(amount) x from orders', own(bare))).not.toHaveProperty('thing')
    // what is wrong with it is said of the thing that everybody knows
    const wrong = "select sum(o.amount) x from orders o join products p on p.id = o.currency where p.cost > 1"
    const without = told(wrong)
    expect(without).toMatchObject({ ok: false, why: { code: 'does_not_fit' } })
    expect(told(wrong, own(map))).toEqual(without)
  })
  test('a year and a number together tell the rows of a table apart as well, and where the lines are counted, a line is the thing', () => {
    const { 'order-line': line } = bare.objects
    expect(thingOfRows(line!, bare)).toMatchObject({ in: { shop: { object: 'order-line', key: ['order_id', 'no'], join: '-' } } })
    expect(MapThingSchema.safeParse(thingOfRows(line!, bare)).error?.issues).toBeUndefined()
    expect(told("select count(*) x from lines l join orders o on o.id = l.order_id where o.state = 'done'", own(bare))).toMatchObject({ said: { formula: 'count()', where: 'order_record.state == "done"' }, thing: { in: { shop: { object: 'order-line' } } } })
    // each amount stands in a line, and it is the order that people know
    expect(told("select sum(l.pieces) x from lines l join orders o on o.id = l.order_id where o.state = 'done'", own(bare))).toMatchObject({ said: { formula: 'sum(order_line.pieces)', where: 'state == "done"' }, thing: { in: { shop: { object: 'order-record' } } } })
    expect([['order-line', 'order-record'], ['order-line', 'product'], ['order-record', 'order-line'], ['order-record', 'customer-record'], ['order-line', 'order-line']].map(([id, other]) => isLineOf(bare.objects[id!]!, [other!], bare))).toEqual([true, false, false, false, false])
  })
  test('what cannot be a thing is none: no key, a key that joins nothing, a table of rates, a table that is in a thing', () => {
    const { 'order-line': line, 'order-record': order } = map.objects
    expect(thingOfRows({ ...order!, key: [] }, bare)).toBeNull()
    expect(thingOfRows({ ...order!, rates: {} as never }, bare)).toBeNull()
    expect(thingOfRows({ ...line!, fields: { ...line!.fields, no: { ...line!.fields.no!, agents_may: ['show'] } } }, bare)).toBeNull()
    expect(thingOfRows({ ...order!, fields: { ...order!.fields, id: { ...order!.fields.id!, agents_may: ['show'] } } }, bare)).toBeNull()
    expect(thingOfRows({ ...order!, fields: { ...order!.fields, id: { ...order!.fields.id!, agents_may: 'never' } } }, bare)).toBeNull()
    expect(thingOfRows({ ...order!, questions: undefined }, bare)).toBeNull()
    expect(thingOfRows(order!, map)).toBeNull()
    // no name stands for two
    const others = { shop: { object: 'product', key: 'id' } }
    const named = (title: string, ...ids: string[]) => thingOfRows({ ...order!, title }, { ...bare, things: Object.fromEntries(ids.map((id) => [id, { id, in: others } as unknown as MapThing])) })!.id
    expect([named('Order'), named('Order', 'order'), named('Order', 'order', 'order-as-one')]).toEqual(['order', 'order-as-one', 'order-2'])
    expect(told(turnover, { at: bare, ownThing: () => null })).toEqual({ ok: false, why: { code: 'no_thing', name: 'orders, customers' } })
  })
  test('the names in a number say which things it needs', () => {
    const things = [{ id: 'big-order' }, { id: 'customer' }, { id: 'order' }] as MapThing[]
    const needs = (said: Partial<SaidNumber>) => thingsIn({ formula: 'count()', ...said }, things).map(({ id }) => id)
    expect(needs({ thing: 'order' })).toEqual(['order'])
    expect(needs({ thing: 'order', formula: 'sum(big_order.net)', where: 'note != "customer.x"' })).toEqual(['big-order', 'order'])
    expect(needs({ object: 'x', where: 'not customer.is_test' })).toEqual(['customer'])
    expect(needs({ object: 'x', day: 'customer.since' })).toEqual(['customer'])
    expect(needs({ object: 'x', rates: { object: 'rate', day: 'order.sent_on' } })).toEqual(['order'])
    expect(needs({ object: 'order', formula: 'sum(reorder.net)' })).toEqual([])
  })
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
