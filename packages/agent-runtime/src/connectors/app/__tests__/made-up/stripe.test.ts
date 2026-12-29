/** Stripe against its made-up copy: refunds that are made once and are never more than what is left, amounts with the places of their currency, keys that are forgotten after a day, versions, a search that is a minute behind, and keys that may not do everything. */
import { describe, expect, test } from 'bun:test'
import { DEV_STRIPE, stripeKey } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const DAY = 24 * 60 * MINUTE
const world = madeUpWorld({ app: 'stripe', service: 'stripe', person: 'adam', secretOf: stripeKey, fields: { account: DEV_STRIPE.account } })
const { read, answered, done, notDone, notRead, write, state, later, as, entries } = world
const stripe = (command: string, input: JsonObject = {}) => world.apps.do('stripe', command, input)

const payments = (): any[] => state().payments
const ofOrder = (order: string): any => payments().find(({ metadata }) => metadata.order === order)
const inCurrency = (currency: string): any => payments().find((one) => one.currency === currency)
const refunds = (payment: string): any[] => state().refunds.filter((one: any) => one.payment === payment)
const customer = (name: string): any => state().customers.find((one: any) => one.name === name && !one.deleted)
/** With a key, the connection asks once more by itself. */
const KEY = { key: 'run-1/refund-1' }
const back = (payment: string, amount: string, currency = 'EUR', more: JsonObject = {}): JsonObject => ({ payment, amount, currency, ...more })

