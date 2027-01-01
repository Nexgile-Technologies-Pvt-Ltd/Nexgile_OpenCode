/** The made-up Shopify (CNX-9, #2017). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { DEV_SHOPIFY, type FakeApps, shopifySignature, shopifyToken, startFakeApps } from '../../fake-apps.ts'
import { ask, form, type Got, notRefused, startApp, type TestApp, until, type Wrong } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const HOUR = 3_600_000
let apps: FakeApps
let app: TestApp
let time = START
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }); app = startApp() })
afterAll(() => { apps.stop(); app.stop() })
beforeEach(() => {
  time = START
  apps.reset()
  apps.clearFaults()
  app.seen.length = 0
  app.answers = null
})
const HOST = 'acme-outdoor.myshopify.com'
const withToken = (token: string, query: string, variables: Record<string, unknown> = {}, version = '2026-10') => ask(`${apps.at(HOST)}/admin/api/${version}/graphql.json`, 'POST', { query, variables }, { 'x-shopify-access-token': token })
const graph = (query: string, variables: Record<string, unknown> = {}, person = 'adam') => withToken(shopifyToken(person), query, variables)
const token = (fields: Record<string, string> = {}) => ask(`${apps.at(HOST)}/admin/oauth/access_token`, 'POST', form({ grant_type: 'client_credentials', client_id: DEV_SHOPIFY.clientId, client_secret: DEV_SHOPIFY.clientSecret, ...fields }))
const order = (name: string): any => apps.state('shopify').orders.find((one: any) => one.name === name)
const goods = (sku: string): any => apps.state('shopify').goods.find((one: any) => one.sku === sku)
const idOf = (name: string) => `gid://shopify/Order/${order(name).id}`
const MONEY = '{ presentmentMoney { amount currencyCode } }'
const REFUND = `mutation ($input: RefundInput!, $key: String!) { done: refundCreate(input: $input) @idempotent(key: $key) { refund { id totalRefundedSet ${MONEY} transactions(first: 5) { nodes { status } } } userErrors { field message } } }`
let count = 0
/** Money back without goods, through the payment of the order. */
const refund = (name: string, amount: string, more: Record<string, unknown> = {}, key = `key-${++count}`): Promise<Got> => {
  const { payments } = order(name)
  return graph(REFUND, { key, input: { orderId: idOf(name), transactions: [{ orderId: idOf(name), parentId: `gid://shopify/OrderTransaction/${payments[0].id}`, gateway: payments[0].gateway, kind: 'REFUND', amount }], ...more } })
}
const ADJUST = 'mutation ($input: InventoryAdjustQuantitiesInput!, $key: String!) { done: inventoryAdjustQuantities(input: $input) @idempotent(key: $key) { inventoryAdjustmentGroup { id reason } userErrors { code field message } } }'
const adjust = (delta: number, from: number | null, key = `key-${++count}`, more: Record<string, unknown> = {}) =>
  graph(ADJUST, { key, input: { name: 'available', reason: 'correction', changes: [{ inventoryItemId: `gid://shopify/InventoryItem/${goods('LAMP-1').item}`, locationId: 'gid://shopify/Location/7001', delta, changeFromQuantity: from }], ...more } })
const names = async (query: string, person = 'adam'): Promise<string[]> => (await graph('query ($query: String) { orders(first: 50, query: $query) { nodes { name } } }', { query }, person)).body.data.orders.nodes.map(({ name }: any) => name)
/** A refusal in an answer that is good, as the table of the wrong ones wants it. */
const said = async (call: Promise<Got>): Promise<Got> => { const got = await call; return { ...got, status: got.body.errors || Object.values(got.body.data ?? {}).some((one: any) => one === null || one?.userErrors?.length > 0 || one?.orderCancelUserErrors?.length > 0) ? got.status : -1 } }

