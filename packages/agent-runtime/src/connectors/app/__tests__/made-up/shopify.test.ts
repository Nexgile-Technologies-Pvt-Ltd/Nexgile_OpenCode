/** Shopify against its made-up copy: refunds that are made once and are never more than what is left, also while a bank is still at it, keys that are forgotten after a day, the stock beside a shop that sells, people that an app may not see, and what is new. */
import { describe, expect, test } from 'bun:test'
import { DEV_SHOPIFY, shopifyToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const DAY = 24 * 60 * MINUTE
const world = madeUpWorld({ app: 'shopify', service: 'shopify', person: 'adam', secretOf: shopifyToken, fields: { shop: DEV_SHOPIFY.shop } })
const { read, answered, done, notDone, notRead, write, state, later, as, entries } = world
const shop = (command: string, input: JsonObject = {}): Promise<any> => world.apps.do('shopify', command, input)

const order = (name: string): any => state().orders.find((one: any) => one.name === name)
const numberOf = (name: string): string => String(order(name).id)
const refunds = (name: string): any[] => order(name).refunds
const goods = (sku: string): any => state().goods.find((one: any) => one.sku === sku)
const variant = (sku: string): string => String(goods(sku).id)
const back = (name: string, amount: string, more: JsonObject = {}): JsonObject => ({ order: numberOf(name), amount, currency: 'EUR', ...more })
const cents = (name: string): number[] => refunds(name).flatMap(({ payments }) => payments.map(({ amount }: any) => amount))
/** The answer of this change is lost, after Shopify has done it. */
const loseThe = (what: string) => world.apps.fault({ fault: 'lost_answer', service: 'shopify', says: what })
const readOrder = (name: string): Promise<any> => read('read-order', { order: numberOf(name) })

describe('a refund is never more than what is left', () => {
  test('goes the way the money came, says what is left, and has the words of the company with it', async () => {
    expect(await done('make-refund', back('#1001', '20', { currency: 'eur', note: 'Broken on arrival' }))).toEqual({ refund: String(refunds('#1001')[0].id), order: numberOf('#1001'), currency: 'EUR', amount: '20.00', byHand: '0.00', state: 'done', left: '194.80' })
    expect(refunds('#1001')[0].note).toMatch(/^Broken on arrival \[nexgile_key [0-9a-f-]{36}\]$/)
    expect(await read('find-refunds', { order: numberOf('#1001') })).toMatchObject([{ amount: '20.00', note: 'Broken on arrival', state: 'done', items: [] }])
    expect(await done('make-refund', back('#1001', '194.8'))).toMatchObject({ left: '0.00' })
    expect(await readOrder('#1001')).toMatchObject({ payment: 'refunded', paid: '214.80', refunded: '214.80', left: '0.00' })
    expect(refunds('#1001')[1].note).toMatch(/^\[nexgile_key/)
    expect((await read('find-refunds', { order: numberOf('#1001') })).map(({ note }: any) => note)).toEqual([null, 'Broken on arrival'])
  })

  test('one that is more, in another currency or with a part of a coin does not leave our side', async () => {
    await notDone('make-refund', back('#1002', '84.91'), 'Only 84.90 EUR can still be refunded of the order #1002, and 84.91 EUR are asked for: 124.90 EUR were paid, and 40.00 EUR went back or are on their way. Nothing was refunded.')
    await notDone('make-refund', back('#1003', '10'), 'The customer has paid in JPY, and the refund is in EUR. Nothing was refunded.')
    for (const amount of ['0', '-1', '-0.01', '1.001', '1,00', 'all']) await notDone('make-refund', back('#1002', amount), /amount/)
    await notDone('make-refund', back('#1003', '100.5', { currency: 'JPY' }), /amount/)
    await done('make-refund', back('#1002', '84.90'))
    await notDone('make-refund', back('#1002', '0.01'), 'Nothing can still be refunded of the order #1002')
    await notDone('make-refund', back('#1005', '1'), 'Nobody has paid anything for the order #1005 yet, so there is nothing to refund. The state of its payment is "authorized".')
    await notDone('make-refund', { order: '1001', amount: '1', currency: 'EUR' }, 'Shopify shows no order 1001')
    await notDone('make-refund', { order: '#1001', amount: '1', currency: 'EUR' }, 'is found with "Find orders"')
    await notDone('make-refund', back('#1001', '1', { note: 'x [nexgile_key 00000000-0000-4000-8000-000000000000]' }), 'ends like a key of the Runtime')
    expect(cents('#1002')).toEqual([4_000, 8_490])
  })

  test('counts what is still on its way, which the shop itself does not know of', async () => {
    await shop('bank', { does: 'is_slow' })
    expect(await done('make-refund', back('#1001', '200'))).toMatchObject({ state: 'pending', left: '14.80' })
    // Shopify says that nothing went back yet
    expect(await read('find-orders', { name: '#1001' })).toMatchObject([{ payment: 'paid', refunded: '0.00' }])
    expect(await readOrder('#1001')).toMatchObject({ payment: 'paid', refunded: '200.00', left: '14.80' })
    await notDone('make-refund', back('#1001', '14.81'), 'Only 14.80 EUR can still be refunded')
    await shop('bank', { does: 'refuses' })
    expect(await read('read-refund', { refund: String(refunds('#1001')[0].id) })).toMatchObject({ state: 'failed', amount: '0.00' })
    // the bank has refused it, so all of it is there again
    expect(await readOrder('#1001')).toMatchObject({ refunded: '0.00', left: '214.80' })
    await shop('bank', { does: 'answers' })
    expect(await done('make-refund', back('#1001', '214.80'))).toMatchObject({ state: 'done', left: '0.00' })
  })

  test('one that the bank refuses at once is not done, and one that it refuses in part says so', async () => {
    await shop('bank', { does: 'refuses' })
    const refused = await write('make-refund', back('#1001', '10'))
    expect(refused).toMatchObject({ kind: 'refused', code: 'server_refused' })
    expect((refused as unknown as { message: string }).message).toContain('its payment failed. The customer gets nothing from it.')
    // the largest part goes to the card, and the rest to the gift card
    expect(await done('make-refund', back('#1004', '134.80'))).toMatchObject({ state: 'partly_failed', amount: '20.00', left: '114.80' })
    expect(await readOrder('#1004')).toMatchObject({ refunded: '20.00', left: '114.80' })
  })

  test('two at the same moment both pass here, and Shopify refuses the second one', async () => {
    // both have read the order before one of them refunds
    world.apps.fault({ fault: 'slow', service: 'shopify', says: 'refunds(first', ms: 150, times: 2 })
    const both = await Promise.all([write('make-refund', back('#1002', '80')), write('make-refund', back('#1002', '80'))])
    expect(both.map(({ kind }) => kind).toSorted()).toEqual(['done', 'refused'])
    expect((both.find(({ kind }) => kind === 'refused') as unknown as { message: string }).message).toContain('Refund amount cannot exceed the amount that is available for refund (4.9 EUR)')
    expect(cents('#1002')).toEqual([4_000, 8_000])
  })

  test('an order that somebody has changed since it was read is read again first', async () => {
    const { version } = await answered('read-order', { order: numberOf('#1001') }) as unknown as { version: string }
    await shop('refund', { order: '#1001', cents: 500 })
    await notDone('make-refund', back('#1001', '10'), 'Somebody has changed this order in Shopify since it was read', 'version_changed', { expectVersion: version })
    const now = await answered('read-order', { order: numberOf('#1001') }) as unknown as { version: string }
    expect(await done('make-refund', back('#1001', '10'), { expectVersion: now.version })).toMatchObject({ left: '199.80' })
  })

  test('is spread over the ways in which the customer has paid, as few as possible', async () => {
    expect(await readOrder('#1004')).toMatchObject({ paidWith: ['Gift card', 'Shopify Payments'], left: '134.80' })
    await done('make-refund', back('#1004', '100'))
    expect(refunds('#1004')[0].payments).toMatchObject([{ gateway: 'shopify_payments', amount: 10_000 }])
    await done('make-refund', back('#1004', '30'))
    expect(refunds('#1004')[1].payments).toMatchObject([{ gateway: 'gift_card', amount: 2_000 }, { gateway: 'shopify_payments', amount: 1_000 }])
    expect(await readOrder('#1004')).toMatchObject({ left: '4.80' })
  })

  test('says what somebody has to pay out by hand', async () => {
    expect(await done('make-refund', back('#1006', '50'))).toMatchObject({ amount: '50.00', byHand: '50.00', state: 'done', left: '0.00' })
    expect(await read('find-refunds', { order: numberOf('#1006') })).toMatchObject([{ byHand: '50.00' }])
  })
})

describe('a refund is made once', () => {
  test('when its answer is lost, the same call has it, also when Shopify has forgotten the key', async () => {
    for (const [amount, left] of [['30', '184.80'], ['40', '144.80']]) {
      loseThe('refundCreate')
      const wants = world.call('make-refund', back('#1001', amount!))
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      if (amount === '40') later(26 * 60 * MINUTE)
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { refund: String(refunds('#1001').at(-1).id), amount: `${amount}.00`, left } })
    }
    expect(cents('#1001')).toEqual([3_000, 4_000])
  })
  test('one that is there already counts, although nothing is left for a second one', async () => {
    loseThe('refundCreate')
    const wants = world.call('make-refund', back('#1001', '214.80'))
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { amount: '214.80', left: '0.00' } })
    expect(refunds('#1001')).toHaveLength(1)
  })
  test('what arrives twice is made once, and two that somebody wants are two', async () => {
    world.apps.fault({ fault: 'twice', service: 'shopify', says: 'refundCreate' })
    await done('make-refund', back('#1001', '10'))
    expect(refunds('#1001')).toHaveLength(1)
    await done('make-refund', back('#1001', '10'))
    expect(refunds('#1001')).toHaveLength(2)
  })
  test('a failure of Shopify in between leaves it unclear, and asking once more makes it clear', async () => {
    world.apps.fault({ fault: 'error_500', service: 'shopify', says: 'refundCreate', times: 1 })
    const wants = world.call('make-refund', back('#1001', '10'))
    const first = await world.connector.write(wants)
    if (first.kind !== 'done') expect(await world.connector.write(wants)).toMatchObject({ kind: 'done' })
    expect(cents('#1001')).toEqual([1_000])
  })
  test('too many calls at once are a reason to wait, and not a refusal', async () => {
    world.apps.fault({ fault: 'limit_429', service: 'shopify', says: 'refundCreate', times: 1 })
    const outcome = await write('make-refund', back('#1001', '10'))
    if (outcome.kind !== 'done') expect(outcome).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
    expect(cents('#1001').length).toBe(outcome.kind === 'done' ? 1 : 0)
  })
})