describe('a refund is never more than what is left', () => {
  test('goes to the payment, says what is left, and has the words of the company with it', async () => {
    const { id, intent } = ofOrder('B-2027-17')
    expect(await done('make-refund', back(id, '20', 'eur', { reason: 'requested_by_customer', fields: [{ name: 'case', value: 'C-12' }] }))).toEqual({ refund: refunds(id)[0].id, payment: id, currency: 'EUR', amount: '20.00', state: 'done', left: '100.00' })
    expect(refunds(id)[0]).toMatchObject({ amount: 2_000, reason: 'requested_by_customer', metadata: { case: 'C-12', nexgile_key: expect.stringMatching(/^[0-9a-f-]{36}$/) } })
    // a shop keeps the number of the intent, and it is the same payment
    expect(await done('make-refund', back(intent, '100.00'))).toMatchObject({ payment: id, amount: '100.00', left: '0.00' })
    expect(await read('read-payment', { payment: intent })).toMatchObject({ payment: id, paid: '120.00', refunded: '120.00', left: '0.00', state: 'done' })
    expect((await read('find-refunds', { payment: intent })).map(({ amount, fields }: any) => [amount, fields])).toEqual([['100.00', []], ['20.00', [{ name: 'case', value: 'C-12' }]]])
    expect((await read('find-refunds', { fields: [{ name: 'case', value: 'C-12' }], state: 'done' })).map(({ amount }: any) => amount)).toEqual(['20.00'])
    expect(await read<unknown>('find-refunds', { fields: [{ name: 'case', value: 'C-12' }], state: 'failed' })).toEqual([])
  })

  test('one that is more, in another currency or with a part of a coin does not leave our side', async () => {
    const { id } = ofOrder('B-2027-11')
    await notDone('make-refund', back(id, '39.91'), 'Only 39.90 EUR can still be refunded of this payment, and 39.91 EUR are asked for: 49.90 EUR were paid, and 10.00 EUR went back. Nothing was refunded.')
    await notDone('make-refund', back(id, '10', 'USD'), 'This payment was made in EUR, and the refund is in USD. Nothing was refunded.')
    for (const amount of ['0', '-1', '-0.01', '1.001', '1,00', 'all']) await notDone('make-refund', back(id, amount), /amount/)
    await done('make-refund', back(id, '39.90'))
    await notDone('make-refund', back(id, '0.01'), 'Nothing can still be refunded of this payment')
    await notDone('make-refund', back(ofOrder('B-2027-19').id, '1'), 'no money was taken, so there is nothing to refund')
    await notDone('make-refund', back(payments().find(({ status }) => status === 'failed').id, '1'), 'Its state is "failed"')
    await notDone('make-refund', back('cus_1', '1'), '"payment" has to be a number of Stripe')
    await notDone('make-refund', back('ch_none', '1'), 'No such charge', 'not_found')
    // nobody has asked Stripe for one of these
    expect(refunds(id)).toHaveLength(2)
  })

  test('two at the same moment both pass here, and Stripe refuses the second one', async () => {
    const { id } = ofOrder('B-2027-17')
    // both have read the payment before one of them refunds
    world.apps.fault({ fault: 'slow', service: 'stripe', method: 'GET', path: '/v1/refunds', ms: 150, times: 2 })
    const both = await Promise.all([write('make-refund', back(id, '100')), write('make-refund', back(id, '100'))])
    expect(both.map(({ kind }) => kind).toSorted()).toEqual(['done', 'refused'])
    expect((both.find(({ kind }) => kind === 'refused') as unknown as { message: string }).message).toContain('Refund amount (€100.00) is greater than unrefunded amount on charge (€20.00)')
    expect(refunds(id)).toHaveLength(1)
  })

  test('a payment that somebody has refunded since it was read is read again first', async () => {
    const { id } = ofOrder('B-2027-17')
    const { version } = await answered('read-payment', { payment: id }) as unknown as { version: string }
    await stripe('refund', { payment: id, coins: 500 })
    await notDone('make-refund', back(id, '10'), 'Somebody has changed this payment in Stripe since it was read', 'version_changed', { expectVersion: version })
    const now = await answered('read-payment', { payment: id }) as unknown as { version: string }
    expect(await done('make-refund', back(id, '10'), { expectVersion: now.version })).toMatchObject({ left: '105.00' })
  })

  test('a payment that the customer disputes is not refunded beside it', async () => {
    const { id } = ofOrder('B-2027-17')
    await stripe('dispute', { payment: id })
    await notDone('make-refund', back(id, '10'), 'has been charged back', 'server_refused')
    expect(await read('read-payment', { payment: id })).toMatchObject({ isDisputed: true })
  })

  test('what was taken counts, and not what was allowed, also while more of it is to come', async () => {
    const { id } = ofOrder('B-2027-19')
    await stripe('capture', { payment: id, coins: 5_000, more: true })
    expect(await read('read-payment', { payment: id })).toMatchObject({ amount: '80.00', paid: '50.00', refunded: '0.00', left: '50.00', state: 'done' })
    await notDone('make-refund', back(id, '50.01'), 'Only 50.00 EUR can still be refunded')
    expect(await done('make-refund', back(id, '50'))).toMatchObject({ left: '0.00' })
    await stripe('capture', { payment: id, coins: 1_000 })
    expect(await done('make-refund', back(id, '10'))).toMatchObject({ left: '0.00' })
  })
  test('where a shop speaks an older version, the rest that was let go counts as refunded, so less is said and never more', async () => {
    const { payment } = await stripe('pay', { customer: 'kim', coins: 10_000, reserve: true })
    await stripe('capture', { payment, coins: 3_000, older: true })
    expect(await read('read-payment', { payment })).toMatchObject({ amount: '100.00', paid: '30.00', refunded: '30.00', left: '0.00' })
  })
})

