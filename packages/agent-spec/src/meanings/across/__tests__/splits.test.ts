import { describe, expect, test } from 'bun:test'
import type { LinkEnd, Match } from '../../../schema/index.ts'
import { checkAcross, fieldOfThing, isWay, objectPlace, Reach, splitsOf, whyIn, whyNotSplit } from '../index.ts'
import { company, link, number, object, thing } from './company.ts'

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
  test('has no months when a day begins by two clocks, or nobody knows by which', () => {
    const zone = (zone: string | undefined, other?: string) => {
      const map = company()
      const { letter, order } = map.objects
      if (zone === undefined) delete letter!.questions!.time_zone
      else letter!.questions!.time_zone = zone
      if (other !== undefined) { order!.fields.ordered_on = { ...order!.fields.ordered_on!, format: 'date-time' } as never; order!.questions!.time_zone = other }
      return splitsOf(map, checkAcross('claims-per-thousand', map).number!).days
    }
    expect(zone(undefined)).toEqual({ isPossible: false, why: '"Letters" has times, and nobody has said by which clock a day begins there. So its months are not the ones of the other sums in this number. Write "time_zone" under "questions" of ontology/objects/letter.yaml.' })
    expect(zone('Europe/Berlin', 'America/New_York')).toEqual({ isPossible: false, why: 'A day of "Letters" begins by the clock of Europe/Berlin, and one of "Orders" by the clock of America/New_York. So their months are not the same time. Write the same "time_zone" into both of their files.' })
    expect(zone('Europe/Berlin', 'Europe/Berlin')).toEqual({ isPossible: true })
    // one sum has the clock of its table, as ever
    const map = company()
    delete map.objects.letter!.questions!.time_zone
    expect(splitsOf(map, checkAcross('claims', map).number!).days).toEqual({ isPossible: true })
    // and then no answer of a month is known either
    map.numbers['claims-per-thousand']!.known = { from: '2026-01-01', to: '2026-01-31', is: '4' } as never
    const { number: made, problems } = checkAcross('claims-per-thousand', map)
    expect(made).toBeNull()
    expect(problems.map(({ path, message }) => [path.join('.'), message.slice(0, 82)])).toEqual([['known.from', 'The known answer is about some days. "Letters" has times, and nobody has said by w']])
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
  test('goes on to the row that counts, where the one that is named can have a new number', () => {
    const map = company()
    map.things.customer!.in.erp!.moved_to = 'country'
    // the order names its buyer, and the country stands in the row with the new number of this buyer
    expect(way(map, 'order', 'buyer')).toEqual(['object/buyer', 'thing/customer', 'object/buyer'])
    expect(way(map, 'order', 'account')).toEqual(['object/buyer', 'thing/customer', 'object/account'])
    expect(way(map, 'letter', 'buyer')).toEqual(['thing/customer', 'object/buyer'])
    expect(way(map, 'buyer', 'buyer')).toEqual([])
    // and nobody follows a new number that the map lets no tables come together by
    map.objects.buyer!.fields.country!.agents_may = ['show', 'group']
    expect(way(map, 'order', 'account')).toBeNull()
  })
  test('never goes over a column by which the map lets no tables come together', () => {
    const map = company()
    map.objects['letter']!.fields['client_ref']!.agents_may = ['show', 'group']
    // and it does not take the customer of the order in place of whoever wrote the letter
    expect(way(map, 'letter', 'account')).toBeNull()
    expect(whyIn(map, new Reach(map), 'letter', 'account')).toBe('"client_ref" of "Letters" may not bring tables together: "agents_may" does not say "join" for it.')
    // the same for the key of a part, and for a part whose partners are only found by a match
    map.objects['letter']!.fields['client_ref']!.agents_may = ['join']
    expect(way(map, 'letter', 'buyer')).toEqual(['thing/customer', 'object/buyer'])
    map.objects['buyer']!.fields['buyer_no']!.agents_may = ['show']
    expect(whyIn(map, new Reach(map), 'letter', 'buyer')).toBe('"buyer_no" of "Buyers" may not bring tables together: "agents_may" does not say "join" for it.')
    map.things['customer']!.in['erp'] = { object: 'buyer', key: 'buyer_no', match: 'same-customer' }
    expect(whyIn(map, new Reach(map), 'letter', 'buyer')).toBe('The rows of "Buyers" find their partners only by the match "same-customer", and that one cannot be used here: it is not in the map, it is not approved yet, or a key of its two lists may not bring tables together.')
    // with the match in the map, whose lists may be compared, the same way is open again
    map.objects['buyer']!.fields['buyer_no']!.agents_may = ['show', 'join']
    const [from, to] = ['buyer', 'account'].map((id) => ({ object: id }))
    const match = (id: string) => ({ [id]: { id, title: 'The same customer', from, to } as unknown as Match })
    expect(way(Object.assign(map, { matches: match('same-customer') }), 'letter', 'buyer')).toEqual(['thing/customer', 'object/buyer'])
    expect(way(Object.assign(map, { matches: match('another') }), 'letter', 'buyer')).toBeNull()
    // where nothing hangs together anyway, no column is blamed
    expect(whyIn(map, new Reach(map), 'target', 'buyer')).toBe('No link of the map leads from "Targets" to "Buyers". Draw one.')
  })
  test('goes through the thing itself before it goes over a link more: the customer of a return, and not the one of its order', () => {
    const map = company()
    const ref = { type: 'string', agents_may: ['show', 'group', 'join'] }
    map.objects.goods = object('goods', 'warehouse', ['return_no'], { return_no: ref, client_ref: ref })
    map.objects.refund = object('refund', 'erp', ['return_no'], { return_no: ref, order_no: ref })
    map.things.return = thing('return', { warehouse: { object: 'goods', key: 'return_no' }, erp: { object: 'refund', key: 'return_no' } })
    map.links['refund-order'] = link('refund-order', 'refund', 'order_no', 'order', 'order_no')
    expect(way(map, 'refund', 'account')).toEqual(['object/order', 'object/buyer', 'thing/customer', 'object/account'])
    map.links['goods-customer'] = link('goods-customer', 'goods', 'client_ref', { thing: 'customer' })
    for (const end of ['account', 'buyer']) expect(way(map, 'refund', end)).toEqual(['thing/return', 'object/goods', 'thing/customer', `object/${end}`])
    // the order of a refund is still its own
    expect(way(map, 'refund', 'order')).toEqual(['object/order'])
    map.links['goods-buyer'] = link('goods-buyer', 'goods', 'buyer_ref', { thing: 'customer' })
    expect(way(map, 'refund', 'account')).toBe('two ways')
  })
  test('is unclear over two ways of the same length, and clear when one is shorter', () => {
    const map = company()
    map.links.billed = link('billed', 'order', 'billed_to', 'buyer', 'buyer_no')
    expect(way(map, 'order', 'buyer')).toBe('two ways')
    expect(way(map, 'order-line', 'account')).toBe('two ways')
    expect(whyIn(map, new Reach(map), 'order-line', 'account')).toBe('There are two ways from "Order lines" to "Accounts", and nobody has said which one is meant. Draw a link that leads there directly.')
    map.links.direct = link('direct', 'order-line', 'account_no', 'account', 'account_no')
    // two objects of two sources are compared as they are, as in a question
    expect(way(map, 'order-line', 'account')).toEqual(['object/account'])
    map.links.direct = link('direct', 'order-line', 'account_no', { thing: 'customer' })
    expect(way(map, 'order-line', 'account')).toEqual(['thing/customer', 'object/account'])
  })
  test('is one row of each part of a thing, also when its key is another one in its table', () => {
    const map = company()
    // the CRM has a number of its own for each account
    map.objects.account!.key = ['note']
    expect(way(map, 'order', 'account')).toEqual(['object/buyer', 'thing/customer', 'object/account'])
    expect(whyNot('turnover', 'account', 'region', map)).toBeNull()
    // and an order has several letters, whatever belongs to a claim
    expect(way(map, 'order', 'letter')).toBeNull()
  })
  test('does not fall over links to what is not there, circles and long chains', () => {
    const map = company()
    map.links.gone = link('gone', 'order', 'x', { thing: 'nothing' })
    map.links.away = link('away', 'nowhere', 'x', 'order', 'y')
    map.links.self = link('self', 'order', 'before', 'order', 'order_no')
    map.things.customer!.in.old = { object: 'nowhere', key: 'no' }
    expect(way(map, 'order', 'account')).toEqual(['object/buyer', 'thing/customer', 'object/account'])
    for (let n = 0; n < 2_000; n++) {
      map.objects[`t-${n}`] = object(`t-${n}`, 'erp', ['id'], { id: { type: 'string', agents_may: ['join'] } })
      map.links[`l-${n}`] = link(`l-${n}`, `t-${n}`, 'id', `t-${n + 1}`, 'id')
    }
    const before = performance.now()
    expect(way(map, 't-0', 't-6')).toHaveLength(6)
    expect(way(map, 't-0', 't-7')).toBeNull()
    expect(whyIn(map, new Reach(map), 't-0', 't-1900')).toBe('No link of the map leads from "T 0s" to "T 1900s". Draw one.')
    expect(performance.now() - before).toBeLessThan(500)
  })
  test('knows the next best way to the same place over other links, and that there is none', () => {
    const links = (way: ReturnType<Reach['another']>) => way?.flatMap(({ link }) => link ?? [])
    const reach = new Reach(company())
    // a letter names its customer, and an order that somebody placed
    expect(links(reach.another('letter', 'account'))).toEqual(['letter-order', 'order-buyer'])
    expect([reach.another('order', 'account'), reach.another('letter', 'article'), reach.another('letter', 'letter')]).toEqual([null, null, null])
    // of several the one with the fewest links: without a-b it is a-x-y-z-c, and without b-c it is a-b-w-c
    const map = { ...company(), things: {}, links: Object.fromEntries(['a-b', 'b-c', 'a-x', 'x-y', 'y-z', 'z-c', 'b-w', 'w-c'].map((id) => [id, link(id, id.split('-')[0]!, 'no', id.split('-')[1]!, 'no')])) }
    map.objects = Object.fromEntries(['a', 'b', 'c', 'w', 'x', 'y', 'z'].map((id) => [id, object(id, 'crm', ['no'], { no: { type: 'string', agents_may: ['show', 'group', 'join'] } })]))
    expect(links(new Reach(map).another('a', 'c'))).toEqual(['a-b', 'b-w', 'w-c'])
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