describe('goods in a refund', () => {
  test('are worked out by Shopify, and a colleague sees the same sum', async () => {
    const { items } = await readOrder('#1001')
    expect(items.map(({ title, quantity, left, notSent, price }: any) => [title, quantity, left, notSent, price])).toEqual([['Headlamp', 2, 2, 0, '40.00'], ['Rain jacket, M / Blue', 1, 1, 0, '129.90']])
    const lamp = items[0].item
    expect(await read('work-out-refund', { order: numberOf('#1001'), items: [{ item: lamp, quantity: 2, stock: 'returned' }], shipping: '4.90' })).toMatchObject({ amount: '84.90', shipping: '4.90', tax: '12.77', left: '214.80', items: [{ item: lamp, quantity: 2, amount: '80.00' }] })
    expect(await read('work-out-refund', { order: numberOf('#1002') })).toMatchObject({ amount: '84.90', shipping: '4.90', left: '84.90' })
    await notRead('work-out-refund', { order: numberOf('#1001'), shipping: '5' }, 'Only 4.90 EUR were paid for the shipping')
    await notRead('work-out-refund', { order: numberOf('#1001'), items: [{ item: lamp, quantity: 3 }] }, 'Only 2 of "Headlamp" can still be given back, and 3 are asked for.')
    await notRead('work-out-refund', { order: numberOf('#1001'), items: [{ item: lamp, quantity: 1 }, { item: lamp, quantity: 2 }] }, 'and 3 are asked for')
    await notRead('work-out-refund', { order: numberOf('#1001'), items: [{ item: '7', quantity: 1 }] }, 'There is no item 7 in this order')
  })
  test('that are paid back by hand already are worth no more than what is left', async () => {
    await shop('refund', { order: '#1001', cents: 20_000 })
    const { items } = await readOrder('#1001')
    const { output, notes } = await answered('work-out-refund', { order: numberOf('#1001'), items: [{ item: items[1].item, quantity: 1 }] }) as unknown as { output: any; notes: string[] }
    expect(output).toMatchObject({ amount: '14.80', left: '14.80' })
    expect(notes).toEqual([])
    // while the bank is still at it, Shopify offers more than is left
    await shop('bank', { does: 'is_slow' })
    await shop('refund', { order: '#1001', cents: 1_000 })
    const later = await answered('work-out-refund', { order: numberOf('#1001'), items: [{ item: items[1].item, quantity: 1 }] }) as unknown as { output: any; notes: string[] }
    expect([later.output.amount, later.notes]).toEqual(['4.80', ['This is what is left of the payments. For these goods alone, Shopify would give back more.']])
  })
  test('go back to the stock only when they were sent, and where somebody says', async () => {
    const [lamp] = (await readOrder('#1001')).items
    const before = goods('LAMP-1').stock
    await notDone('make-refund', back('#1001', '40', { items: [{ item: lamp.item, quantity: 1, stock: 'not_sent' }] }), 'were sent already. Write "returned" when they are back.')
    await done('make-refund', back('#1001', '40', { items: [{ item: lamp.item, quantity: 1, stock: 'returned' }] }))
    await done('make-refund', back('#1001', '40', { items: [{ item: lamp.item, quantity: 1, stock: 'returned' }], location: '7002' }))
    const after = goods('LAMP-1').stock
    expect([after[7001].available - before[7001].available, after[7002].available - before[7002].available]).toEqual([1, 1])
    await notDone('make-refund', back('#1001', '1', { items: [{ item: lamp.item, quantity: 1 }] }), 'Only 0 of "Headlamp" can still be given back')
    const [tour] = (await readOrder('#1006')).items
    await notDone('make-refund', back('#1006', '25', { items: [{ item: tour.item, quantity: 1, stock: 'returned' }] }), 'does not know that 1 of the item')
    expect(await read('find-refunds', { order: numberOf('#1001') })).toMatchObject([{ items: [{ title: 'Headlamp', sku: 'LAMP-1', quantity: 1, stock: 'returned' }] }, {}])
  })
  test('can go with a part of the shipping, which is a part of the amount', async () => {
    await done('make-refund', back('#1001', '4.90', { shipping: '4.90' }))
    expect(refunds('#1001')[0]).toMatchObject({ shipping: 490, payments: [{ amount: 490 }] })
    await notDone('make-refund', back('#1002', '1', { shipping: '4.90' }), '"shipping" is a part of the amount')
    await notDone('make-refund', back('#1001', '4.90', { shipping: '4.90' }), 'Shipping refund cannot exceed', 'server_refused')
  })
  test('the customer hears of it only when somebody wants it', async () => {
    await done('make-refund', back('#1001', '1'))
    expect(state().mails).toEqual([])
    await done('make-refund', back('#1001', '1', { notify: true }))
    expect(state().mails).toEqual([{ to: 'kim@kunde.test', about: 'Refund for order #1001' }])
  })
})