it('searches as the documents say: a wrong name of a field is no filter at all', async () => {
  expect(await names('name:"#1001"')).toEqual(['#1001'])
  expect(await names('tag:vip -name:1002')).toEqual(['#1001'])
  expect(await names("created_at:>='2027-03-29T00:00:00Z' created_at:<'2027-03-30T00:00:00Z'")).toEqual(['#1005'])
  expect(await names('financial_status:partially_refunded')).toEqual(['#1002'])
  expect(await names('NOT status:cancelled "headlamp" sku:LAMP-1')).toEqual(['#1001', '#1002', '#1003', '#1007'])
  expect(await names('nmae:1001')).toHaveLength(8)
  await apps.do('shopify', 'search', { behind: 60 })
  const { name } = await apps.do('shopify', 'order', {}) as { name: string }
  expect(await names(`name:"${name}"`)).toEqual([])
  time = new Date(START.getTime() + 61_000)
  expect(await names(`name:"${name}"`)).toEqual([name])
})

it('has a new product whose stock is counted, when a colleague makes one', async () => {
  await apps.do('shopify', 'product', { title: 'Nexgile check 4711', quantity: 3 })
  const { body } = await graph(`query { productVariants(first: 5, query: "Nexgile") { nodes { inventoryQuantity inventoryItem { tracked } product { title } } } }`)
  expect(body.data.productVariants.nodes).toEqual([{ inventoryQuantity: 3, inventoryItem: { tracked: true }, product: { title: 'Nexgile check 4711' } }])
})

it('gives lists page by page, and counts what a question costs', async () => {
  const LIST = 'query ($after: String) { orders(first: 3, after: $after) { nodes { name lineItems(first: 10) { nodes { sku } } } pageInfo { hasNextPage endCursor } } }'
  const first = (await graph(LIST)).body
  expect(first.data.orders.nodes).toHaveLength(3)
  // three orders with ten lines each were asked for, and only a few lines came
  expect(first.extensions.cost).toMatchObject({ requestedQueryCost: 33, actualQueryCost: 7, throttleStatus: { maximumAvailable: 2_000, restoreRate: 100 } })
  const next = (await graph(LIST, { after: first.data.orders.pageInfo.endCursor })).body
  expect(next.data.orders.nodes[0].name).toBe('#1003')
})

it('refunds as often as it is asked, and with the same key once for a day', async () => {
  const once = () => refund('#1001', '10', {}, 'the-key')
  const [first, second] = [await once(), await once()]
  expect([first.body.data.done.userErrors, second.body.data.done.refund.id]).toEqual([[], first.body.data.done.refund.id])
  expect(order('#1001').refunds).toHaveLength(1)
  await refund('#1001', '10')
  expect(order('#1001').refunds).toHaveLength(2)
  expect((await refund('#1001', '11', {}, 'the-key')).body.data.done.userErrors[0].message).toContain('different operation parameters')
  time = new Date(START.getTime() + 25 * HOUR)
  await once()
  expect(order('#1001').refunds).toHaveLength(3)
})

it('does not count a refund for which the bank has not answered', async () => {
  await apps.do('shopify', 'bank', { does: 'is_slow' })
  const { refund: made } = (await refund('#1001', '200')).body.data.done
  expect([made.totalRefundedSet.presentmentMoney.amount, made.transactions.nodes]).toEqual(['0.0', [{ status: 'PENDING' }]])
  const sum = async () => (await graph(`query ($id: ID!) { order(id: $id) { displayFinancialStatus totalRefundedSet ${MONEY} suggestedRefund { maximumRefundableSet ${MONEY} } } }`, { id: idOf('#1001') })).body.data.order
  expect(await sum()).toMatchObject({ displayFinancialStatus: 'PAID', totalRefundedSet: { presentmentMoney: { amount: '0.0' } }, suggestedRefund: { maximumRefundableSet: { presentmentMoney: { amount: '214.8' } } } })
  await apps.do('shopify', 'bank', { does: 'answers' })
  expect(await sum()).toMatchObject({ displayFinancialStatus: 'PARTIALLY_REFUNDED', suggestedRefund: { maximumRefundableSet: { presentmentMoney: { amount: '14.8' } } } })
})

