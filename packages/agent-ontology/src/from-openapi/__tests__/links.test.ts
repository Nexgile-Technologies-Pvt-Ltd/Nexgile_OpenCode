/** Links between the things of a service, read from the names of their fields. The companies in these files are made up. */
import { describe, expect, test } from 'bun:test'
import { EMPTY_MAP, mergeDrafts } from '../../entry/index.ts'
import type { OpenApiDrafts } from '../index.ts'
import { linksBetween } from '../links.ts'
import type { ApiRecord } from '../records.ts'
import { answers, BY, draftsOf, fileOf, group, object, pointsOf, problemsOf, READ_AT, ref, type Part } from './api.ts'

const text = { type: 'string' }
const whole = { type: 'integer' }
const said = (type: object, description: string): Part => ({ ...type, description })

/** A file with one read for each path. `One` is the answer, `[One]` a list of it. */
const service = (paths: Record<string, string>, schemas: Record<string, Part>): string =>
  fileOf(
    Object.fromEntries(Object.entries(paths).map(([path, gives]) => [path, { get: { operationId: `get ${path}`, ...answers(gives.startsWith('[') ? { type: 'array', items: ref(gives.slice(1, -1)) } : ref(gives)) } }])),
    { components: { schemas: Object.fromEntries(Object.entries(schemas).map(([name, fields]) => [name, group(fields)])) } },
  )
const CUSTOMER = { id: text, name: text }

interface Link { id: string; title: string; from: { object: string; fields: string[] }; to: { object: string; fields: string[] }; many: string }
const linksIn = (drafts: OpenApiDrafts) => drafts.finds.filter(({ kind }) => kind === 'link').map(({ content }) => content as unknown as Link)
const saidIn = (drafts: OpenApiDrafts) => linksIn(drafts).map(({ from, to }) => `${from.object}.${from.fields.join()} = ${to.object}.${to.fields.join()}`)
/** The links of an order with this one field beside its number, in a service that has customers. */
const ofOrder = async (field: string, schema: object = text, customers: { path?: string; fields?: Part; name?: string } = {}) => {
  const { path = '/customers/{id}', fields = CUSTOMER, name = 'Customer' } = customers
  return saidIn(await draftsOf(service({ '/orders/{id}': 'Order', [path]: name }, { Order: { id: text, [field]: schema }, [name]: fields })))
}