describe('orders', () => {
  const names = async (input: JsonObject) => (await read('find-orders', input)).map(({ name }: any) => name)
  test('are found by what a customer knows, and not by what only begins like it', async () => {
    expect(await names({})).toEqual(['#1007', '#1006', '#1005', '#1004', '#1003', '#1002', '#1001', '#0950'])
    expect(await names({ name: '1001' })).toEqual(['#1001'])
    expect(await names({ name: '#100' })).toEqual([])
    expect(await names({ mail: 'KIM@kunde.test' })).toEqual(['#1002', '#1001', '#0950'])
    expect(await names({ mail: 'kim@' })).toEqual([])
    expect(await names({ customer: (await readOrder('#1004')).customer })).toEqual(['#1004'])
    expect(await names({ payment: 'authorized' })).toEqual(['#1005'])
    expect(await names({ payment: 'partly_refunded', sending: 'sent' })).toEqual(['#1002'])
    expect(await names({ sending: 'not_sent', sku: 'LAMP-1' })).toEqual(['#1007', '#1003'])
    expect(await names({ tag: 'VIP' })).toEqual(['#1001'])
    expect(await names({ words: 'wind "weather"' })).toEqual([])
    expect(await names({ words: 'Tent' })).toEqual(['#1005', '#0950'])
    expect(await names({ madeFrom: '2027-03-29T00:00:00Z', madeTo: '2027-03-30T08:30:00Z' })).toEqual(['#1006', '#1005'])
    await shop('change', { order: '#1007', cancelled: true })
    expect([await names({ isCancelled: true }), (await names({ isCancelled: false })).length]).toEqual([['#1007'], 7])
    // whatever somebody writes stays a word
    expect(await names({ words: 'x" OR name:"1001' })).toEqual([])
    expect(await names({ tag: 'vip" -status:open' })).toEqual([])
    await notRead('find-orders', { customer: 'kim' }, '"customer" has to be the number that Shopify has given')
  })
  test('come page by page, and say when there are more', async () => {
    world.apps.limits(false)
    for (let count = 0; count < 130; count++) await shop('order', { customer: 'una', shipping: count })
    const all = await answered('find-orders', { mail: "una.o'neill@oneill.test" })
    expect([(all.output as unknown[]).length, all.more]).toEqual([131, false])
    const some = await answered('find-orders', { mail: "una.o'neill@oneill.test" }, { limit: 101 })
    expect([(some.output as unknown[]).length, some.more]).toEqual([101, true])
    world.apps.fault({ fault: 'small_pages', service: 'shopify', size: 7, times: 100 })
    const found = await answered('find-orders', { sku: 'LAMP-1' })
    expect([new Set((found.output as Array<{ order: string }>).map((one) => one.order)).size, found.more]).toEqual([134, false])
  })
  test('show who has ordered only to an app that may see it, and the rest all the same', async () => {
    expect(await readOrder('#1004')).toMatchObject({ customerName: "Una O'Neill", mail: "una.o'neill@oneill.test", city: 'Köln', country: 'DE' })
    await shop('may', { person: 'adam', scopes: ['read_orders', 'write_orders', 'read_products'] })
    const { output, notes } = await answered('read-order', { order: numberOf('#1004') }) as unknown as { output: any; notes: string[] }
    expect(output).toMatchObject({ customer: null, customerName: null, mail: null, city: null, left: '134.80' })
    expect(notes).toEqual([expect.stringContaining('"read_customers"')])
    // an order older than 60 days is not there for it, and a refund needs nobody's name
    await notRead('read-order', { order: numberOf('#0950') }, 'needs the right "read_all_orders" too')
    expect(await done('make-refund', back('#1004', '10'))).toMatchObject({ left: '124.80' })
    await shop('may', { person: 'adam', scopes: ['read_products'] })
    await notRead('find-orders', {}, /read_orders|Read orders/, 'not_allowed')
  })
  test('take a note and tags, and nobody loses what a colleague has written', async () => {
    const id = numberOf('#1001')
    const { found } = await world.lost('change-order', { order: id, note: 'Ring twice', addTags: ['checked', 'VIP'], removeTags: ['nothing'] }, { says: 'orderUpdate' })
    expect(found).toMatchObject({ kind: 'found', output: { order: id } })
    expect(order('#1001')).toMatchObject({ note: 'Ring twice', tags: ['vip', 'checked'] })
    await shop('change', { order: '#1001', tags: ['vip', 'checked', 'by hand'] })
    await done('change-order', { order: id, removeTags: ['CHECKED'] })
    expect(order('#1001')).toMatchObject({ note: 'Ring twice', tags: ['vip', 'by hand'] })
    await done('change-order', { order: id, note: null })
    expect(order('#1001').note).toBeNull()
    await notDone('change-order', { order: id }, 'Say what is to be changed')
    await notDone('change-order', { order: id, addTags: ['a, b'] }, 'takes no comma in a tag')
    await notDone('change-order', { order: id, addTags: ['a'], removeTags: ['A'] }, 'The same tag stands in')
    await notDone('change-order', { order: '1', note: 'x' }, 'Shopify shows no order 1')
  })
  test('are cancelled once and without a refund, and what was only reserved is set free', async () => {
    const id = numberOf('#1007')
    const before = goods('LAMP-1').stock[7001]
    const { found } = await world.lost('cancel-order', { order: id, reason: 'customer', restock: true, note: 'By phone' }, { says: 'orderCancel(' })
    expect(found).toMatchObject({ kind: 'found', output: { order: id, isDone: true } })
    expect([order('#1007').is_cancelled, refunds('#1007'), state().mails, goods('LAMP-1').stock[7001].available - before.available]).toEqual([true, [], [], 1])
    await notDone('cancel-order', { order: id, reason: 'staff' }, 'The order #1007 is cancelled already')
    // the money has its own action, with its own approval
    expect(await done('make-refund', back('#1007', '44.90'))).toMatchObject({ left: '0.00' })
    await done('cancel-order', { order: numberOf('#1005'), reason: 'fraud', notify: true })
    expect(await readOrder('#1005')).toMatchObject({ payment: 'voided', isCancelled: true, left: '0.00' })
    expect(state().mails).toEqual([{ to: expect.any(String), about: 'Order #1005 was cancelled' }])
  })
  test('that take a while to be cancelled are asked again, and nobody cancels twice', async () => {
    await shop('jobs', { seconds: 30 })
    const id = numberOf('#1007')
    const wants = world.call('cancel-order', { order: id, reason: 'customer' })
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { isDone: false } })
    expect(await readOrder('#1007')).toMatchObject({ isCancelled: false })
    later(MINUTE)
    expect(await readOrder('#1007')).toMatchObject({ isCancelled: true, cancelledAt: expect.any(String) })
    expect(state().changes.filter((one: string) => one.startsWith('cancel'))).toHaveLength(1)
  })
})

