/** Answers of Shopify that its made-up copy never gives: a call that it still works on, payments that failed, more of them than one answer holds, and changes that it does in part or not at all. */
import { describe, expect, test } from 'bun:test'
import { BadInput, ChangedThere, NotDone } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { FunctionParts } from '../index.ts'
import { RUN } from '../shopify.ts'
import { answering, type Answered, type Asked } from './answering.ts'

const AT = '2027-03-31T09:00:00Z'
const KEY = '3f2504e0-4f89-51d3-9a0c-0305e82c3301' // gitleaks:allow: a test value, not a secret (OPS-05)
const gid = (kind: string, number: number | string): string => `gid://shopify/${kind}/${number}`
const bag = (amount: string): JsonObject => ({ presentmentMoney: { amount }, shopMoney: { amount } })
const nodes = (...all: JsonObject[]): JsonObject => ({ nodes: all, pageInfo: { hasNextPage: false, endCursor: null } })
const paid = (id: number, kind: string, status: string, amount: string, more: JsonObject = {}): JsonObject => ({ id: gid('OrderTransaction', id), kind, status, gateway: 'card', formattedGateway: 'Card', manualPaymentGateway: false, amountSet: bag(amount), parentTransaction: null, ...more })
const ORDER: JsonObject = {
  id: gid('Order', 1), name: '#1', createdAt: '2027-03-30T10:00:00Z', cancelledAt: null, presentmentCurrencyCode: 'EUR', currencyCode: 'EUR', displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED', note: null, tags: ['vip'], test: false, poNumber: null,
  totalPriceSet: bag('100'), totalReceivedSet: bag('100'), totalRefundedSet: bag('0'), email: null, phone: null, customer: null, shippingAddress: null, transactions: [paid(1, 'SALE', 'SUCCESS', '100')], suggestedRefund: { maximumRefundableSet: bag('100') },
}
const ITEM: JsonObject = { id: gid('LineItem', 5), title: 'Lamp', variantTitle: null, sku: 'L', quantity: 2, refundableQuantity: 2, unfulfilledQuantity: 0, variant: null, discountedUnitPriceSet: bag('10'), discountedTotalSet: bag('20') }
const REFUND: JsonObject = { id: gid('Refund', 9), createdAt: AT, note: null, transactions: { nodes: [{ status: 'SUCCESS', amountSet: { presentmentMoney: { amount: '10', currencyCode: 'EUR' } }, manualPaymentGateway: false }] }, refundLineItems: { nodes: [] } }

/** What the shop says to each question, by a word that stands in it alone. */
interface Shop { order?: JsonObject; refunds?: JsonObject[]; suggested?: JsonObject; done?: JsonObject; cancelledAt?: Json; more?: Array<[string, Json | ((asked: Asked) => Json)]> }
function parts(input: JsonObject, { order = {}, refunds = [], suggested, done = {}, cancelledAt = null, more = [] }: Shop = {}, also: Partial<FunctionParts> = {}): Answered {
  const says: Array<[string, Json | ((asked: Asked) => Json)]> = [
    ...more, ['mutation', { done }], ['lineItems(', { order: { lineItems: nodes(ITEM) } }], ['suggestedRefund(', { order: { suggestedRefund: suggested ?? null } }], ['transactions(first: 100', { order: { ...ORDER, ...order } }], ['refunds(first: 250', { order: { refunds } }], ['{ cancelledAt }', { order: { cancelledAt } }],
  ]
  return answering(input, {
    '/graphql.json': (asked) => {
      const { query } = asked.body as { query: string }
      const [, data] = says.find(([word]) => query.includes(word)) ?? []
      if (data === undefined) throw new Error(`Nobody answers ${query}`)
      return { data: typeof data === 'function' ? data(asked) : data }
    },
  }, { at: AT, settings: { shop: 'acme' }, run: { uuid: KEY }, ...also })
}
const sent = ({ asked }: Answered): JsonObject[] => asked.map(({ body }) => body as JsonObject).filter(({ query }) => String(query).startsWith('mutation'))
async function refused(name: string, input: JsonObject, words: string, shop?: Shop): Promise<void> {
  const mine = parts(input, shop)
  await expect(RUN[name]!(mine)).rejects.toThrow(new BadInput(words))
  expect(sent(mine)).toEqual([])
}
const TEN = { order: '1', amount: '10', currency: 'EUR' }