it('changes the stock only from the number that is named, and once for a key', async () => {
  const from = goods('LAMP-1').stock[7001].available
  expect((await adjust(2, from, 'stock-1')).body.data.done).toMatchObject({ inventoryAdjustmentGroup: { reason: 'correction' }, userErrors: [] })
  expect((await adjust(2, from, 'stock-1')).body.data.done.userErrors).toEqual([])
  expect(goods('LAMP-1').stock[7001].available).toBe(from + 2)
  expect((await adjust(2, from)).body.data.done.userErrors).toMatchObject([{ code: 'CHANGE_FROM_QUANTITY_STALE' }])
  await adjust(-2, null)
  expect(goods('LAMP-1').stock[7001].available).toBe(from)
})

it('cancels an order after a while, and nobody is refunded', async () => {
  await apps.do('shopify', 'jobs', { seconds: 20 })
  const CANCEL = 'mutation ($id: ID!) { done: orderCancel(orderId: $id, reason: CUSTOMER, restock: true, refundMethod: { originalPaymentMethodsRefund: false }) { job { done } orderCancelUserErrors { code message } } }'
  const at = async () => (await graph('query ($id: ID!) { order(id: $id) { cancelledAt cancelReason } }', { id: idOf('#1003') })).body.data.order
  expect((await graph(CANCEL, { id: idOf('#1003') })).body.data.done).toEqual({ job: { done: false }, orderCancelUserErrors: [] })
  expect(await at()).toEqual({ cancelledAt: null, cancelReason: null })
  time = new Date(START.getTime() + 21_000)
  expect(await at()).toEqual({ cancelledAt: '2027-03-31T09:00:20Z', cancelReason: 'CUSTOMER' })
  expect(order('#1003').refunds).toEqual([])
})