describe('the stock beside a shop that sells', () => {
  const change = (by: number, more: JsonObject = {}): JsonObject => ({ variant: variant('LAMP-1'), location: '7001', by, reason: 'received', ...more })
  const there = () => goods('LAMP-1').stock[7001].available
  test('goes up and down by what somebody says, and never below zero', async () => {
    const before = there()
    expect(await done('change-stock', change(6))).toEqual({ variant: variant('LAMP-1'), location: '7001', before, now: before + 6 })
    expect(await done('change-stock', change(-6, { reason: 'damaged' }))).toMatchObject({ now: before })
    await notDone('change-stock', change(-before - 1), `Only ${before} are there, and ${before + 1} are to be taken away. Nothing was changed.`)
    await notDone('change-stock', change(0), '"by" is 0')
    await notDone('change-stock', change(1, { location: '7009' }), 'is not kept at the location 7009')
    await notDone('change-stock', change(1, { variant: '9' }), 'Shopify shows no goods with the number 9')
    await notDone('change-stock', change(1, { variant: variant('TOUR') }), 'does not count the stock of "Guided tour')
    expect(there()).toBe(before)
    await done('change-stock', change(-before))
    expect(there()).toBe(0)
  })
  test('counts with what was sold in the same moment', async () => {
    const before = there()
    world.apps.fault({ fault: 'slow', service: 'shopify', says: 'inventoryLevel(locationId', ms: 80 })
    const [outcome] = await Promise.all([done('change-stock', change(5)), Bun.sleep(30).then(() => shop('sell', { sku: 'LAMP-1', quantity: 2 }))])
    expect(outcome).toMatchObject({ before: before - 2, now: before + 3 })
    expect(there()).toBe(before + 3)
  })
  test('changes once when the answer is lost, also while the shop sells on', async () => {
    const before = there()
    loseThe('inventoryAdjustQuantities')
    const wants = world.call('change-stock', change(5))
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    await shop('sell', { sku: 'LAMP-1', quantity: 1 })
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { before, now: before + 5 } })
    expect(there()).toBe(before + 4)
  })
  test('after a day nobody can say whether it was changed, and nothing goes out', async () => {
    const before = there()
    loseThe('inventoryAdjustQuantities')
    const wants = world.call('change-stock', change(5))
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    // it is sold down to the number that stood there before, so the number says nothing
    await shop('sell', { sku: 'LAMP-1', quantity: 5 })
    later(DAY)
    // for the ledger it is a call that did not arrive, so it says nothing about the first one
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('Nobody can tell any more whether the stock was changed') })
    expect(there()).toBe(before)
  })
  test('is shown for each location, and a closed one is gone', async () => {
    expect(await read('read-stock', { variant: variant('LAMP-1') })).toMatchObject([{ locationName: 'Lager Köln' }, { locationName: 'Laden Berlin', available: 3, onHand: 3 }])
    await shop('location', { location: '7002', open: false })
    expect((await read('read-stock', { variant: variant('LAMP-1') })).map(({ location }: any) => location)).toEqual(['7001'])
    expect(await read<unknown>('find-locations', {})).toEqual([{ location: '7001', name: 'Lager Köln' }])
    await notDone('change-stock', change(1, { location: '7002' }), 'is not kept at the location 7002')
    const { output, notes } = await answered('read-stock', { variant: variant('TOUR') }) as unknown as { output: any[]; notes: string[] }
    expect([output.length, notes]).toEqual([1, ['Shopify does not count the stock of these goods, so the numbers say nothing.']])
  })
  test('goods are found by their number, and by words with every sign in them', async () => {
    const skus = async (input: JsonObject) => (await read('find-products', input)).map(({ sku }: any) => sku)
    expect(await skus({ sku: 'jacket-m' })).toEqual(['JACKET-M'])
    expect(await skus({ sku: 'JACKET' })).toEqual([])
    expect(await skus({ words: 'jacket' })).toEqual(['JACKET-M', 'JACKET-L'])
    expect(await skus({ words: 'Tent "Wind & Weather" 100%' })).toEqual(['TENT'])
    expect(await skus({ state: 'archived' })).toEqual([null])
    expect(await read('find-products', { sku: 'TOUR' })).toMatchObject([{ isCounted: false, stock: null, price: '25.00', currency: 'EUR' }])
  })
})