describe('a refund is made once', () => {
  test('when its answer is lost, the same call has it, also when nobody hears an answer for a long time', async () => {
    const { id } = ofOrder('B-2027-17')
    for (const [amount, left] of [['30', '90.00'], ['40', '50.00']]) {
      world.apps.fault({ fault: 'lost_answer', service: 'stripe', method: 'POST', path: '/v1/refunds' })
      const wants = world.call('make-refund', back(id, amount!))
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      // Stripe forgets a key after a day, and the refund has it with it
      if (amount === '40') later(26 * 60 * MINUTE)
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { refund: refunds(id).at(-1).id, amount: `${amount}.00`, left } })
    }
    expect(refunds(id).map(({ amount }) => amount)).toEqual([3_000, 4_000])
  })
  test('one that is there already counts, although nothing is left for a second one', async () => {
    const { id } = ofOrder('B-2027-17')
    world.apps.fault({ fault: 'lost_answer', service: 'stripe', method: 'POST', path: '/v1/refunds' })
    const wants = world.call('make-refund', back(id, '120'))
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { amount: '120.00', left: '0.00' } })
  })
  test('what arrives twice is made once, and two that somebody wants are two', async () => {
    const { id } = ofOrder('B-2027-17')
    world.apps.fault({ fault: 'twice', service: 'stripe', method: 'POST' })
    await done('make-refund', back(id, '10'))
    expect(refunds(id)).toHaveLength(1)
    await done('make-refund', back(id, '10'))
    expect(refunds(id)).toHaveLength(2)
  })
  test('one that fails at once is not done, and one that waits says so', async () => {
    await stripe('balance', { empty: true })
    expect(await done('make-refund', back(ofOrder('B-2027-17').id, '10'))).toMatchObject({ state: 'pending' })
    const { id } = payments().find((one) => one.id.startsWith('py_'))
    const refused = await write('make-refund', back(id, '10'))
    expect(refused).toMatchObject({ kind: 'refused', code: 'server_refused' })
    expect((refused as unknown as { message: string }).message).toContain('it failed: insufficient_funds. The customer gets nothing from it.')
    expect(await read('read-payment', { payment: id })).toMatchObject({ refunded: '0.00', left: '300.00' })
  })
  test('for a bank transfer Stripe asks the customer, and until then it can be cancelled', async () => {
    const { id } = payments().find((one) => one.id.startsWith('py_'))
    const { refund, state: how } = await done('make-refund', back(id, '100', 'EUR', { askAt: 'kim@kunde.test' }))
    expect([how, state().mails]).toEqual(['needs_customer', [{ to: 'kim@kunde.test', about: 'Where should €100.00 go?' }]])
    const { found } = await world.lost('cancel-refund', { refund }, { method: 'POST' })
    expect(found).toMatchObject({ kind: 'found', output: { refund } })
    expect(await read('read-refund', { refund })).toMatchObject({ state: 'cancelled', failedBecause: 'merchant_request' })
    await notDone('cancel-refund', { refund }, 'The state of this one is "cancelled"')
    const { refund: card } = await done('make-refund', back(ofOrder('B-2027-17').id, '10'))
    await notDone('cancel-refund', { refund: card }, 'Only a refund that waits for the customer can be cancelled')
  })
})

describe('an amount has the places of its currency', () => {
  test('yen have none, dinars have three with a 0 at the end, and the króna is counted in hundredths and has none', async () => {
    const [yen, dinar, krona] = [inCurrency('jpy').id, inCurrency('kwd').id, inCurrency('isk').id]
    expect(await read('read-payment', { payment: yen })).toMatchObject({ amount: '12000', currency: 'JPY' })
    expect(await read('read-payment', { payment: dinar })).toMatchObject({ amount: '45.120', currency: 'KWD' })
    expect(await read('read-payment', { payment: krona })).toMatchObject({ amount: '2500', currency: 'ISK' })
    await notDone('make-refund', back(yen, '100.5', 'JPY'), /amount/)
    await notDone('make-refund', back(dinar, '1.125', 'KWD'), 'only with a 0 at the third one')
    await notDone('make-refund', back(krona, '10.5', 'ISK'), /amount/)
    await done('make-refund', back(yen, '100', 'JPY'))
    await done('make-refund', back(dinar, '1.12', 'KWD'))
    await done('make-refund', back(krona, '500', 'ISK'))
    expect([yen, dinar, krona].map((one) => refunds(one)[0].amount)).toEqual([100, 1_120, 50_000])
  })
  test('the ariary has a fifth part by its norm, and Stripe counts only whole ones', async () => {
    const { payment } = await stripe('pay', { customer: 'kim', coins: 5_000, currency: 'mga' })
    expect(await read('read-payment', { payment })).toMatchObject({ amount: '5000.00', currency: 'MGA' })
    await notDone('make-refund', back(payment, '10.20', 'MGA'), 'Stripe takes MGA only in whole ones')
    await done('make-refund', back(payment, '10.00', 'MGA'))
    expect(refunds(payment)[0].amount).toBe(10)
  })
})