it('refuses what the documents refuse', async () => {
  const { id, lines } = order('#1001')
  const [lamp] = lines
  const old = `gid://shopify/Order/${order('#0950').id}`
  const line = (quantity: number, restockType: string, more = {}) => ({ transactions: [], refundLineItems: [{ lineItemId: `gid://shopify/LineItem/${lamp.id}`, quantity, restockType, ...more }] })
  await apps.do('shopify', 'change', { order: '#1007', cancelled: true })
  await refund('#1001', '1', {}, 'used')
  const rows: Wrong[] = [
    ['more than what is left', () => said(refund('#1001', '213.81')), 200, 'cannot exceed the amount that is available for refund'],
    ['more goods than were bought', () => said(refund('#1001', '1', line(3, 'NO_RESTOCK'))), 200, 'cannot refund more items than were purchased'],
    ['a return of goods that were never sent', () => said(refund('#1003', '1', { currency: 'JPY', transactions: [], refundLineItems: [{ lineItemId: `gid://shopify/LineItem/${order('#1003').lines[0].id}`, quantity: 1, restockType: 'RETURN', locationId: 'gid://shopify/Location/7001' }] })), 200, 'cannot return more items than were fulfilled'],
    ['goods that go back to nowhere', () => said(refund('#1001', '1', line(1, 'RETURN'))), 200, 'Location must be provided'],
    ['another currency', () => said(refund('#1003', '1', { currency: 'EUR' })), 200, 'presentment currency'],
    ['no currency', () => said(refund('#1003', '1')), 200, 'Currency must be provided'],
    ['a payment that was only reserved', () => said(refund('#1005', '1')), 200, 'successful payment'],
    ['nothing at all', () => said(refund('#1001', '1', { transactions: [] })), 200, 'at least one'],
    ['a refund without a key', () => said(graph('mutation ($input: RefundInput!) { refundCreate(input: $input) { refund { id } } }', { input: { orderId: idOf('#1001') } })), 200, '@idempotent directive is required'],
    ['the stock without a key', () => said(graph(ADJUST, { key: '', input: { name: 'available', reason: 'other', changes: [] } })), 200, '@idempotent directive is required'],
    ['the same key with something else', () => said(refund('#1001', '2', {}, 'used')), 200, 'different operation parameters'],
    ['another number than the one that is there', () => said(adjust(1, 9_999)), 200, 'CHANGE_FROM_QUANTITY_STALE'],
    ['an odd reason', () => said(adjust(1, null, undefined, { reason: 'because' })), 200, 'INVALID_REASON'],
    ['an order that is cancelled already', () => said(graph('mutation ($id: ID!) { done: orderCancel(orderId: $id, reason: STAFF, restock: false) { orderCancelUserErrors { code message } } }', { id: idOf('#1007') })), 200, 'already been cancelled'],
    ['no scope', () => said(graph('{ orders(first: 1) { nodes { id } } }', {}, 'eddie')), 200, 'Required access: `read_orders` access scope'],
    ['who has ordered', () => said(graph('{ orders(first: 1) { nodes { email } } }', {}, 'victor')), 200, 'ACCESS_DENIED'],
    ['a change without its scope', () => said(graph(REFUND, { key: 'k', input: { orderId: `gid://shopify/Order/${id}` } }, 'victor')), 200, '`write_orders`'],
    ['an old order', () => said(graph('query ($id: ID!) { order(id: $id) { id } }', { id: old }, 'mia')), 200, '"order":null'],
    ['a field that is not there', () => said(graph('{ orders(first: 1) { nodes { price } } }')), 200, 'undefinedField'],
    ['what is no question', () => said(graph('{ orders(')), 200, 'GRAPHQL_PARSE_FAILED'],
    ['a list without a size', () => said(graph('{ orders { nodes { id } } }')), 200, 'you must provide one of first or last'],
    ['a list that is too long', () => said(graph('{ locations(first: 251) { nodes { id } } }')), 200, 'cannot exceed 250'],
    ['a question that costs too much', () => said(graph('{ orders(first: 100) { nodes { lineItems(first: 20) { nodes { id } } } } }')), 200, 'MAX_COST_EXCEEDED'],
    ['a search with an open quote', () => said(graph('{ orders(first: 1, query: "name:\\"x") { nodes { id } } }')), 200, 'INVALID_QUERY'],
    ['no token', () => withToken('', '{ shop { name } }'), 401, 'Invalid API key or access token'],
    ['another token', () => withToken('shpat_none', '{ shop { name } }'), 401, 'Invalid API key or access token'],
    ['the token in another header', () => ask(`${apps.at(HOST)}/admin/api/2026-10/graphql.json`, 'POST', { query: '{ shop { name } }' }, { authorization: `Bearer ${shopifyToken('adam')}` }), 401, 'Invalid API key'],
    ['no question', () => ask(`${apps.at(HOST)}/admin/api/2026-10/graphql.json`, 'POST', {}, { 'x-shopify-access-token': shopifyToken('adam') }), 400, 'Required parameter missing'],
    ['an address that is not there', () => withToken(shopifyToken('adam'), '{ shop { name } }', {}, '2020-01'), 404, 'Not Found'],
    ['an unknown app', () => token({ client_id: 'another' }), 400, 'application_cannot_be_found'],
    ['a wrong secret', () => token({ client_secret: 'another' }), 400, 'invalid_client'],
    ['another way to sign in', () => token({ grant_type: 'password' }), 400, 'unsupported_grant_type'],
  ]
  expect(await notRefused(rows)).toEqual([])
  await apps.do('shopify', 'app', { installed: false })
  expect(await notRefused([['an app that is not installed', () => token(), 400, 'app_not_installed']])).toEqual([])
})