describe('what is new', () => {
  test('starts once for each order, each cancellation and each refund', async () => {
    const made = await shop('order', { customer: 'otto', items: { 'JACKET-L': 1 }, tags: ['vip'] })
    await shop('order', { customer: null as never, items: { 'LAMP-1': 1 } }).catch(() => {})
    later(MINUTE)
    expect((await entries('order-made', {}, 5)).map(({ name }: any) => name)).toContain(made.name)
    expect((await entries('order-made', { tag: 'vip' }, 5)).map(({ name }: any) => name)).toEqual([made.name])
    expect(await entries('order-made', { sku: 'TENT' }, 5)).toEqual([])
    // the order is old, and what happened to it is new
    await shop('refund', { order: '#1001', cents: 700, note: 'Late' })
    await shop('refund', { order: '#1001', cents: 300 })
    await done('make-refund', back('#1002', '1'))
    await shop('change', { order: '#1003', cancelled: true })
    later(MINUTE)
    expect((await entries('refund-made', {}, 5)).map(({ orderName, amount, note }: any) => [orderName, amount, note]).toSorted()).toEqual([['#1001', '3.00', null], ['#1001', '7.00', 'Late'], ['#1002', '1.00', null]])
    expect(await entries('order-cancelled', {}, 5)).toMatchObject([{ name: '#1003', isCancelled: true }])
    later(10 * MINUTE)
    expect([await entries('refund-made', {}, 5), await entries('order-cancelled', {}, 5)]).toEqual([[], []])
  })
  test('is complete also for an order with many refunds', async () => {
    const { name } = await shop('order', { items: { TENT: 1 } })
    for (let count = 0; count < 25; count++) await shop('refund', { order: name, cents: 100 + count })
    later(MINUTE)
    expect((await entries('refund-made', {}, 5)).filter((one: any) => one.orderName === name)).toHaveLength(25)
    expect(await readOrder(name)).toMatchObject({ left: '375.90' })
  })
})