describe('what is left of an order', () => {
  const left = async (order: JsonObject): Promise<unknown> => { const { paid, refunded, left } = (await RUN['read-order']!(parts({ order: '1' }, { order }))) as JsonObject; return [paid, refunded, left] }
  test('is what was taken: not what failed, and less what went back as change', async () => {
    const cash = [paid(1, 'SALE', 'SUCCESS', '100'), paid(2, 'SALE', 'FAILURE', '50'), paid(3, 'CAPTURE', 'ERROR', '50'), paid(4, 'AUTHORIZATION', 'SUCCESS', '50'), paid(5, 'CHANGE', 'SUCCESS', '7.5'), paid(6, 'CHANGE', 'FAILURE', '3')]
    expect(await left({ transactions: cash })).toEqual(['100.00', '7.50', '92.50'])
  })

  test('is never more than Shopify would give back, and never below nothing', async () => {
    expect(await left({ suggestedRefund: { maximumRefundableSet: bag('80') } })).toEqual(['100.00', '0.00', '80.00'])
    expect(await left({ suggestedRefund: { maximumRefundableSet: bag('-3') } })).toEqual(['100.00', '0.00', '0.00'])
    expect(await left({ suggestedRefund: null })).toEqual(['100.00', '0.00', '100.00'])
    await refused('make-refund', { ...TEN, amount: '80.01' }, 'Only 80.00 EUR can still be refunded of the order #1, and 80.01 EUR are asked for: 100.00 EUR were paid, and 0.00 EUR went back or are on their way. Nothing was refunded.', { order: { suggestedRefund: { maximumRefundableSet: bag('80') } } })
  })

  test('is known by nobody when there are more payments or refunds than one answer holds', async () => {
    const words = 'The order #1 has more payments than can be counted here. Refund it in Shopify.'
    await refused('make-refund', TEN, words, { order: { transactions: Array.from({ length: 100 }, (_, at) => paid(at + 1, 'SALE', 'SUCCESS', '1')) } })
    await refused('make-refund', TEN, words, { refunds: Array.from({ length: 250 }, (_, at) => ({ id: gid('Refund', at + 1), createdAt: AT, note: null })) })
  })
})

describe('a refund', () => {
  const made = (done: JsonObject) => RUN['make-refund']!(parts(TEN, { done }))
  test('that Shopify still works on, or of which it says nothing, is known by nobody', async () => {
    for (const code of ['IDEMPOTENCY_CONCURRENT_REQUEST', 'SERVICE_UNAVAILABLE', 'INTERNAL_ERROR']) await expect(made({ refund: null, userErrors: [{ code, message: 'Try again' }] })).rejects.toThrow(new TypeError('Shopify is still busy with the same call.'))
    await expect(made({ refund: null, userErrors: [{ field: null, message: 'A request with this idempotency key is already in progress.' }] })).rejects.toThrow(TypeError)
    await expect(made({ refund: null, userErrors: [] })).rejects.toThrow(new TypeError('Shopify did not say whether it made the refund.'))
    await expect(made({ refund: null, userErrors: [{ field: null, message: 'The idempotency key is too long.' }] })).rejects.toThrow(new NotDone('The idempotency key is too long.'))
    expect(await made({ refund: REFUND, userErrors: [] })).toMatchObject({ refund: '9', amount: '10.00', state: 'done', left: '90.00' })
  })

  test('gives nothing below zero for the shipping, and goods go nowhere when nobody knows where to', async () => {
    await refused('make-refund', { ...TEN, shipping: '-1' }, '"shipping" cannot be below zero.')
    const suggested = { refundLineItems: [{ quantity: 1, restockType: 'RETURN', location: null, lineItem: { id: gid('LineItem', 5), title: 'Lamp' } }] }
    const items = [{ item: '5', quantity: 1, stock: 'returned' }]
    await refused('make-refund', { ...TEN, items }, 'Shopify does not know where the item 5 goes back to. Say the "location".', { suggested })
    const mine = parts({ ...TEN, items, location: '3' }, { suggested, done: { refund: REFUND, userErrors: [] } })
    await RUN['make-refund']!(mine)
    expect(sent(mine)[0]!.variables).toMatchObject({ input: { refundLineItems: [{ lineItemId: gid('LineItem', 5), quantity: 1, restockType: 'RETURN', locationId: gid('Location', 3) }] } })
  })
})