describe('payments', () => {
  test('are found by customer, number, day, amount, card, order and dispute', async () => {
    const kim = customer('Kim Kunde').id
    const orders = async (input: JsonObject) => (await read('find-payments', input)).map(({ fields, amount }: any) => fields[0]?.value ?? amount)
    expect(await orders({ customer: kim })).toEqual(['B-2027-17', '300.00', 'B-2027-11'])
    expect(await orders({ intent: ofOrder('B-2027-18').intent })).toEqual(['B-2027-18'])
    expect(await orders({ madeFrom: '2027-03-28T00:00:00Z', madeTo: '2027-03-29T00:00:00Z' })).toEqual(['B-2027-17'])
    expect(await orders({ amount: '120', currency: 'eur' })).toEqual(['B-2027-17'])
    expect(await orders({ amount: '12000', currency: 'JPY' })).toEqual(['B-2027-18'])
    expect(await orders({ cardEnds: '4444' })).toEqual(['B-2027-18'])
    expect(await orders({ fields: [{ name: 'order', value: 'B-2027-19' }], customer: customer('Otto Outside').id, madeFrom: '2027-03-01T00:00:00Z', madeTo: '2027-04-01T00:00:00Z' })).toEqual(['B-2027-19'])
    expect(await orders({ isDisputed: true })).toEqual(['60.00'])
    expect(await orders({ currency: 'CHF' })).toEqual([])
    await notRead('find-payments', { amount: '120' }, 'Say the "currency" of the amount too')
    await notRead('find-payments', { intent: 'pi_1', isDisputed: true }, '"intent" names one payment')
    await notRead('find-payments', { cardEnds: '44a4' }, 'four digits')
    await notRead('find-payments', { fields: [{ name: 'a\\b', value: 'x' }] }, 'takes no "\\"')
    await notRead('find-payments', { isDisputed: false, currency: 'EUR', amount: '1', cardEnds: '4242', customer: kim, madeFrom: '2027-03-01T00:00:00Z', madeTo: '2027-04-01T00:00:00Z', fields: ['a', 'b', 'c', 'd'].map((name) => ({ name, value: 'x' })) }, 'at most ten things')
  })
  test('come page by page, and say when there are more', async () => {
    for (let count = 0; count < 130; count++) await stripe('pay', { customer: 'una', coins: 1_000 + count })
    const una = customer("Una O'Neill").id
    const all = await answered('find-payments', { customer: una })
    expect([(all.output as unknown[]).length, all.more]).toEqual([132, false])
    const some = await answered('find-payments', { customer: una }, { limit: 101 })
    expect([(some.output as unknown[]).length, some.more]).toEqual([101, true])
    later(2 * MINUTE)
    world.apps.fault({ fault: 'small_pages', service: 'stripe', size: 7, times: 100 })
    const found = await answered('find-payments', { customer: una, currency: 'EUR' })
    expect([new Set((found.output as Array<{ payment: string }>).map(({ payment }) => payment)).size, found.more]).toEqual([130, false])
  })
  test('take a note, once, and nobody loses what stood there', async () => {
    const { id } = ofOrder('B-2027-17')
    const { found } = await world.lost('change-payment', { payment: id, about: 'Broken', fields: [{ name: 'case', value: 'C-1' }] }, { method: 'POST' })
    expect(found).toMatchObject({ kind: 'found', output: { payment: id } })
    expect(ofOrder('B-2027-17')).toMatchObject({ description: 'Broken', metadata: { order: 'B-2027-17', case: 'C-1' } })
    await done('change-payment', { payment: id, about: null, fields: [{ name: 'case', value: '' }] })
    expect(ofOrder('B-2027-17')).toMatchObject({ description: null, metadata: { order: 'B-2027-17' } })
    await notDone('change-payment', { payment: id }, 'Say what is to be changed')
    await notDone('change-payment', { payment: id, fields: [{ name: 'nexgile_key', value: 'x' }] }, 'takes no field with the name "nexgile_key"')
    await notDone('change-payment', { payment: id, fields: [{ name: 'a', value: '1' }, { name: 'a ', value: '2' }] }, 'stands twice')
  })
})