describe('a field that names a thing of the service', () => {
  const file = service({ '/invoices/{invoiceId}': 'Invoice', '/customers/{customerId}': 'Customer' }, { Invoice: { number: text, customerId: text, total: whole }, Customer: CUSTOMER })

  test('is a link, as a guess that says what it rests on', async () => {
    const drafts = await draftsOf(file)
    expect(drafts.finds.filter(({ kind }) => kind === 'link')).toEqual([{
      kind: 'link',
      content: {
        id: 'invoice-customer', title: 'Invoice → Customer', many: 'from', from: { object: 'invoice', fields: ['customerId'] }, to: { object: 'customer', fields: ['id'] },
        source: { kind: 'service', ref: 'made-up', place: 'GET /invoices/{invoiceId} customerId', digest: expect.any(String), read_at: READ_AT, found_by: { method: 'description' } },
      },
      open: [{ kind: 'guess', code: 'guessed_link', risk: 'middle', text: 'The file does not say how these two belong together. Is `customerId` of "Invoice" the `id` of "Customer"? No value was compared.', reason: '`GET /customers/{customerId}` finds one by a parameter of this name.' }],
    }])
    expect(drafts.counts).toMatchObject({ objects: 2, links: 1, reads: 2 })
    expect(pointsOf(drafts, 'invoice-customer').map(({ entry }) => entry)).toEqual([{ kind: 'link', id: 'invoice-customer', title: 'Invoice → Customer' }])
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test.each([
    ['customer_id', 'Customer', '/customers/{id}', CUSTOMER, 'id'],
    ['CustomerID', 'CustomerResponse', '/customers/{id}', CUSTOMER, 'id'],
    ['customerIdentifier', 'Customer', '/customers/{id}', CUSTOMER, 'id'],
    ['customer_ref', 'Customer', '/customers/{id}', CUSTOMER, 'id'],
    ['customers_id', 'Customer', '/customers/{id}', CUSTOMER, 'id'],
    ['customerNo', 'Customer', '/customers/{number}', { number: text, name: text }, 'number'],
    ['customerNumber', 'Customer', '/customers/{customerNumber}', { customerNumber: text, name: text }, 'customerNumber'],
    // the read says what a `customerId` is, although the thing has another name
    ['customerId', 'Client', '/clients/{customerId}', CUSTOMER, 'id'],
    ['billingCustomerId', 'Client', '/clients/{customerId}', CUSTOMER, 'id'],
    ['customerLogin', 'Customer', '/customers/{login}', { login: text, name: text }, 'login'],
  ])('%s, for %s at %s', async (field, name, path, fields, key) => {
    expect(await ofOrder(field, text, { name, path, fields })).toEqual([`order.${field} = ${name === 'Client' ? 'client' : 'customer'}.${key}`])
  })

  test('with whole numbers as with texts', async () => {
    expect(await ofOrder('customerId', whole, { fields: { id: whole, name: text } })).toEqual(['order.customerId = customer.id'])
  })

  test('without a word for a number only when its description says that the key stands there', async () => {
    expect(await ofOrder('customer', said(text, 'The ID of the customer who ordered.'))).toEqual(['order.customer = customer.id'])
    for (const other of ['Who ordered.', 'The number of customers.', 'Use `customerId` instead.', 'The no. of the customer.']) expect([other, await ofOrder('customer', said(text, other))]).toEqual([other, []])
    const byNumber = { path: '/customers/{number}', fields: { number: text, name: text } }
    expect(await ofOrder('customer', said(text, 'The number of the customer who ordered.'), byNumber)).toEqual(['order.customer = customer.number'])
    expect(await ofOrder('customer', said(text, 'The number of customers who ordered.'), byNumber)).toEqual([])
    // a parameter without such a word does not say it either: `customer` can be a name
    expect(await ofOrder('customer', text, { path: '/customers/{customer}' })).toEqual([])
    // and the code of a voucher is not the code of a "Code"
    expect(await ofOrder('code', said(text, 'The code of the voucher.'), { name: 'Code', path: '/codes/{code}', fields: { code: text } })).toEqual([])
    expect(await ofOrder('customers', said(text, 'The IDs of all customers, and the id of the first.'))).toEqual([])
  })

  test.each([['billingCustomerId', 'billing'], ['invited_customer_id', 'invited'], ['fromCustomerId', 'from'], ['primaryCustomerId', 'primary']])('%s has the role in its title', async (field, role) => {
    const drafts = await draftsOf(service({ '/orders/{id}': 'Order', '/customers/{customerId}': 'Customer' }, { Order: { id: text, customerId: text, [field]: text }, Customer: CUSTOMER }))
    expect(linksIn(drafts).map(({ id, title }) => [id, title])).toEqual([['order-customer', 'Order → Customer'], [`order-${role}-customer`, `Order → Customer (${role})`]])
  })

  test('names the id of a thing that a read finds by something else', async () => {
    expect(await ofOrder('customerId', text, { path: '/customers/{slug}', fields: { slug: text, id: text } })).toEqual(['order.customerId = customer.id'])
    expect(await ofOrder('customerSlug', text, { path: '/customers/{slug}', fields: { slug: text, id: text } })).toEqual(['order.customerSlug = customer.slug'])
  })

  test('links two things one to one when it is the key of its own thing too', async () => {
    const drafts = await draftsOf(service({ '/balances/{customerId}': 'Balance', '/customers/{customerId}': 'Customer' }, { Balance: { customerId: text, amount: whole }, Customer: CUSTOMER }))
    expect(linksIn(drafts).map(({ from, to, many }) => [from.object, to.object, many])).toEqual([['balance', 'customer', 'none']])
  })

  test('is only looked for among the things that somebody chose', async () => {
    const drafts = await draftsOf(file, { choose: ['GET /invoices/{invoiceId}'] })
    expect([linksIn(drafts), drafts.counts.links]).toEqual([[], 0])
  })
})

describe('a field that only looks like it gives no link', () => {
  test.each([
    'externalId', 'externalCustomerId', 'client_customer_id', 'partnerCustomerId', // the number that somebody else gave
    'id', 'reference', 'number', 'ownerId', 'accountId',
    'customerName', 'customerCode', 'customerIds', 'customers',
    'prepaidcustomerid', 'feedCustomerId',
  ])('%s', async (field) => {
    expect(await ofOrder(field)).toEqual([])
  })

  test('customerIdentifier, when there is no customer', async () => {
    expect(await ofOrder('customerIdentifier', text, { name: 'Supplier', path: '/suppliers/{id}' })).toEqual([])
  })

  test('the name of another thing: a gift card is no card, and a purchase order no order', async () => {
    const drafts = await draftsOf(service({ '/cards/{id}': 'Card', '/payments/{id}': 'Payment' }, { Card: { id: text }, Payment: { id: text, giftCardId: text, credit_card_id: text } }))
    expect(saidIn(drafts)).toEqual([])
  })

  test.each<[string, object, object]>([
    ['another type', whole, text],
    ['a list of choices', { ...text, enum: ['a', 'b'] }, text],
    ['a day', { ...text, format: 'date' }, text],
    ['an amount', { ...text, format: 'decimal' }, text],
    ['an address', { ...text, format: 'uri' }, text],
    ['a list', { type: 'array', items: text }, text],
    ['a group', group({ id: text }), text],
  ])('%s', async (_, field, id) => {
    expect(await ofOrder('customerId', field, { fields: { id, name: text } })).toEqual([])
    // and the same field with the type of the key is one
    expect(await ofOrder('customerId', id, { fields: { id, name: text } })).toEqual(['order.customerId = customer.id'])
  })

  test('a field with less said about it than about the key is one', async () => {
    expect(await ofOrder('customerId', { ...text, format: 'uuid' })).toEqual(['order.customerId = customer.id'])
    expect(await ofOrder('customerId', text, { fields: { id: { ...text, format: 'email' }, name: text } })).toEqual(['order.customerId = customer.id'])
  })

  test('a parameter that names another thing: the stock of a product is no product', async () => {
    const paths = { '/orders/{id}': 'Order', '/stock/{productId}': 'Stock' }
    const schemas = { Order: { id: text, productId: text }, Stock: { productId: text, count: whole } }
    expect(saidIn(await draftsOf(service(paths, schemas)))).toEqual([])
    // with products beside it, both name the product
    expect(saidIn(await draftsOf(service({ ...paths, '/products/{id}': 'Product' }, { ...schemas, Product: { id: text } })))).toEqual(['order.productId = product.id', 'stock.productId = product.id'])
  })

  test('a number of the thing itself, and the kind of thing that its own name says', async () => {
    const drafts = await draftsOf(service({ '/keys/{id}': 'Key', '/gpg-keys/{id}': 'GpgKey' }, { Key: { id: text, keyId: text }, GpgKey: { id: text, keyId: text, primaryKeyId: text } }))
    expect(saidIn(drafts)).toEqual([])
  })
})

describe('another one of the same things', () => {
  const categories = (field: string, more: Part = {}) => draftsOf(service({ '/categories/{id}': 'Category' }, { Category: { id: text, [field]: text, ...more } }))

  test.each([['parentId', 'parent'], ['parent_category_id', 'parent'], ['replacedCategoryId', 'replaced']])('%s', async (field, role) => {
    const drafts = await categories(field)
    expect(linksIn(drafts)).toMatchObject([{ id: `category-${role}-category`, title: `Category → Category (${role})`, from: { object: 'category', fields: [field] }, to: { object: 'category', fields: ['id'] }, many: 'from' }])
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test.each(['parent', 'parentName', 'previousStateId', 'brandCategoryId', 'mainCategoryId', 'categoryId', 'rootNumber'])('%s is none', async (field) => {
    expect(linksIn(await categories(field))).toEqual([])
  })

  test('by the key that these things have', async () => {
    const products = (fields: Part) => draftsOf(service({ '/products/{sku}': 'Product' }, { Product: { sku: text, ...fields } }))
    expect(saidIn(await products({ parentSku: text }))).toEqual(['product.parentSku = product.sku'])
    expect(saidIn(await products({ parentName: text, parentId: text }))).toEqual([])
    // a text is no whole number
    expect(saidIn(await draftsOf(service({ '/products/{id}': 'Product' }, { Product: { id: whole, parentId: text } })))).toEqual([])
    // the key of a tree is called after its root
    expect(saidIn(await draftsOf(service({ '/trees/{rootId}': 'Tree' }, { Tree: { rootId: text, height: whole } })))).toEqual([])
  })

  test('and `parentId` means a parent when the service has parents', async () => {
    const drafts = await draftsOf(service({ '/pupils/{id}': 'Pupil', '/parents/{id}': 'Parent' }, { Pupil: { id: text, parentId: text }, Parent: { id: text } }))
    expect(saidIn(drafts)).toEqual(['pupil.parentId = parent.id'])
  })
})

describe('several things that a field can name', () => {
  test('are a question at the thing that has the field, and no link', async () => {
    const drafts = await draftsOf(service({ '/orders/{id}': 'Order', '/shops/customers': '[ShopCustomer]', '/web/{customerId}': 'WebAccount', '/fairs/{customerId}': 'FairGuest' }, { Order: { id: text, customerId: text }, ShopCustomer: { id: text }, WebAccount: { id: text }, FairGuest: { id: text } }))
    expect(saidIn(drafts)).toEqual([])
    expect(pointsOf(drafts, 'order', 'two_targets')).toMatchObject([{ kind: 'question', field: 'fields', risk: 'middle', text: 'Which of these does `customerId` name: "Web account" of `GET /web/{customerId}`, "Fair guest" of `GET /fairs/{customerId}`? The draft has no link for it.' }])
    expect(drafts.open.filter(({ code }) => code === 'two_targets')).toHaveLength(1)
  })

  test('are two when one is called like the field, and a read finds the other one by it', async () => {
    const both = { '/refunds/{refundId}': 'PaymentRefund', '/shops/refunds': '[Refund]', '/claims/{id}': 'Claim' }
    const drafts = await draftsOf(service(both, { PaymentRefund: { id: text }, Refund: { id: text }, Claim: { id: text, refundId: text } }))
    expect([saidIn(drafts), pointsOf(drafts, 'claim', 'two_targets').length]).toEqual([[], 1])
  })

  test('are none when one of them says it with more words: an order line is a line, and not the other way round', async () => {
    const drafts = await draftsOf(service({ '/lines/{id}': 'Line', '/order-lines/{id}': 'OrderLine', '/claims/{id}': 'Claim' }, { Line: { id: text }, OrderLine: { id: text }, Claim: { id: text, orderLineId: text, lineId: text } }))
    expect(saidIn(drafts)).toEqual(['claim.orderLineId = order-line.id', 'claim.lineId = line.id'])
  })

  test('are none when one has the whole name', async () => {
    const drafts = await draftsOf(service({ '/customers/{id}': 'Customer', '/billing-customers/{id}': 'BillingCustomer', '/orders/{id}': 'Order' }, { Customer: CUSTOMER, BillingCustomer: { id: text }, Order: { id: text, billingCustomerId: text } }))
    expect(saidIn(drafts)).toEqual(['order.billingCustomerId = billing-customer.id'])
  })

  test('are none when one has the version of the thing with the field', async () => {
    const both = { '/v1/orders/{orderId}': 'V1Order', '/v2/orders/{orderId}': 'Order', '/v1/refunds/{id}': 'V1Refund', '/v2/refunds/{id}': 'Refund', '/v3/claims/{id}': 'Claim' }
    const drafts = await draftsOf(service(both, { V1Order: { id: text }, Order: { id: text }, V1Refund: { id: text, orderId: text }, Refund: { id: text, orderId: text }, Claim: { id: text, orderId: text } }))
    expect(saidIn(drafts)).toEqual(['v1-refund.orderId = v1-order.id', 'refund.orderId = order.id', 'claim.orderId = order.id'])
  })
})

describe('links in the map', () => {
  const file = (fields: Part) => service({ '/orders/{id}': 'Order', '/customers/{id}': 'Customer', '/shops/{id}': 'Shop' }, { Order: { id: text, ...fields }, Customer: CUSTOMER, Shop: { id: text } })
  const placesOf = (map: Awaited<ReturnType<typeof mergeDrafts>>['map']) => map.entries.filter(({ kind }) => kind === 'link').map(({ content }) => [content.id, (content.source as { place: string }).place])

  test('stay the same entries when a field comes before them and another one goes', async () => {
    const first = await mergeDrafts(EMPTY_MAP, (await draftsOf(file({ customerId: text, shopId: text }))).finds, BY, READ_AT)
    expect(placesOf(first.map)).toEqual([['order-customer', 'GET /orders/{id} customerId'], ['order-shop', 'GET /orders/{id} shopId']])
    const second = await mergeDrafts(first.map, (await draftsOf(file({ payingCustomerId: text, shopId: text }))).finds, BY, READ_AT)
    expect(placesOf(second.map)).toEqual([...placesOf(first.map), ['order-paying-customer', 'GET /orders/{id} payingCustomerId']])
    expect(second.report.unchanged).toContain('link/order-shop')
    expect(second.report.updated).not.toContain('link/order-customer')
  })

  test('mean the thing of their own service when the map has one of the same name', async () => {
    const { map } = await mergeDrafts(EMPTY_MAP, (await draftsOf(file({}), { ref: 'shop' })).finds, BY, READ_AT)
    const next = await mergeDrafts(map, (await draftsOf(file({ customerId: text }), { ref: 'finance' })).finds, BY, READ_AT)
    const link = next.map.entries.find(({ kind }) => kind === 'link')!
    expect(link.content).toMatchObject({ from: { object: 'order-2' }, to: { object: 'customer-2' } })
  })

  test('two from one thing to another have names of their own', async () => {
    const drafts = await draftsOf(service({ '/orders/{id}': 'Order', '/customers/{slug}': 'Customer' }, { Order: { id: text, customerId: text, customerSlug: text }, Customer: { slug: text, id: text } }))
    expect(linksIn(drafts).map(({ id }) => id)).toEqual(['order-customer', 'order-customer-2'])
    expect(problemsOf(drafts.finds)).toEqual([])
  })
})

test('a list behind a parameter has no key of this name, because many of them have it', async () => {
  const drafts = await draftsOf(service({ '/stock/{productId}': '[StockCount]', '/products/{id}': 'Product' }, { StockCount: { productId: text, warehouse: text, count: whole }, Product: { id: text } }))
  expect(object(drafts, 'stock-count')!['key']).toBeUndefined()
  expect(pointsOf(drafts, 'stock-count', 'object_key')).toMatchObject([{ kind: 'question' }])
  expect(linksIn(drafts)).toMatchObject([{ from: { object: 'stock-count' }, to: { object: 'product' }, many: 'from' }])
})

test('a thing with a key of two fields is named by no single field', () => {
  const record = (title: string, fields: string[], key: string[]) => ({ title, from: { path: `/${title}/{id}`, place: `GET /${title}/{id}` }, schema: { type: 'object', properties: Object.fromEntries(fields.map((name) => [name, text])) }, notes: [], key: { fields: key, reason: '' } }) as unknown as ApiRecord
  const order = record('Order', ['number', 'shopNumber'], ['number'])
  expect(linksBetween([order, record('Shop', ['number', 'country'], ['number', 'country'])])).toEqual({ links: [], unclear: [] })
  expect(linksBetween([order, record('Shop', ['number', 'country'], ['number'])]).links).toHaveLength(1)
})
