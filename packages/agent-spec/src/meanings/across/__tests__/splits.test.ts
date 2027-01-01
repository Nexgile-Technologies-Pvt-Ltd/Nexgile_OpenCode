import { describe, expect, test } from 'bun:test'
import type { LinkEnd } from '../../../schema/index.ts'
import { checkAcross, fieldOfThing, isWay, objectPlace, Reach, splitsOf, whyIn, whyNotSplit } from '../index.ts'
import { company, link, number, object } from './company.ts'

const namesBy = (id: string, map = company()): string[] => splitsOf(map, checkAcross(id, map).number!).fields.map(({ name }) => name)
const whyNot = (id: string, object: string, field: string, map = company()): string | null => whyNotSplit(map, checkAcross(id, map).number!, { object, field })

describe('what a number can be split by', () => {
  test('is every field to which each of its rows leads', () => {
    expect(namesBy('turnover')).toEqual(['customer.account_no', 'customer.region', 'customer.country', 'customer.is_test', 'customer.since', 'customer.buyer_no', 'customer.changed_on', 'order.buyer_no', 'order.ordered_on', 'order.sent_on', 'order.state', 'order.channel', 'order.currency'])
  })
  test('is for a number of several sources what all of them have', () => {
    const [claims, orders, both] = ['claims', 'orders', 'claims-per-thousand'].map((id) => namesBy(id))
    expect(both).toEqual(claims!.filter((name) => orders!.includes(name)))
    expect(claims).toContain('claim.reason')
    expect(both).not.toContain('claim.reason')
    expect(both).toContain('customer.region')
  })
  test('is refused with the reason where it would count twice, or where nothing leads', () => {
    expect(whyNot('turnover', 'article', 'group')).toBe('"Turnover" cannot be split by "group". One row of "Orders" can have several of "Order lines", so it would count once for each of them.')
    expect(whyNot('claims-per-thousand', 'letter', 'reason')).toBe('"Orders" cannot be split by "reason". One row of "Orders" can have several of "Letters", so it would count once for each of them.')
    expect(whyNot('turnover', 'target', 'region')).toBe('"Turnover" cannot be split by "region". No link of the map leads from "Orders" to "Targets". Draw one.')
    expect(whyNot('turnover', 'account', 'region')).toBeNull()
  })
  test('is nothing that agents may not use or not group by', () => {
    expect(whyNot('turnover', 'account', 'note')).toBe('Nothing may be split by "note": the map does not say "group" for it.')
    expect(whyNot('turnover', 'order', 'net_amount')).toBe('Nothing may be split by "net_amount": the map does not say "group" for it.')
    expect(whyNot('turnover', 'order', 'nothing')).toBe('There is no field "nothing".')
    const map = company()
    delete map.objects.account!.questions
    expect(namesBy('orders', map).filter((name) => name.startsWith('customer.'))).toEqual(['customer.country', 'customer.buyer_no', 'customer.changed_on'])
  })
  test('has months only when each of its numbers has a day', () => {
    const map = company()
    expect(splitsOf(map, checkAcross('claims-per-thousand', map).number!).days).toEqual({ isPossible: true })
    map.numbers['claims-per-thousand'] = number('claims-per-thousand', { thing: 'customer', formula: 'claims / customers' })
    map.numbers.customers = number('customers', { title: 'Customers', thing: 'customer' })
    expect(splitsOf(map, checkAcross('claims-per-thousand', map).number!).days).toEqual({ isPossible: false, why: 'Nobody has said on which day a row of "Customers" counts, so there are no months of it. Write "day" into its file.' })
  })
  test('is the same in whichever order the map is read', () => {
    const map = company()
    const turned = { ...map, links: Object.fromEntries(Object.entries(map.links).reverse()), objects: Object.fromEntries(Object.entries(map.objects).reverse()) }
    expect(namesBy('turnover', turned).sort()).toEqual(namesBy('turnover').sort())
  })
})