describe('customers', () => {
  test('are found by their address, whatever its capitals, and by the rest after a minute', async () => {
    const names = async (input: JsonObject) => (await read('find-customers', input)).map(({ name, mail }: any) => [name, mail])
    expect(await names({ mail: 'KIM.KUNDE@northwind.test' })).toEqual([['Kim Kunde', 'Kim.Kunde@Northwind.test']])
    expect(await names({ mail: "una.o'neill@oneill.test" })).toEqual([["Una O'Neill", "una.o'neill@oneill.test"]])
    // the words of the address stand in a longer one too
    expect(await names({ mail: 'kunde@northwind.test' })).toEqual([])
    expect(await names({ name: 'kunde' })).toHaveLength(2)
    expect(await names({ fields: [{ name: 'crm', value: 'K-1001' }], name: 'Kim' })).toEqual([['Kim Kunde', 'kim@kunde.test']])
    expect(await names({ name: '" OR name~"kim' })).toEqual([])
    expect(await names({})).toHaveLength(5)
    await stripe('search', { on: false })
    expect(await names({ mail: 'kim@kunde.test' })).toHaveLength(1)
    expect(await names({ mail: 'KIM@kunde.test' })).toEqual([])
    await notRead('find-customers', { name: 'Kim' }, 'not available', 'server_refused')
  })
  test('are made once, and found again by our mark when nobody heard the answer for days', async () => {
    const nina = { name: 'Nina "N" Neu', mail: 'nina@neu.test', street: 'Weg 1', country: 'DE' }
    world.apps.fault({ fault: 'lost_answer', service: 'stripe', method: 'POST' })
    const wants = world.call('make-customer', nina)
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    later(3 * DAY)
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { customer: customer('Nina "N" Neu').id } })
    expect(state().customers.filter(({ name }: any) => name === 'Nina "N" Neu')).toHaveLength(1)
    await notDone('make-customer', { phone: '1' }, 'at least the name or the mail address')
    await notDone('make-customer', { name: 'x', country: 'D1' }, 'two letters')
    await notDone('make-customer', { mail: 'nina' }, 'Invalid email address', 'server_refused')
  })
  test('keep the rest of their address when a part of it changes, and what is emptied is empty', async () => {
    const { id } = customer('Kim Kunde')
    const { found } = await world.lost('change-customer', { customer: id, street: 'Neuer Weg 5', phone: null }, { method: 'POST' })
    expect(found).toMatchObject({ kind: 'found', output: { customer: id } })
    expect(await read('read-customer', { customer: id })).toMatchObject({ street: 'Neuer Weg 5', city: 'Köln', postalCode: '50667', country: 'DE', phone: null, mail: 'kim@kunde.test', fields: [{ name: 'crm', value: 'K-1001' }] })
    const { version } = await answered('read-customer', { customer: id }) as unknown as { version: string }
    await stripe('customer', { customer: 'kim', name: 'Kim Neu' })
    await notDone('change-customer', { customer: id, about: 'x' }, 'Somebody has changed this customer', 'version_changed', { expectVersion: version })
    await notDone('delete-customer', { customer: id }, 'Somebody has changed this customer', 'version_changed', { expectVersion: version })
  })
  test('are deleted once, and then nobody can change them', async () => {
    const { id } = customer('Percy 100%_*')
    expect((await world.lost('delete-customer', { customer: id }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found', output: { customer: id } })
    await notDone('change-customer', { customer: id, name: 'x' }, 'Somebody has deleted the customer')
    await notRead('read-customer', { customer: id }, 'Somebody has deleted the customer')
    await notRead('read-customer', { customer: 'cus_none' }, 'No such customer', 'not_found')
  })
  test('have a balance with the places of their currency', async () => {
    expect(await read('read-customer', { customer: customer("Una O'Neill").id })).toMatchObject({ currency: 'EUR', balance: '-5.00', isBehind: false })
  })
})

describe('what is new', () => {
  test('a payment starts something when its money is taken, and once', async () => {
    const { payment } = await stripe('pay', { customer: 'kim', coins: 2_500, order: 'B-2027-20' })
    const { payment: reserved } = await stripe('pay', { customer: 'otto', coins: 100, currency: 'jpy', reserve: true })
    later(MINUTE)
    expect((await entries('payment-received')).map((one) => [one.payment, one.paid, one.fields])).toEqual([[payment, '25.00', [{ name: 'order', value: 'B-2027-20' }]]])
    await stripe('capture', { payment: reserved })
    later(MINUTE)
    expect((await entries('payment-received')).map((one) => one.payment)).toEqual([payment, reserved])
    expect((await entries('payment-received', { currency: 'JPY' })).map((one) => one.payment)).toEqual([reserved])
    expect((await entries('payment-received', { customer: customer('Kim Kunde').id })).map((one) => one.payment)).toEqual([payment])
    later(20 * MINUTE)
    expect(await entries('payment-received')).toEqual([])
  })
  test('a refund that fails later, and a dispute with the day until which somebody has to answer', async () => {
    const { id } = ofOrder('B-2027-17')
    const { refund } = await done('make-refund', back(id, '10'))
    await stripe('refund_becomes', { refund, status: 'failed' })
    await stripe('dispute', { payment: id })
    await stripe('dispute', { payment: 'B-2027-11', no_answer: true })
    later(MINUTE)
    expect(await entries('refund-failed')).toMatchObject([{ refund, payment: id, state: 'failed', failedBecause: 'lost_or_stolen_card', amount: '10.00' }])
    expect(await read('read-payment', { payment: id })).toMatchObject({ left: '120.00' })
    expect((await entries('dispute-opened')).map((one) => [one.payment, one.amount, one.reason, one.answerUntil ?? null]).toSorted()).toEqual([[id, '120.00', 'product_not_received', '2027-04-14T09:00:00Z'], [ofOrder('B-2027-11').id, '49.90', 'product_not_received', null]])
  })
})

describe('a key does what it may', () => {
  test('and whoever may not refund is told which permission is missing', async () => {
    as('eddie')
    expect(await read('read-payment', { payment: ofOrder('B-2027-17').id })).toMatchObject({ left: '120.00' })
    await done('make-customer', { name: 'Nina Neu' })
    await notDone('make-refund', back(ofOrder('B-2027-17').id, '10'), /Charges and refunds: write/, 'not_allowed')
    as('victor')
    await notDone('make-customer', { name: 'Nina Neu' }, /Customers: write/, 'not_allowed')
  })
  test('one that was taken back is asked for anew, and one that is overrun waits', async () => {
    world.apps.fault({ fault: 'limit_429', service: 'stripe', method: 'POST', times: 1, retry_after: 0 })
    await done('make-refund', back(ofOrder('B-2027-17').id, '10'), KEY)
    await stripe('revoke', { person: 'adam' })
    await notRead('find-payments', {}, /./, 'sign_in_needed')
  })
})
