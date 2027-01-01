/** By what the numbers of the made-up company can be split, over which tables, and which of these fields a token may have (USE-9). */
import { expect, test } from 'bun:test'
import { entriesOf, type Kind } from '../../../../../../infra/dev/company/right-map.ts'
import type { Viewer } from '../../access.ts'
import { type EntryToAsk, mapOf, type OpenMap } from '../../across/map.ts'
import { offersOf, wayInWords } from '../offers.ts'

const KINDS = { things: 'thing', objects: 'object', links: 'link', numbers: 'number' } as const
type Content = Record<string, any>
/** The right map, with entries that are written otherwise. Null: it is not there. */
function mapWith(more: Record<string, ((content: Content) => Content) | null> = {}): Pick<OpenMap, 'askable'> {
  const entries = Object.entries(KINDS).flatMap(([folder, kind]) => [...entriesOf(folder as Kind)].flatMap(([id, { state: _, ...content }]): EntryToAsk[] => {
    const change = more[`${kind}/${id}`]
    return change === null ? [] : [{ kind, id, title: content.title, digest: `${kind} ${id} ${Bun.hash(JSON.stringify(change?.(content) ?? content))}`, content: (change?.(content) ?? content) as never, more: false, elsewhere: [], missing: [] } as unknown as EntryToAsk]
  }))
  return mapOf({ standing: { role: 'viewer', rights: [] } } as unknown as Viewer, { version: null, entries })
}
const split = (map: Pick<OpenMap, 'askable'>, number: string, by: string) => offersOf(map).get(number)!.splits.find((one) => one.by === by)!
const said = (number: string, by: string, isProgram = false, map = mapWith()) => wayInWords(map, offersOf(map).get(number)!, split(map, number, by), { isProgram })

test('each field says over which tables it is found', () => {
  const map = mapWith()
  const ways = (number: string, by: string) => split(map, number, by).way
  expect([ways('claims', 'region.name'), ways('claims', 'customer.region'), ways('parcels', 'region.name'), ways('target', 'target.month')]).toEqual([['Orders'], [], ['Customer'], []])
  // a claim goes over its order, and an order does not: no way is that of both
  expect(ways('claims-per-1000-orders', 'region.name')).toEqual([])
})

test('a value says when the map has another way there, and a program hears nothing of the tables on it', () => {
  expect(said('claims', 'region.name')).toBe('"Name in German (Region)" is found over "Orders". Another way of the map leads there over "Customer", and can give other lines.')
  expect(said('claims', 'region.name', true)).toBe('"Name in German (Region)" is found over "Orders". Another way of the map leads there as well, and can give other lines.')
  expect(said('overdue', 'region.name')).toBe('"Name in German (Region)" is found over "Orders". Another way of the map leads there over "Orders" and "Customers of the ERP", and can give other lines.')
  // a claim names its customer itself, and the customer of its order is nobody's first thought
  expect([said('claims', 'customer.region'), said('claims', 'order.channel'), said('target', 'target.month')]).toEqual([null, null, null])
  // two ways over the same tables read alike, so there is nothing to choose
  expect([split(mapWith(), 'open-opportunities', 'region.name').way, said('open-opportunities', 'region.name')]).toEqual([['Customer'], null])
})

test('a token may split by what leads to something that many share, and not by what leads to single customers', () => {
  const isPrivate = (by: string, map = mapWith()) => [...offersOf(map).values()].flatMap(({ splits }) => splits).find((one) => one.by === by)?.isPrivate
  expect([isPrivate('customer.region'), isPrivate('customer.sales_office'), isPrivate('order.sales_office')]).toEqual([false, false, false])
  const fields = (change: (field: Content, name: string) => Content) => (content: Content): Content => ({ ...content, fields: Object.fromEntries(Object.entries(content.fields as Record<string, Content>).map(([name, field]) => [name, change(field, name)])) })
  // the key of an order, and what leads to a customer, also where somebody lists the numbers: a customer has a telephone number
  const grouped = fields((field, name) => ({ ...field, agents_may: ['show', 'group', 'join'], ...(name === 'customer_no' && { enum: ['0000000001', '0000000002'] }) }))
  const open = mapWith({ 'object/order': grouped, 'object/account': grouped })
  expect(['order.order_no', 'order.customer_no', 'order.sales_office', 'customer.merged_into', 'customer.region'].map((by) => isPrivate(by, open))).toEqual([true, true, false, true, false])
  // without the list of its values nobody knows whether many share it
  const unlisted = fields(({ enum: _, ...field }) => field)
  expect(isPrivate('customer.region', mapWith({ 'object/account': unlisted }))).toBe(true)
  // a group has many products, and where it has only one, each line would stand for that
  const group = (many: string) => mapWith({ 'object/product': fields((field, name) => ({ ...field, ...(name === 'group' && { enum: ['10', '20'] }) })), 'link/product-product-group': (content) => ({ ...content, many }) })
  expect([isPrivate('product.group', group('both')), isPrivate('product.group', group('none'))]).toEqual([false, true])
  // as soon as the region says something about a person, so does what leads to it
  const headed = mapWith({ 'object/sales-office': (content) => ({ ...content, fields: { ...content.fields, head: { title: 'Head', type: 'string', personal: true } } }) })
  expect([isPrivate('customer.region', headed), isPrivate('customer.sales_office', headed)]).toEqual([true, true])
})