it('takes no more than 2,000 points at once, and gives 100 back in a second', async () => {
  // it costs 1,000 and finds eight orders with a few lines, of which the rest comes back
  const DEAR = '{ orders(first: 50) { nodes { lineItems(first: 19) { nodes { id } } } } }'
  const { requestedQueryCost, actualQueryCost } = (await graph(DEAR)).body.extensions.cost
  expect([requestedQueryCost, actualQueryCost]).toEqual([1_000, 17])
  let answers = 0
  let last: Got
  do last = await graph(DEAR)
  while (!last.body.errors && ++answers < 200)
  expect([last.status, last.body.errors[0].extensions.code, last.headers.get('retry-after')]).toEqual([200, 'THROTTLED', null])
  expect(answers).toBeGreaterThan(50)
  time = new Date(START.getTime() + 10_000)
  expect((await graph(DEAR)).body.errors).toBeUndefined()
})

it('gives an app a token for a day', async () => {
  const { status, body } = await token()
  expect([status, body.expires_in, body.access_token.startsWith('shpat_')]).toEqual([200, 86_399, true])
  expect(body.scope.split(',')).toContain('write_orders')
  expect(body.scope.split(',')).not.toContain('read_orders')
  expect((await withToken(body.access_token, '{ shop { name } }')).body.data.shop.name).toBe('Acme Outdoor')
  await apps.do('shopify', 'app', { scopes: ['read_orders'], sees_people: false })
  const other = (await token()).body.access_token
  expect((await withToken(other, '{ orders(first: 1) { nodes { customer { id } } } }')).body.errors[0].message).toContain('protected-customer-data')
  time = new Date(START.getTime() + 24 * HOUR)
  expect((await withToken(body.access_token, '{ shop { name } }')).status).toBe(401)
})

it('tells what happened, signed over the body', async () => {
  await apps.do('shopify', 'app', { request_url: app.url, secret: 'own-secret' })
  const { order: made } = await apps.do('shopify', 'order', { customer: 'una', tags: ['vip'] }) as { order: string }
  await apps.do('shopify', 'refund', { order: '#1001', cents: 500 })
  await apps.do('shopify', 'change', { order: '#1002', cancelled: true })
  await until(() => app.seen.length === 3, 'the three events')
  const of = (topic: string) => app.seen.find(({ headers }) => headers.get('x-shopify-topic') === topic)!
  expect(of('orders/create').body).toMatchObject({ id: Number(made), admin_graphql_api_id: `gid://shopify/Order/${made}`, tags: 'vip' })
  expect(of('refunds/create').body).toMatchObject({ admin_graphql_api_id: expect.stringMatching(/^gid:\/\/shopify\/Refund\/\d+$/), order_id: order('#1001').id })
  expect(of('orders/cancelled').body.cancelled_at).toBe('2027-03-31T09:00:00Z')
  for (const { headers, text } of app.seen) {
    expect(headers.get('x-shopify-hmac-sha256')).toBe(shopifySignature('own-secret', text))
    expect(headers.get('x-shopify-shop-domain')).toBe(HOST)
  }
})

it('begins with the orders that a test wants', async () => {
  const world = apps.openWorld({ shopify: { orders: [{ customer: 'kim', items: { 'LAMP-1': 2 }, tags: ['vip'] }, { customer: 'otto', items: { TENT: 1 }, reserve: true }] } })
  const { orders } = world.state('shopify')
  expect(orders.map(({ name, customer, total, financial }: any) => [name, customer, total, financial])).toEqual([['#1001', 'kim', 8_490, 'PAID'], ['#1002', 'otto', 40_390, 'AUTHORIZED']])
  expect(() => apps.openWorld({ shopify: { refunds: [] } })).toThrow('shopify begins with')
  const wrong = [['order', { customer: 'nobody' }], ['order', { items: { NOTHING: 1 } }], ['order', { by: ['shells'] }], ['refund', { order: '#1005' }], ['refund', { order: '#1001', cents: 99_999 }], ['sell', { sku: 'LAMP-1', location: '9' }], ['bank', { does: 'sleep' }], ['may', { person: 'mia', scopes: ['all'] }], ['location', { location: '9' }]] as const
  for (const [name, input] of wrong) await expect(apps.do('shopify', name, input)).rejects.toThrow()
})