describe('what a row leads to', () => {
  const way = (map: ReturnType<typeof company>, from: string, to: string) => {
    const found = new Reach(map).to(from, to)
    return isWay(found) ? found.map(({ to: place }) => place) : found === undefined ? null : 'two ways'
  }
  test('goes along links to one, and never to several', () => {
    const map = company()
    expect(way(map, 'order-line', 'account')).toEqual(['object/order', 'object/buyer', 'thing/customer', 'object/account'])
    expect(way(map, 'order', 'order-line')).toBeNull()
    expect(way(map, 'order', 'order')).toEqual([])
    map.links['order-buyer']!.many = 'none'
    expect(way(map, 'buyer', 'order')).toEqual(['object/order'])
    for (const many of ['to', 'both'] as const) { map.links['order-buyer']!.many = many; expect(way(map, 'order', 'buyer')).toBeNull() }
  })
  test('goes over the thing to a part of it, and not over what stands nearer by chance', () => {
    const map = company()
    // a letter names its client and an order: the country is the one of the client
    expect(way(map, 'letter', 'buyer')).toEqual(['thing/customer', 'object/buyer'])
    expect(way(map, 'letter', 'order')).toEqual(['thing/order', 'object/order'])
  })
  test('is unclear over two ways of the same length, and clear when one is shorter', () => {
    const map = company()
    map.links.billed = link('billed', 'order', 'billed_to', 'buyer', 'buyer_no')
    expect(way(map, 'order', 'buyer')).toBe('two ways')
    expect(way(map, 'order-line', 'account')).toBe('two ways')
    expect(whyIn(map, new Reach(map), 'order-line', 'account')).toBe('There are two ways from "Order lines" to "Accounts", and nobody has said which one is meant. Draw a link that leads there directly.')
    map.links.direct = link('direct', 'order-line', 'account_no', 'account', 'account_no')
    // the table lies in another database, so a link between two objects cannot be followed
    expect(way(map, 'order-line', 'account')).toBe('two ways')
    map.links.direct = link('direct', 'order-line', 'account_no', { thing: 'customer' })
    expect(way(map, 'order-line', 'account')).toEqual(['thing/customer', 'object/account'])
  })
  test('ends at a part of a thing that has several rows for it', () => {
    const map = company()
    map.things.customer!.in.support = { object: 'letter', key: 'client_ref' }
    expect(way(map, 'order', 'letter')).toBeNull()
    expect(whyIn(map, new Reach(map), 'order', 'letter')).toBe('One row of "Orders" can have several of "Letters", so it would count once for each of them.')
  })
  test('does not fall over links to what is not there, circles and long chains', () => {
    const map = company()
    map.links.gone = link('gone', 'order', 'x', { thing: 'nothing' })
    map.links.away = link('away', 'nowhere', 'x', 'order', 'y')
    map.links.self = link('self', 'order', 'before', 'order', 'order_no')
    map.things.customer!.in.old = { object: 'nowhere', key: 'no' }
    expect(way(map, 'order', 'account')).toEqual(['object/buyer', 'thing/customer', 'object/account'])
    for (let n = 0; n < 2_000; n++) {
      map.objects[`t-${n}`] = object(`t-${n}`, 'erp', ['id'], { id: { type: 'string' } })
      map.links[`l-${n}`] = link(`l-${n}`, `t-${n}`, 'id', `t-${n + 1}`, 'id')
    }
    const before = performance.now()
    expect(way(map, 't-0', 't-6')).toHaveLength(6)
    expect(way(map, 't-0', 't-7')).toBeNull()
    expect(whyIn(map, new Reach(map), 't-0', 't-1900')).toBe('No link of the map leads from "T 0s" to "T 1900s". Draw one.')
    expect(performance.now() - before).toBeLessThan(500)
  })
  test('knows a side of a link by the fields of the thing', () => {
    const map = company()
    map.links.by = { ...map.links['letter-customer']!, id: 'by', from: { thing: 'customer', fields: ['region'] } as LinkEnd, to: { object: 'target', fields: ['region'] } as LinkEnd, many: 'both' } as never
    expect(new Reach(map).beside(objectPlace('account'))).toEqual(['thing/customer', 'object/target'])
  })
  test('finds the field of a thing where the map says it counts', () => {
    const map = company()
    const customer = map.things.customer!
    expect(fieldOfThing(map, customer, 'country')).toEqual({ part: 'erp', object: 'buyer', field: 'country' })
    delete customer.leads
    expect(fieldOfThing(map, customer, 'country')).toEqual({ part: 'crm', object: 'account', field: 'country' })
    expect(fieldOfThing(map, customer, 'credit')).toEqual({ part: 'erp', object: 'buyer', field: 'credit' })
    customer.in.erp!.fields = { place: 'country' }
    expect(fieldOfThing(map, customer, 'place')).toEqual({ part: 'erp', object: 'buyer', field: 'country' })
    expect(fieldOfThing(map, customer, 'constructor')).toBeUndefined()
  })
})