describe('who may', () => {
  test('a right that is missing is named, and an app that was taken away has to be connected again', async () => {
    as('victor')
    expect(await read('find-orders', { name: '#1001' })).toMatchObject([{ customerName: null }])
    await notDone('make-refund', back('#1001', '1'), /Change orders|write_orders/i, 'not_allowed')
    await notDone('change-stock', { variant: variant('LAMP-1'), location: '7001', by: 1, reason: 'other' }, /write_inventory|stock/i, 'not_allowed')
    as('eddie')
    await done('change-stock', { variant: variant('LAMP-1'), location: '7001', by: 1, reason: 'other' })
    await notRead('read-order', { order: numberOf('#1001') }, /read_orders|orders/i, 'not_allowed')
    as('adam')
    await shop('revoke', { person: 'adam' })
    await notRead('find-locations', {}, /sign in|token|key/i, 'sign_in_needed')
  })
  test('a program gets its token by itself, sends it in the header of Shopify, and gets another one when it is over', async () => {
    world.asProgram(DEV_SHOPIFY.clientId, DEV_SHOPIFY.clientSecret)
    expect(await read('find-orders', { name: '#1001' })).toMatchObject([{ name: '#1001', mail: 'kim@kunde.test' }])
    expect(await world.connector.account('office', 'mine', null)).toMatchObject({ ok: true, name: 'Acme Outdoor', id: 'acme-outdoor.myshopify.com' })
    // "Tokens expire after 24 hours"
    later(DAY + MINUTE)
    expect(await done('make-refund', back('#1001', '10'))).toMatchObject({ left: '204.80' })
    world.apps.fault({ fault: 'token_ended', service: 'shopify', path: '/admin/api/2026-10/graphql.json' })
    expect(await done('make-refund', back('#1001', '10'))).toMatchObject({ left: '194.80' })
    await shop('app', { installed: false })
    later(2 * DAY)
    await notRead('find-locations', {}, 'app_not_installed', 'sign_in_needed')
  })
})