describe('an order is cancelled once', () => {
  const [CANCEL, REFUSES] = [{ order: '1', reason: 'customer' }, { orderCancelUserErrors: [{ code: 'INVALID', message: 'It is on its way.' }] }]
  test('only as it was read, and that it was asked for is written down before', async () => {
    const changed = parts(CANCEL, {}, { run: { uuid: KEY, version: 'another' } })
    await expect(RUN['cancel-order']!(changed)).rejects.toThrow(ChangedThere)
    expect([sent(changed), changed.written]).toEqual([[], []])
    let known: JsonObject[] | null = null
    const mine: Answered = parts(CANCEL, { more: [['mutation', () => { known = [...mine.written]; return { done: { job: { id: 'j', done: false }, orderCancelUserErrors: [] } } }]] })
    expect(await RUN['cancel-order']!(mine)).toEqual({ order: '1', isDone: false })
    expect(known!).toEqual([{ asked: true }])
  })

  test('a no is a no, unless the first call has done it meanwhile', async () => {
    await expect(RUN['cancel-order']!(parts(CANCEL, { done: REFUSES }))).rejects.toThrow(new NotDone('It is on its way.'))
    // somebody else has cancelled it in the same moment: that was not us
    await expect(RUN['cancel-order']!(parts(CANCEL, { done: REFUSES, cancelledAt: AT }))).rejects.toThrow(NotDone)
    const again = { known: { asked: true } }
    expect(await RUN['cancel-order']!(parts(CANCEL, { done: REFUSES, cancelledAt: AT }, again))).toEqual({ order: '1', isDone: true })
    await expect(RUN['cancel-order']!(parts(CANCEL, { done: REFUSES }, again))).rejects.toThrow(NotDone)
    const done = parts(CANCEL, { order: { cancelledAt: AT } }, again)
    expect(await RUN['cancel-order']!(done)).toEqual({ order: '1', isDone: true })
    expect(sent(done)).toEqual([])
    await refused('cancel-order', CANCEL, 'The order #1 is cancelled already, since 2027-03-31T09:00:00Z.', { order: { cancelledAt: AT } })
  })
})

test('a change of which Shopify takes only a part is not done, with its reason', async () => {
  const answer = { noted: { userErrors: [] }, added: { userErrors: [{ field: ['tags'], message: 'Tag is too long' }] } }
  await expect(RUN['change-order']!(parts({ order: '1', note: 'Hello', addTags: ['x'] }, { more: [['mutation', answer]] }))).rejects.toThrow(new NotDone('Tag is too long'))
  expect(await RUN['change-order']!(parts({ order: '1', note: 'Hello', addTags: ['x'] }, { more: [['mutation', { noted: { userErrors: [] }, added: { userErrors: [] } }]] }))).toEqual({ order: '1' })
})

test('a stock that Shopify does not change is not changed, and it is not asked five times', async () => {
  const level = { productVariant: { displayName: 'Lamp', inventoryItem: { id: gid('InventoryItem', 4), tracked: true, inventoryLevel: { isActive: true, quantities: [{ name: 'available', quantity: 5 }] } } } }
  const mine = parts({ variant: '4', location: '3', by: -1, reason: 'correction' }, { more: [['productVariant(', level]], done: { inventoryAdjustmentGroup: null, userErrors: [{ code: 'INVALID_LOCATION', message: 'The location is closed.' }] } })
  await expect(RUN['change-stock']!(mine)).rejects.toThrow(new NotDone('The location is closed.'))
  expect(sent(mine)).toHaveLength(1)
})

test('the search of Shopify counts in other steps than we do, so what lies outside of the time starts nothing', async () => {
  const run = { uuid: KEY, since: '2027-03-31T08:00:00Z', until: AT }
  const at = (id: number, more: JsonObject): JsonObject => ({ ...ORDER, id: gid('Order', id), ...more })
  const TIMES = ['2027-03-31T07:59:59Z', '2027-03-31T08:00:00Z', '2027-03-31T08:59:59Z', AT]
  const started = async (start: string, all: JsonObject[]) => ((await RUN[start]!(parts({}, { more: [['orders(query', { orders: nodes(...all) }]] }, { run }))) as { entries: JsonObject[] }).entries.map(({ order }) => order)
  expect(await started('orders-made', TIMES.map((createdAt, index) => at(index + 1, { createdAt })))).toEqual(['2', '3'])
  expect(await started('orders-cancelled', TIMES.map((cancelledAt, index) => at(index + 1, { cancelledAt })))).toEqual(['2', '3'])
})
