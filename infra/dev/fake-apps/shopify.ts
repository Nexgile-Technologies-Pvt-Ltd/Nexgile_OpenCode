/**
 * A made-up Shopify (CNX-9, #2017): the orders, the refunds and the stock of one shop, over the GraphQL Admin API.
 *
 * Everything goes through a part of Shopify's own schema (`shopify.graphql`): a question that the real one would refuse is refused here. An answer can be
 * good and hold a refusal, in "errors" or in "userErrors". **A refund is made as often as it is asked for**, unless its key comes along, and after 24 hours
 * the key is forgotten. While the bank has not answered, the sum of the order does not know of a refund. The state shows every refund, so a test can count.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSchema, type DocumentNode, execute, type FieldNode, GraphQLError, type GraphQLResolveInfo, type GraphQLSchema, isInterfaceType, isObjectType, Kind, parse, type SelectionSetNode, validate } from 'graphql'
import { appAddress, BadCommand, formOf, idOf, isRecord, jsonOf, listIn, mediaType, onlyFields, personOf, textIn, uuidOf, type Answer, type AppCall, type AppService, type Around, type Input } from './core.ts'
import { customerOf, deskToken, maybeText } from './desk.ts'

export const DEV_SHOPIFY = { shop: 'acme-outdoor', clientId: 'made-up-shopify-app', clientSecret: 'made-up-shopify-secret' } as const
/** The access token of an app that this person has made in the shop. */
export const shopifyToken = (person: string): string => deskToken('shopify', person)
export const SHOPIFY_SCOPES = ['read_orders', 'write_orders', 'read_all_orders', 'read_customers', 'read_products', 'read_inventory', 'write_inventory', 'read_locations'] as const
type Scope = (typeof SHOPIFY_SCOPES)[number]
/** Victor's app only reads, and Eddie's one works with the stock. */
const MAY: Readonly<Record<string, readonly Scope[]>> = {
  adam: SHOPIFY_SCOPES, mia: SHOPIFY_SCOPES.filter((scope) => scope !== 'read_all_orders'), eddie: ['read_products', 'read_inventory', 'write_inventory', 'read_locations'], victor: ['read_orders', 'read_products', 'read_inventory', 'read_locations'],
}
const HOST = `${DEV_SHOPIFY.shop}.myshopify.com`
const VERSION = '2026-10'
const DOCS = 'https://shopify.dev/docs'
const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000]
const KEYS_KEPT = DAY
/** "a 2,000-point bucket, restores 100 points/second", and "a query can't exceed 1,000 points, regardless of plan". */
const [BUCKET, EACH_SECOND, MOST_POINTS] = [2_000, 100, 1_000]
const USUAL_ENTRIES = 50
const TOKEN_LASTS = 86_399

let schema: GraphQLSchema | null = null
const shopSchema = () => (schema ??= buildSchema(readFileSync(join(import.meta.dir, 'shopify.graphql'), 'utf8')))

// ── What stands in it. Amounts are whole cents, also of a currency that has none ─────────────

interface Stock { available: number; committed: number; incoming: number }
interface Goods { id: number; product: number; item: number; title: string; variantTitle: string | null; status: string; sku: string | null; barcode: string | null; price: number; tracked: boolean; stock: Map<number, Stock> }
interface Line { id: number; goods: Goods; title: string; quantity: number; back: number; sent: number; price: number }
interface Payment { id: number; kind: string; status: string; gateway: string; amount: number; parent: number | null; at: number }
interface Refund { id: number; note: string; at: number; lines: Array<{ line: Line; quantity: number; restock: string; location: number | null }>; payments: Payment[]; shipping: number }
interface Order {
  id: number; name: string; customer: string | null; createdAt: number; updatedAt: number; cancelAt: number | null; cancelReason: string | null; currency: string; rate: number; shipping: number; lines: Line[]; payments: Payment[]; refunds: Refund[]
  note: string | null; tags: string[]; test: boolean; poNumber: string | null; financial: string | null; location: number
}
interface Kept { asked: string; at: number; answer: Record<string, unknown> }

const LOCATIONS = [{ id: 7001, name: 'Lager Köln' }, { id: 7002, name: 'Laden Berlin' }] as const
const GATEWAYS: Readonly<Record<string, { name: string; isByHand: boolean }>> = { card: { name: 'shopify_payments', isByHand: false }, gift_card: { name: 'gift_card', isByHand: false }, bank: { name: 'Bank Deposit', isByHand: true } }
const TITLES: Readonly<Record<string, string>> = { shopify_payments: 'Shopify Payments', gift_card: 'Gift card', 'Bank Deposit': 'Bank Deposit' }
const REASONS = ['correction', 'cycle_count_available', 'damaged', 'movement_created', 'movement_updated', 'movement_received', 'movement_canceled', 'other', 'promotion', 'quality_control', 'received', 'reservation_created', 'reservation_deleted', 'reservation_updated', 'restock', 'safety_stock', 'shrinkage']

const gid = (kind: string, id: number | string) => `gid://shopify/${kind}/${id}`
const numberIn = (id: string, kind: string): number => {
  const [, found] = new RegExp(`^gid://shopify/${kind}/(\\d+)$`).exec(id) ?? []
  // "Invalid global id" is what its own library says
  if (found === undefined) throw new GraphQLError(`Invalid global id '${id}'`, { extensions: { code: 'argumentLiteralsIncompatible' } })
  return Number(found)
}
/** "61.6", and "12.0". */
const money = (cents: number): string => { const text = (Math.round(cents) / 100).toString(); return text.includes('.') ? text : `${text}.0` }
const cents = (text: string): number => {
  if (!/^-?\d{1,12}(\.\d{1,3})?$/.test(text)) throw new GraphQLError(`Invalid money '${text}'`, { extensions: { code: 'INVALID_VARIABLE' } })
  return Math.round(Number(text) * 100)
}
const iso = (at: number): string => new Date(at).toISOString().replace('.000Z', 'Z')
const denied = (message: string) => new GraphQLError(message, { extensions: { code: 'ACCESS_DENIED', documentation: 'https://shopify.dev/api/usage/access-scopes' } })
interface UserError { field: string[] | null; message: string; code?: string }
const wrong = (message: string, field: string[] | null = null, code?: string): UserError => ({ field, message, ...(code !== undefined && { code }) })

/** "Object: 1. Connection: sized by its first and last arguments. Mutation: 10". A list with "first" counts as one with pages does. */
function pointsOf(document: DocumentNode, variables: Record<string, unknown>): number {
  const fields = (set: SelectionSetNode | undefined, type: string): number => (set?.selections ?? []).reduce((sum, one) => sum + (one.kind === Kind.FIELD ? ofField(one, type) : one.kind === Kind.INLINE_FRAGMENT ? fields(one.selectionSet, one.typeCondition?.name.value ?? type) : 0), 0)
  const ofField = (field: FieldNode, type: string): number => {
    const parent = shopSchema().getType(type)
    if (field.name.value.startsWith('__') || !(isObjectType(parent) || isInterfaceType(parent))) return 0
    const found = shopSchema().getType(String(parent.getFields()[field.name.value]!.type).replace(/[[\]!]/g, ''))!
    if (!isObjectType(found) && !isInterfaceType(found)) return 0
    const size = field.arguments?.find((one) => one.name.value === 'first')?.value
    const first = size?.kind === Kind.INT ? Number(size.value) : size?.kind === Kind.VARIABLE ? Number(variables[size.name.value] ?? USUAL_ENTRIES) : null
    const inner = fields(field.selectionSet, found.name)
    if (found.name.endsWith('Connection')) return (first ?? USUAL_ENTRIES) * inner
    if (['nodes', 'edges', 'node', 'pageInfo'].includes(field.name.value) && type.match(/(Connection|Edge)$/)) return field.name.value === 'pageInfo' ? 0 : inner + (field.name.value === 'edges' ? 0 : 1)
    return (first ?? 1) * (inner + 1)
  }
  return document.definitions.reduce((sum, one) => (one.kind === Kind.OPERATION_DEFINITION ? sum + (one.operation === 'mutation' ? 10 * one.selectionSet.selections.length : fields(one.selectionSet, 'QueryRoot')) : sum), 0)
}

/** "The actual cost is based on the query results": one for each object that is really there. */
function objectsIn(value: unknown, name = ''): number {
  if (Array.isArray(value)) return value.reduce((sum: number, one) => sum + objectsIn(one), 0)
  if (typeof value !== 'object' || value === null || name === 'pageInfo') return 0
  return Object.entries(value).reduce((sum, [key, one]) => sum + objectsIn(one, key), 'nodes' in value || 'edges' in value ? 0 : 1)
}

// ── The search: https://shopify.dev/docs/api/usage/search-syntax ─────────────────────────────

interface Term { field: string | null; sign: string; value: string; isNot: boolean }
/** Terms with a space between them, all of which have to fit. */
function termsIn(text: string): Term[] {
  const terms: Term[] = []
  let rest = text.trim()
  while (rest !== '') {
    const found = /^(-|NOT\s+)?(?:([a-z_]+):(>=|<=|>|<)?)?(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s"']+))(?:\s+(?:AND\s+)?|$)/.exec(rest)
    if (!found) throw new GraphQLError(`Invalid search query: ${rest.slice(0, 60)}`, { extensions: { code: 'INVALID_QUERY' } })
    const [whole, not, field, sign, double, single, bare] = found
    rest = rest.slice(whole.length)
    terms.push({ field: field ?? null, sign: sign ?? '=', value: (double ?? single ?? bare!).replace(/\\(.)/g, '$1'), isNot: not !== undefined })
  }
  return terms
}
type Reader<T> = (row: T, term: Term) => boolean
const inOrder = (at: number, { sign, value }: Term): boolean => {
  const other = Date.parse(value)
  if (Number.isNaN(other)) return false
  return sign === '>' ? at > other : sign === '>=' ? at >= other : sign === '<' ? at < other : sign === '<=' ? at <= other : at === other
}
/** "An invalid field causes the query to be ignored and all results to be returned": whoever writes a wrong name gets everything. */
function found<T>(rows: readonly T[], query: string | null | undefined, readers: Readonly<Record<string, Reader<T>>>, words: (row: T) => string): T[] {
  const terms = termsIn(query ?? '')
  if (terms.some(({ field }) => field !== null && !Object.hasOwn(readers, field))) return [...rows]
  return rows.filter((row) => terms.every((term) => (term.field === null ? term.value.toLowerCase().split(/\s+/).every((word) => words(row).toLowerCase().includes(word)) : readers[term.field]!(row, term)) !== term.isNot))
}
const same = (one: string | null | undefined, { value }: Term): boolean => (one ?? '').toLowerCase() === value.toLowerCase()
/** What the search takes apart is found by its beginning too. */
const begins = (one: string | null | undefined, { value }: Term): boolean => (one ?? '').toLowerCase().startsWith(value.toLowerCase())

interface PageArgs { first?: number | null; after?: string | null; reverse?: boolean | null }
interface Who { person: string | null; scopes: readonly Scope[] }

export function createShopify(around: Around): AppService {
  const { now, limits } = around
  const time = () => now().getTime()
  let goods: Goods[] = []
  let orders: Order[] = []
  let keys = new Map<string, Kept>()
  let may: Record<string, Scope[]> = {}
  let app: { scopes: Scope[]; seesPeople: boolean; isInstalled: boolean } = { scopes: [], seesPeople: true, isInstalled: true }
  let tokens = new Map<string, { until: number; scopes: Scope[] }>()
  let ended = new Set<string>()
  let hook: { url: string; secret: string } = { url: '', secret: DEV_SHOPIFY.clientSecret }
  let closed = new Set<number>()
  let bank: 'answers' | 'is_slow' | 'refuses' = 'answers'
  let jobsTake = 0
  let searchBehind = 0
  let mails: Array<{ to: string; about: string; at: number }> = []
  let count = 0
  let changes: string[] = []
  const nextId = () => 5_400_000_000_000 + ++count

  // ── What is there ─────────────────────────────────────────────────────────────────────────

  const mailOf = (customer: string): string => customerOf(customer).email
  function newGoods(title: string, variantTitle: string | null, sku: string | null, price: number, [cologne, berlin]: [number, number], more: Partial<Goods> = {}): Goods {
    const one: Goods = { id: 4_100 + goods.length, product: 3_100 + goods.length, item: 6_100 + goods.length, title, variantTitle, status: 'ACTIVE', sku, barcode: sku === null ? null : `40${String(1_000_000_000 + goods.length * 7)}`, price, tracked: true, stock: new Map([[7001, { available: cologne, committed: 0, incoming: 0 }], [7002, { available: berlin, committed: 0, incoming: 0 }]]), ...more }
    goods.push(one)
    return one
  }
  interface NewOrder { customer?: string | null; items: Array<[sku: string, quantity: number]>; by?: string[]; at?: number; currency?: string; shipping?: number; sent?: boolean; reserved?: boolean; tags?: string[]; note?: string; test?: boolean; giftCard?: number; poNumber?: string }
  function newOrder({ customer = 'kim', items, by = ['card'], at = time(), currency = 'EUR', shipping = 490, sent = false, reserved = false, tags = [], note, test = false, giftCard = 2_000, poNumber }: NewOrder): Order {
    const rate = currency === 'EUR' ? 1 : currency === 'JPY' ? 160 : 0.95
    const priced = (euros: number) => (currency === 'JPY' ? Math.round((euros * rate) / 100) * 100 : Math.round(euros * rate))
    const order: Order = {
      id: nextId(), name: `#${1_001 + orders.length}`, customer, createdAt: at, updatedAt: at, cancelAt: null, cancelReason: null, currency, rate, shipping: priced(shipping), note: note ?? null, tags, test, poNumber: poNumber ?? null, financial: null, location: 7001, refunds: [], payments: [],
      lines: items.map(([sku, quantity]) => { const one = goods.find((each) => each.sku === sku); if (!one) throw new BadCommand(`sku is one of ${goods.map((each) => each.sku).filter(Boolean).join(', ')}`); return { id: nextId(), goods: one, title: one.title, quantity, back: 0, sent: sent ? quantity : 0, price: priced(one.price) } }),
    }
    let rest = totalOf(order)
    by.forEach((way, index) => {
      const gateway = GATEWAYS[way]
      if (!gateway) throw new BadCommand(`by is a list of ${Object.keys(GATEWAYS).join(', ')}`)
      const amount = index < by.length - 1 ? Math.min(rest, priced(giftCard)) : rest
      rest -= amount
      order.payments.push({ id: nextId(), kind: reserved ? 'AUTHORIZATION' : 'SALE', status: 'SUCCESS', gateway: gateway.name, amount, parent: null, at })
    })
    for (const { goods: one, quantity } of order.lines) {
      const there = one.stock.get(order.location)!
      if (at === time()) there.available -= quantity
      if (!sent) there.committed += quantity
    }
    orders.push(order)
    return order
  }
  const totalOf = (order: Order): number => order.lines.reduce((sum, { price, quantity }) => sum + price * quantity, 0) + order.shipping
  const refundsOf = (order: Order): Payment[] => order.refunds.flatMap(({ payments }) => payments)
  const TAKEN = ['SALE', 'CAPTURE']
  const paidOf = (order: Order): number => order.payments.filter(({ kind, status }) => TAKEN.includes(kind) && status === 'SUCCESS').reduce((sum, { amount }) => sum + amount, 0)
  const backOf = (order: Order, statuses: readonly string[]): number => refundsOf(order).filter(({ status }) => statuses.includes(status)).reduce((sum, { amount }) => sum + amount, 0)
  /** Not documented: whether a refund that waits for the bank still lets the same money go once more. Here it does not. */
  const freeOf = (order: Order, payment: Payment): number => payment.amount - refundsOf(order).filter(({ parent, status }) => parent === payment.id && !['FAILURE', 'ERROR'].includes(status)).reduce((sum, { amount }) => sum + amount, 0)
  const isCancelled = (order: Order): boolean => order.cancelAt !== null && order.cancelAt <= time()
  function financialOf(order: Order): string {
    const [paid, back] = [paidOf(order), backOf(order, ['SUCCESS'])]
    if (paid === 0) return order.financial ?? (order.payments.some(({ kind }) => kind === 'VOID') ? 'VOIDED' : order.payments.some(({ kind }) => kind === 'AUTHORIZATION') ? 'AUTHORIZED' : 'PENDING')
    return back === 0 ? 'PAID' : back >= paid ? 'REFUNDED' : 'PARTIALLY_REFUNDED'
  }
  function sendingOf({ lines }: Order): string {
    const [sent, open] = [lines.reduce((sum, one) => sum + one.sent, 0), lines.reduce((sum, one) => sum + openOf(one), 0)]
    return sent === 0 ? 'UNFULFILLED' : open === 0 ? 'FULFILLED' : 'PARTIALLY_FULFILLED'
  }
  const cancelledBack = ({ id }: Line, order: Order): number => order.refunds.flatMap(({ lines }) => lines).filter(({ line, restock }) => line.id === id && restock === 'CANCEL').reduce((sum, { quantity }) => sum + quantity, 0)
  const orderOf = (line: Line): Order => orders.find(({ lines }) => lines.includes(line))!
  const openOf = (line: Line): number => { const order = orderOf(line); return Math.max(0, line.quantity - line.sent - (order ? cancelledBack(line, order) : 0)) }

  function reset(): void {
    ;[goods, orders, mails, changes, count, bank, jobsTake, searchBehind] = [[], [], [], [], 0, 'answers', 0, 0]
    keys = new Map()
    tokens = new Map()
    ended = new Set()
    closed = new Set()
    may = Object.fromEntries(Object.entries(MAY).map(([key, all]) => [key, [...all]]))
    app = { scopes: [...SHOPIFY_SCOPES], seesPeople: true, isInstalled: true }
    hook = { url: '', secret: DEV_SHOPIFY.clientSecret }
    newGoods('Headlamp', null, 'LAMP-1', 4_000, [12, 3])
    newGoods('Rain jacket', 'M / Blue', 'JACKET-M', 12_990, [5, 0])
    newGoods('Rain jacket', 'L / Blue', 'JACKET-L', 12_990, [1, 2], { product: 3_101 })
    newGoods('Tent "Wind & Weather" 100%', null, 'TENT', 39_900, [2, 0])
    newGoods('Guided tour', null, 'TOUR', 2_500, [0, 0], { tracked: false })
    newGoods('Old lamp', null, null, 1_500, [4, 0], { status: 'ARCHIVED' })
    newGoods('Voucher', null, 'VOUCHER', 5_000, [0, 0], { tracked: false, stock: new Map() })
    const ago = (days: number, more = 0) => time() - days * DAY - more
    newOrder({ items: [['LAMP-1', 2], ['JACKET-M', 1]], at: ago(9), sent: true, tags: ['vip'] })
    const partly = newOrder({ items: [['LAMP-1', 3]], at: ago(6), sent: true, note: 'Ring twice' })
    refunded(partly, { note: 'One was broken', lines: [{ line: partly.lines[0]!, quantity: 1, restock: 'NO_RESTOCK', location: null }], shipping: 0, transactions: [{ payment: partly.payments[0]!, amount: 4_000 }] }, ago(4))
    newOrder({ customer: 'otto', items: [['LAMP-1', 1]], at: ago(5), currency: 'JPY' })
    newOrder({ customer: 'una', items: [['JACKET-L', 1]], by: ['gift_card', 'card'], at: ago(3) })
    newOrder({ customer: 'percy', items: [['TENT', 1]], at: ago(2), reserved: true })
    newOrder({ customer: 'otto', items: [['TOUR', 2]], by: ['bank'], at: ago(1, HOUR), shipping: 0, poNumber: 'PO-77' })
    newOrder({ customer: null, items: [['LAMP-1', 1]], at: ago(1), test: true })
    // orders of before the last 60 days need a scope of their own
    const old = newOrder({ items: [['TENT', 1]], at: ago(75), sent: true })
    old.name = '#0950'
  }

  // ── What happens ──────────────────────────────────────────────────────────────────────────

  interface Wanted { note: string; lines: Refund['lines']; shipping: number; transactions: Array<{ payment: Payment; amount: number }> }
  function refunded(order: Order, { note, lines, shipping, transactions }: Wanted, at = time()): Refund {
    const status = bank === 'answers' ? 'SUCCESS' : bank === 'is_slow' ? 'PENDING' : 'FAILURE'
    const refund: Refund = { id: nextId(), note, at, lines, shipping, payments: transactions.map(({ payment, amount }) => ({ id: nextId(), kind: 'REFUND', status: payment.gateway === 'Bank Deposit' || payment.gateway === 'gift_card' ? 'SUCCESS' : status, gateway: payment.gateway, amount, parent: payment.id, at })) }
    order.refunds.push(refund)
    for (const { line, quantity, restock, location } of lines) {
      const there = location === null ? null : line.goods.stock.get(location)
      line.back += quantity
      if (restock === 'CANCEL') { const from = line.goods.stock.get(order.location)!; from.committed -= quantity }
      if (there) there.available += quantity
    }
    order.updatedAt = Math.max(order.updatedAt, at)
    return refund
  }
  /** "a base64-encoded HMAC in the X-Shopify-Hmac-Sha256 header, of the raw request body". "Shopify retries 8 times over the next 4 hours". */
  function tell(topic: string, body: Record<string, unknown>): void {
    if (hook.url === '') return
    const { url, secret } = hook
    const text = JSON.stringify(body)
    void around.send({
      service: 'shopify', kind: topic, url, body: text, timeoutMs: 5_000, again: [1, 5, 15, 30, 40, 45, 50, 54].map((minutes) => minutes * MINUTE),
      headers: (signed) => ({ 'content-type': 'application/json', 'x-shopify-topic': topic, 'x-shopify-hmac-sha256': shopifySignature(signed === 'wrong' ? 'another secret' : secret, text), 'x-shopify-shop-domain': HOST, 'x-shopify-api-version': VERSION, 'x-shopify-webhook-id': uuidOf(`shopify/webhook/${around.next()}`), 'x-shopify-triggered-at': now().toISOString() }),
    }).catch(() => {})
  }
  const orderSent = (order: Order) => ({ id: order.id, admin_graphql_api_id: gid('Order', order.id), name: order.name, email: order.customer === null ? '' : mailOf(order.customer), created_at: iso(order.createdAt), updated_at: iso(order.updatedAt), cancelled_at: isCancelled(order) ? iso(order.cancelAt!) : null, currency: 'EUR', presentment_currency: order.currency, total_price: (totalOf(order) / 100).toFixed(2), financial_status: financialOf(order).toLowerCase(), tags: order.tags.join(', '), test: order.test })
  const refundSent = (order: Order, refund: Refund) => ({ id: refund.id, admin_graphql_api_id: gid('Refund', refund.id), order_id: order.id, created_at: iso(refund.at), note: refund.note })

  // ── What the schema shows ─────────────────────────────────────────────────────────────────

  const page = <T extends { id: number }, N>(rows: readonly T[], { first, after }: PageArgs, node: (row: T) => N, most: number | null) => {
    if (first === null || first === undefined) throw new GraphQLError('you must provide one of first or last', { extensions: { code: 'BAD_REQUEST' } })
    if (first < 0 || first > 250) throw new GraphQLError(`first cannot exceed 250`, { extensions: { code: 'BAD_REQUEST' } })
    const cursor = (id: number) => Buffer.from(JSON.stringify({ last_id: id })).toString('base64')
    const from = after === null || after === undefined ? 0 : rows.findIndex(({ id }) => cursor(id) === after) + 1
    if (from === 0 && after) throw new GraphQLError('Invalid cursor for current pagination sort.', { extensions: { code: 'BAD_REQUEST' } })
    const shown = rows.slice(from, from + Math.min(first, most ?? 250))
    return { nodes: shown.map(node), edges: shown.map((row) => ({ cursor: cursor(row.id), node: node(row) })), pageInfo: { hasNextPage: from + shown.length < rows.length, hasPreviousPage: from > 0, startCursor: shown[0] ? cursor(shown[0].id) : null, endCursor: shown.length > 0 ? cursor(shown.at(-1)!.id) : null } }
  }
  const bagOf = (order: Pick<Order, 'currency' | 'rate'>, amount: number) => ({ presentmentMoney: { amount: money(amount), currencyCode: order.currency }, shopMoney: { amount: money(Math.round(amount / order.rate)), currencyCode: 'EUR' } })
  /** With a tax of 19 % that is a part of the price. */
  const taxIn = (amount: number): number => Math.round(amount - amount / 1.19)

  /** What one account sees and does. */
  class Asked {
    constructor(private readonly who: Who, private readonly pageSize: number | null) {}

    private need(scope: Scope, field: string): void {
      const [does, what] = scope.split('_') as [string, string]
      if (!this.who.scopes.includes(scope) && !(does === 'read' && this.who.scopes.includes(`write_${what}` as Scope))) throw denied(`Access denied for ${field} field. Required access: \`${scope}\` access scope.`)
    }
    private person<T>(field: string, value: T): T {
      if (!this.who.scopes.includes('read_customers') || !app.seesPeople) throw denied(field === 'customer' ? 'This app is not approved to access the Customer object. See https://shopify.dev/docs/apps/launch/protected-customer-data for more details.' : `This app is not approved to use the ${field} field. See https://shopify.dev/docs/apps/launch/protected-customer-data for more details.`)
      return value
    }
    private sees(order: Order): boolean {
      return this.who.scopes.includes('read_all_orders') || order.createdAt > time() - 60 * DAY
    }

    private goods = (one: Goods) => ({
      id: gid('ProductVariant', one.id), sku: one.sku ?? '', barcode: one.barcode, title: one.variantTitle ?? 'Default Title', displayName: `${one.title} - ${one.variantTitle ?? 'Default Title'}`, price: (one.price / 100).toFixed(2), updatedAt: iso(time() - DAY), product: { id: gid('Product', one.product), title: one.title, status: one.status, vendor: 'Acme', productType: '' },
      inventoryQuantity: [...one.stock.values()].reduce((sum, { available }) => sum + available, 0),
      inventoryItem: () => {
        this.need('read_inventory', 'inventoryItem')
        const levels = [...one.stock].map(([location, there]) => ({ id: location, there }))
        const level = ({ id, there }: { id: number; there: Stock }) => ({
          id: `gid://shopify/InventoryLevel/${id}?inventory_item_id=${one.item}`, isActive: !closed.has(id), updatedAt: iso(time() - HOUR), location: () => (this.need('read_locations', 'location'), this.location(LOCATIONS.find((each) => each.id === id)!)),
          quantities: ({ names }: { names: string[] }) => names.map((name) => ({ id: gid('InventoryQuantity', `${id}?name=${name}`), name, updatedAt: null, quantity: name === 'available' ? there.available : name === 'committed' ? there.committed : name === 'on_hand' ? there.available + there.committed : name === 'incoming' ? there.incoming : 0 })),
        })
        return {
          id: gid('InventoryItem', one.item), sku: one.sku, tracked: one.tracked, inventoryLevels: (args: PageArgs) => page(levels.filter(({ id }) => !closed.has(id)), args, level, this.pageSize),
          inventoryLevel: ({ locationId }: { locationId: string }) => { const there = levels.find(({ id }) => id === numberIn(locationId, 'Location')); return there ? level(there) : null },
        }
      },
    })
    private location = ({ id, name }: { id: number; name: string }) => ({ id: gid('Location', id), name, isActive: !closed.has(id) })
    private line = (order: Order) => (one: Line) => ({
      id: gid('LineItem', one.id), title: one.title, variantTitle: one.goods.variantTitle, sku: one.goods.sku, quantity: one.quantity, currentQuantity: one.quantity - one.back, refundableQuantity: one.quantity - one.back, unfulfilledQuantity: openOf(one), isGiftCard: false, restockable: one.goods.tracked,
      variant: () => (this.need('read_products', 'variant'), this.goods(one.goods)), discountedUnitPriceSet: bagOf(order, one.price), discountedTotalSet: bagOf(order, one.price * one.quantity),
    })
    private payment = (order: Order) => (one: Payment): Record<string, unknown> => ({
      id: gid('OrderTransaction', one.id), kind: one.kind, status: one.status, gateway: one.gateway, formattedGateway: TITLES[one.gateway], manualPaymentGateway: one.gateway === 'Bank Deposit', amountSet: bagOf(order, one.amount), createdAt: iso(one.at), processedAt: iso(one.at), errorCode: one.status === 'FAILURE' ? 'GENERIC_ERROR' : null,
      parentTransaction: () => { const parent = order.payments.find(({ id }) => id === one.parent); return parent ? this.payment(order)(parent) : null },
    })
    private refund = (order: Order) => (one: Refund) => ({
      id: gid('Refund', one.id), createdAt: iso(one.at), processedAt: iso(one.at), updatedAt: iso(one.at), note: one.note, order: () => this.order(order),
      // "excludes pending transactions"
      totalRefundedSet: bagOf(order, one.payments.filter(({ status }) => status === 'SUCCESS').reduce((sum, { amount }) => sum + amount, 0)),
      transactions: (args: PageArgs) => page(one.payments, args, this.payment(order), this.pageSize),
      refundLineItems: (args: PageArgs) => page(one.lines.map((each, index) => ({ ...each, id: one.id * 10 + index })), args, (each) => ({ id: gid('RefundLineItem', each.id), quantity: each.quantity, restockType: each.restock, restocked: each.location !== null, location: null, lineItem: this.line(order)(each.line), subtotalSet: bagOf(order, each.line.price * each.quantity), totalTaxSet: bagOf(order, taxIn(each.line.price * each.quantity)) }), this.pageSize),
    })
    order = (order: Order): Record<string, unknown> => ({
      id: gid('Order', order.id), name: order.name, createdAt: iso(order.createdAt), updatedAt: iso(order.updatedAt), processedAt: iso(order.createdAt), cancelledAt: isCancelled(order) ? iso(order.cancelAt!) : null, cancelReason: isCancelled(order) ? order.cancelReason : null, closed: false,
      currencyCode: 'EUR', presentmentCurrencyCode: order.currency, displayFinancialStatus: financialOf(order), displayFulfillmentStatus: sendingOf(order), note: order.note, tags: order.tags.toSorted(), test: order.test, poNumber: order.poNumber,
      customer: () => this.person('customer', order.customer === null ? null : { id: gid('Customer', customerNumber(order.customer)), displayName: customerOf(order.customer).name }), email: () => this.person('email', order.customer === null ? null : mailOf(order.customer)), phone: () => this.person('phone', order.customer === null ? null : customerOf(order.customer).phone || null),
      shippingAddress: () => this.person('shippingAddress', order.customer === null || order.shipping === 0 ? null : { name: customerOf(order.customer).name, company: null, address1: 'Hafenstraße 4', address2: null, zip: '50667', city: 'Köln', province: null, countryCodeV2: 'DE', phone: null }),
      totalPriceSet: bagOf(order, totalOf(order)), totalReceivedSet: bagOf(order, paidOf(order)), totalRefundedSet: bagOf(order, backOf(order, ['SUCCESS'])), totalShippingPriceSet: bagOf(order, order.shipping), refundable: order.payments.some((one) => TAKEN.includes(one.kind) && freeOf(order, one) > 0),
      refunds: ({ first }: { first?: number | null }) => order.refunds.slice(0, first ?? undefined).map(this.refund(order)), lineItems: (args: PageArgs) => page(order.lines, args, this.line(order), this.pageSize),
      transactions: ({ first }: { first?: number | null }) => [...order.payments, ...refundsOf(order)].slice(0, first ?? undefined).map(this.payment(order)),
      suggestedRefund: (args: { refundLineItems?: LineInput[] | null; shippingAmount?: string | null; refundShipping?: boolean | null; suggestFullRefund?: boolean | null }) => this.suggested(order, args),
    })

    private suggested(order: Order, { refundLineItems, shippingAmount, refundShipping, suggestFullRefund }: { refundLineItems?: LineInput[] | null; shippingAmount?: string | null; refundShipping?: boolean | null; suggestFullRefund?: boolean | null }) {
      const rows = suggestFullRefund ? order.lines.filter((one) => one.quantity > one.back).map((line) => ({ line, quantity: line.quantity - line.back, restock: 'NO_RESTOCK', location: null })) : linesIn(order, refundLineItems ?? [], true)
      const shippingLeft = order.shipping - order.refunds.reduce((sum, one) => sum + one.shipping, 0)
      const shipping = Math.min(shippingLeft, shippingAmount ? cents(shippingAmount) : refundShipping ? shippingLeft : 0)
      const goods = rows.reduce((sum, { line, quantity }) => sum + line.price * quantity, 0)
      // its own sum does not know of a refund that waits for the bank
      const most = paidOf(order) - backOf(order, ['SUCCESS'])
      return {
        amountSet: bagOf(order, Math.min(most, goods + shipping)), maximumRefundableSet: bagOf(order, most), subtotalSet: bagOf(order, goods), discountedSubtotalSet: bagOf(order, goods), totalTaxSet: bagOf(order, taxIn(goods)),
        shipping: { amountSet: bagOf(order, shipping), maximumRefundableSet: bagOf(order, shippingLeft), taxSet: bagOf(order, taxIn(shipping)) },
        refundLineItems: rows.map(({ line, quantity, restock, location }) => ({ id: null, quantity, restockType: restock, restocked: false, lineItem: this.line(order)(line), location: location === null ? null : this.location(LOCATIONS.find(({ id }) => id === location)!), subtotalSet: bagOf(order, line.price * quantity), totalTaxSet: bagOf(order, taxIn(line.price * quantity)) })),
      }
    }

    private one(id: string): Order | null {
      const found = orders.find((each) => each.id === numberIn(id, 'Order'))
      return found && this.sees(found) ? found : null
    }

    readonly questions = {
      shop: () => ({ id: gid('Shop', 1), name: 'Acme Outdoor', myshopifyDomain: HOST, currencyCode: 'EUR', email: 'owner@acme.test' }),
      order: ({ id }: { id: string }) => { this.need('read_orders', 'order'); const found = this.one(id); return found ? this.order(found) : null },
      orders: ({ query, sortKey, reverse, ...args }: PageArgs & { query?: string | null; sortKey?: string }) => {
        this.need('read_orders', 'orders')
        const at = (order: Order) => (sortKey === 'UPDATED_AT' ? order.updatedAt : order.createdAt)
        const rows = found(orders.filter((one) => this.sees(one) && one.createdAt <= time() - searchBehind), query, {
          name: (one, term) => begins(one.name, term) || begins(one.name.slice(1), term), email: (one, term) => one.customer !== null && begins(mailOf(one.customer), term), customer_id: (one, term) => one.customer !== null && String(customerNumber(one.customer)) === term.value, financial_status: (one, term) => same(financialOf(one), term),
          fulfillment_status: (one, term) => (term.value === 'partial' ? sendingOf(one) === 'PARTIALLY_FULFILLED' : term.value === 'unfulfilled' ? sendingOf(one) === 'UNFULFILLED' : term.value === 'fulfilled' && sendingOf(one) === 'FULFILLED'),
          tag: (one, term) => one.tags.some((tag) => same(tag, term)), sku: (one, term) => one.lines.some((line) => begins(line.goods.sku, term)), status: (one, term) => (term.value === 'cancelled' ? isCancelled(one) : term.value === 'open' && !isCancelled(one)), created_at: (one, term) => inOrder(one.createdAt, term), updated_at: (one, term) => inOrder(one.updatedAt, term),
        }, (one) => [one.name, one.note, one.poNumber, ...one.tags, ...one.lines.map(({ title }) => title), one.customer === null ? '' : `${customerOf(one.customer).name} ${mailOf(one.customer)}`].join(' '))
        const sorted = rows.toSorted((a, b) => at(a) - at(b) || a.id - b.id)
        return page(reverse ? sorted.reverse() : sorted, args, this.order, this.pageSize)
      },
      refund: ({ id }: { id: string }) => {
        this.need('read_orders', 'refund')
        const key = numberIn(id, 'Refund')
        const order = orders.find((one) => this.sees(one) && one.refunds.some((each) => each.id === key))
        return order ? this.refund(order)(order.refunds.find((each) => each.id === key)!) : null
      },
      productVariant: ({ id }: { id: string }) => { this.need('read_products', 'productVariant'); const key = numberIn(id, 'ProductVariant'); const one = goods.find((each) => each.id === key); return one ? this.goods(one) : null },
      productVariants: ({ query, ...args }: PageArgs & { query?: string | null }) => {
        this.need('read_products', 'productVariants')
        const rows = found(goods, query, { sku: (one, term) => begins(one.sku, term), barcode: (one, term) => same(one.barcode, term), product_id: (one, term) => String(one.product) === term.value, product_status: (one, term) => term.value.split(',').includes(one.status) }, (one) => [one.title, one.variantTitle, one.sku, one.barcode].join(' '))
        return page(rows, args, this.goods, this.pageSize)
      },
      locations: (args: PageArgs) => { this.need('read_locations', 'locations'); return page(LOCATIONS.filter(({ id }) => !closed.has(id)).toSorted((a, b) => a.name.localeCompare(b.name)), args, this.location, this.pageSize) },
      job: ({ id }: { id: string }) => ({ id, done: true }),
    }

    /** "As of 2026-04, the idempotency key is required". Shopify answers the same key for 24 hours with what it answered first. */
    private once(what: string, info: GraphQLResolveInfo, input: unknown, make: () => Record<string, unknown>): Record<string, unknown> {
      const directive = info.fieldNodes[0]!.directives?.find((one) => one.name.value === 'idempotent')?.arguments?.[0]?.value
      const key = directive?.kind === Kind.STRING ? directive.value : directive?.kind === Kind.VARIABLE ? String(info.variableValues[directive.name.value] ?? '') : ''
      if (key.trim() === '') throw new GraphQLError(`The @idempotent directive is required for the ${what} mutation.`, { extensions: { code: 'BAD_REQUEST' } })
      const asked = JSON.stringify(input)
      const before = keys.get(`${what}/${key}`)
      if (before && before.at > time() - KEYS_KEPT) return before.asked === asked ? before.answer : { userErrors: [wrong('The same idempotency key cannot be used with different operation parameters.', null, 'IDEMPOTENCY_KEY_PARAMETER_MISMATCH')] }
      const answer = make()
      keys.set(`${what}/${key}`, { asked, at: time(), answer })
      return answer
    }

    readonly orders = {
      refundCreate: ({ input }: { input: RefundAsked }, _: unknown, info: GraphQLResolveInfo) => {
        this.need('write_orders', 'refundCreate')
        return this.once('refundCreate', info, input, () => {
          const order = this.one(input.orderId)
          const no = (message: string, ...field: string[]) => ({ order: null, refund: null, userErrors: [wrong(message, field.length > 0 ? field : null)] })
          if (!order) return no('Order does not exist', 'orderId')
          const wanted = refundIn(order, input)
          if (typeof wanted === 'string') return no(wanted)
          const refund = refunded(order, wanted)
          changes.push(`refund ${order.name}`)
          if (input.notify === true && order.customer !== null) mails.push({ to: mailOf(order.customer), about: `Refund for order ${order.name}`, at: time() })
          tell('refunds/create', refundSent(order, refund))
          tell('orders/updated', orderSent(order))
          return { order: this.order(order), refund: this.refund(order)(refund), userErrors: [] }
        })
      },
      orderUpdate: ({ input }: { input: { id: string; note?: string | null; tags?: string[] | null; poNumber?: string | null } }) => {
        this.need('write_orders', 'orderUpdate')
        const order = this.one(input.id)
        if (!order) return { order: null, userErrors: [wrong('Order does not exist', ['id'])] }
        if ((input.note ?? '').length > 5_000) return { order: null, userErrors: [wrong('Note is too long (maximum is 5000 characters)', ['note'])] }
        if (input.note !== undefined) order.note = input.note === '' ? null : input.note
        if (input.tags) order.tags = input.tags
        return this.changed(order, 'order', { order: this.order(order) })
      },
      tagsAdd: ({ id, tags }: { id: string; tags: string[] }) => this.tagged(id, tags, (order) => [...order.tags, ...tags.map((tag) => tag.trim()).filter((tag) => !order.tags.some((one) => one.toLowerCase() === tag.toLowerCase()))]),
      tagsRemove: ({ id, tags }: { id: string; tags: string[] }) => this.tagged(id, tags, (order) => order.tags.filter((one) => !tags.some((tag) => tag.toLowerCase() === one.toLowerCase()))),
      orderCancel: ({ orderId, reason, restock, refund, refundMethod, notifyCustomer, staffNote }: { orderId: string; reason: string; restock: boolean; refund?: boolean | null; refundMethod?: { originalPaymentMethodsRefund?: boolean | null } | null; notifyCustomer?: boolean | null; staffNote?: string | null }) => {
        this.need('write_orders', 'orderCancel')
        const no = (message: string, code: string, ...field: string[]) => ({ job: null, orderCancelUserErrors: [wrong(message, field, code)], userErrors: [] })
        const order = this.one(orderId)
        if (!order) return no('Order does not exist', 'NOT_FOUND', 'orderId')
        if (order.cancelAt !== null) return no('Order has already been cancelled', 'INVALID', 'orderId')
        if ((staffNote ?? '').length > 255) return no('Staff note is too long (maximum is 255 characters)', 'INVALID', 'staffNote')
        order.cancelAt = time() + jobsTake
        order.cancelReason = reason
        order.updatedAt = order.cancelAt
        for (const payment of order.payments.filter(({ kind }) => kind === 'AUTHORIZATION')) order.payments.push({ id: nextId(), kind: 'VOID', status: 'SUCCESS', gateway: payment.gateway, amount: payment.amount, parent: payment.id, at: time() })
        for (const line of order.lines) {
          const there = line.goods.stock.get(order.location)!
          const open = openOf(line)
          there.committed -= open
          if (restock) there.available += open
        }
        const goesBack = refundMethod?.originalPaymentMethodsRefund ?? refund ?? false
        if (goesBack) refunded(order, { note: '', lines: [], shipping: 0, transactions: order.payments.filter(({ kind }) => TAKEN.includes(kind)).map((payment) => ({ payment, amount: freeOf(order, payment) })) })
        if (notifyCustomer === true && order.customer !== null) mails.push({ to: mailOf(order.customer), about: `Order ${order.name} was cancelled`, at: time() })
        changes.push(`cancel ${order.name}`)
        tell('orders/cancelled', orderSent(order))
        return { job: { id: gid('Job', uuidOf(`shopify/job/${order.id}`)), done: jobsTake === 0 }, orderCancelUserErrors: [], userErrors: [] }
      },
      inventoryAdjustQuantities: ({ input }: { input: StockAsked }, _: unknown, info: GraphQLResolveInfo) => {
        this.need('write_inventory', 'inventoryAdjustQuantities')
        return this.once('inventoryAdjustQuantities', info, input, () => {
          const no = (message: string, code: string, ...field: string[]) => ({ inventoryAdjustmentGroup: null, userErrors: [wrong(message, field, code)] })
          if (!['available', 'incoming'].includes(input.name)) return no('The specified quantity name is invalid.', 'INVALID_QUANTITY_NAME', 'input', 'name')
          if (!REASONS.includes(input.reason)) return no('The specified reason is invalid.', 'INVALID_REASON', 'input', 'reason')
          const steps: Array<{ there: Stock; delta: number; one: Goods; location: number }> = []
          for (const [index, change] of input.changes.entries()) {
            const at = (field: string) => ['input', 'changes', String(index), field]
            const one = goods.find(({ item }) => item === numberIn(change.inventoryItemId, 'InventoryItem'))
            if (!one) return no('The specified inventory item could not be found.', 'INVALID_INVENTORY_ITEM', ...at('inventoryItemId'))
            const location = numberIn(change.locationId, 'Location')
            const there = one.stock.get(location)
            if (!there || closed.has(location)) return no('The specified location could not be found.', 'INVALID_LOCATION', ...at('locationId'))
            if (input.name === 'available' && change.ledgerDocumentUri) return no('A ledger document URI is not allowed when adjusting available.', 'INVALID_AVAILABLE_DOCUMENT', ...at('ledgerDocumentUri'))
            if (input.name !== 'available' && !change.ledgerDocumentUri) return no('A ledger document URI is required except when adjusting available.', 'INVALID_QUANTITY_DOCUMENT', ...at('ledgerDocumentUri'))
            const from = there[input.name as 'available' | 'incoming']
            if (change.changeFromQuantity !== null && change.changeFromQuantity !== undefined && change.changeFromQuantity !== from) return no('The changeFromQuantity argument no longer matches the persisted quantity.', 'CHANGE_FROM_QUANTITY_STALE', ...at('changeFromQuantity'))
            if (Math.abs(from + change.delta) > 2_000_000_000) return no("The quantity can't be higher than 2,000,000,000.", 'INVALID_QUANTITY_TOO_HIGH', ...at('delta'))
            steps.push({ there, delta: change.delta, one, location })
          }
          for (const { there, delta } of steps) there[input.name as 'available' | 'incoming'] += delta
          changes.push(`stock ${steps.map(({ one, delta }) => `${one.sku ?? one.id} ${delta}`).join(', ')}`)
          return {
            userErrors: [],
            inventoryAdjustmentGroup: { id: gid('InventoryAdjustmentGroup', nextId()), createdAt: iso(time()), reason: input.reason, referenceDocumentUri: input.referenceDocumentUri ?? null, changes: () => steps.map(({ delta, location }) => ({ name: input.name, delta, item: null, ledgerDocumentUri: null, quantityAfterChange: null, location: this.location(LOCATIONS.find(({ id }) => id === location)!) })) },
          }
        })
      },
    }
    private changed(order: Order, what: string, answer: Record<string, unknown>) {
      order.updatedAt = Math.max(time(), order.updatedAt)
      changes.push(`${what} ${order.name}`)
      tell('orders/updated', orderSent(order))
      return { ...answer, userErrors: [] }
    }
    private tagged(id: string, tags: string[], next: (order: Order) => string[]) {
      this.need('write_orders', 'tagsAdd')
      const order = this.one(id)
      if (!order) return { node: null, userErrors: [wrong('Order does not exist', ['id'])] }
      if (tags.some((tag) => tag.trim().length > 40)) return { node: null, userErrors: [wrong('Tag exceeds the maximum length of 40 characters', ['tags'])] }
      const all = next(order)
      if (all.length > 250) return { node: null, userErrors: [wrong('Exceeded the maximum of 250 tags', ['tags'])] }
      order.tags = all
      return this.changed(order, 'tags', { node: { __typename: 'Order', id } })
    }
  }

  interface LineInput { lineItemId: string; quantity: number; restockType?: string | null; locationId?: string | null }
  interface RefundAsked { orderId: string; currency?: string | null; note?: string | null; notify?: boolean | null; allowOverRefunding?: boolean | null; refundLineItems?: LineInput[] | null; shipping?: { amount?: string | null; fullRefund?: boolean | null } | null; transactions?: Array<{ orderId: string; parentId?: string | null; gateway: string; kind: string; amount: string }> | null }
  interface StockAsked { name: string; reason: string; referenceDocumentUri?: string | null; changes: Array<{ inventoryItemId: string; locationId: string; delta: number; changeFromQuantity?: number | null; ledgerDocumentUri?: string | null }> }
  const customerNumber = (customer: string): number => 8_100 + ['kim', 'kim2', 'una', 'otto', 'percy'].indexOf(customer)

  /** "If restock instructions can't be met, the response returns modified restock instructions": only what was sent can come back. `isIdea`: for a suggestion. */
  function linesIn(order: Order, asked: readonly LineInput[], isIdea: boolean): Refund['lines'] {
    return asked.flatMap(({ lineItemId, quantity, restockType, locationId }) => {
      const line = order.lines.find(({ id }) => id === numberIn(lineItemId, 'LineItem'))
      if (!line) return []
      const wanted = restockType ?? 'NO_RESTOCK'
      const isBack = wanted === 'RETURN' ? quantity <= line.sent : wanted === 'CANCEL' ? quantity <= openOf(line) : true
      const restock = isIdea && !isBack ? (wanted === 'RETURN' ? 'CANCEL' : 'RETURN') : wanted
      return [{ line, quantity: isIdea ? Math.min(quantity, line.quantity - line.back) : quantity, restock, location: restock === 'NO_RESTOCK' ? null : locationId ? numberIn(locationId, 'Location') : isIdea ? order.location : null }]
    })
  }
  /** What a refund asks for, or why it is refused. Not documented: the words, except those about more goods than were bought. */
  function refundIn(order: Order, { currency, note, refundLineItems, shipping: asked, transactions, allowOverRefunding }: RefundAsked): Wanted | string {
    if (order.currency !== 'EUR' && !currency) return 'Currency must be provided for multi-currency orders'
    if (currency && currency !== order.currency) return `Currency must match the presentment currency of the order (${order.currency})`
    const lines = linesIn(order, refundLineItems ?? [], false)
    if (lines.length < (refundLineItems ?? []).length) return 'Refund line items is invalid'
    for (const { line } of lines) if (lines.filter((one) => one.line === line).reduce((sum, one) => sum + one.quantity, 0) > line.quantity - line.back) return 'Refund line items quantity cannot refund more items than were purchased'
    for (const { line, quantity, restock, location } of lines) {
      if (restock === 'LEGACY_RESTOCK') return 'Restock type is invalid'
      if (restock === 'RETURN' && quantity > line.sent) return 'Refund line items cannot return more items than were fulfilled'
      if (restock === 'CANCEL' && quantity > openOf(line)) return 'Refund line items cannot cancel more items than are unfulfilled'
      if (restock !== 'NO_RESTOCK' && location === null) return 'Location must be provided to restock items'
    }
    const shippingLeft = order.shipping - order.refunds.reduce((sum, one) => sum + one.shipping, 0)
    const shipping = asked?.fullRefund ? shippingLeft : asked?.amount ? cents(asked.amount) : 0
    if (shipping > shippingLeft) return 'Shipping refund cannot exceed the shipping amount that is available for refund'
    const ways: Wanted['transactions'] = []
    for (const one of transactions ?? []) {
      const payment = order.payments.find(({ id }) => one.parentId && id === numberIn(one.parentId, 'OrderTransaction'))
      const amount = cents(one.amount)
      if (one.kind !== 'REFUND') return 'Transactions kind must be refund'
      if (!payment || !TAKEN.includes(payment.kind) || payment.gateway !== one.gateway) return 'Transactions must have a parent that is a successful payment through the same gateway'
      if (amount <= 0) return 'Transactions amount must be greater than 0'
      const before = ways.filter((each) => each.payment === payment).reduce((sum, each) => sum + each.amount, 0)
      if (allowOverRefunding !== true && amount + before > freeOf(order, payment)) return `Refund amount cannot exceed the amount that is available for refund (${money(freeOf(order, payment))} ${order.currency})`
      ways.push({ payment, amount })
    }
    if (lines.length === 0 && shipping === 0 && ways.length === 0) return 'Refund must have at least one line item, shipping, or transaction'
    return { note: note ?? '', lines, shipping, transactions: ways }
  }

  // ── Calls ─────────────────────────────────────────────────────────────────────────────────

  const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8' }
  const NOT_SIGNED_IN: Answer = { status: 401, headers: JSON_TYPE, body: { errors: '[API] Invalid API key or access token (unrecognized login or wrong password)' } }
  function whoIs({ headers }: Pick<AppCall, 'headers'>): Who | null {
    const token = headers['x-shopify-access-token'] ?? ''
    const person = Object.keys(may).find((key) => shopifyToken(key) === token)
    if (person !== undefined) return ended.has(person) ? null : { person, scopes: may[person]! }
    const given = tokens.get(token)
    return given && given.until > time() && app.isInstalled ? { person: null, scopes: given.scopes } : null
  }
  /** https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/client-credentials-grant */
  async function atToken(call: AppCall): Promise<Answer> {
    const sent = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    const form = isRecord(sent) ? new Map(Object.entries(sent)) : await formOf(call)
    const no = (error: string, words: string): Answer => ({ status: 400, headers: JSON_TYPE, body: { error, error_description: words } })
    if (!form || form.get('grant_type') !== 'client_credentials') return no('unsupported_grant_type', 'The grant type is not known here.')
    if (form.get('client_id') !== DEV_SHOPIFY.clientId) return no('application_cannot_be_found', 'The application cannot be found.')
    if (form.get('client_secret') !== DEV_SHOPIFY.clientSecret) return no('invalid_client', 'The client secret is wrong.')
    if (!app.isInstalled) return no('app_not_installed', 'The app is not installed on this shop.')
    const token = idOf('shpat_', `shopify/token/${around.next()}`, 32)
    tokens.set(token, { until: time() + TOKEN_LASTS * 1_000, scopes: [...app.scopes] })
    return { status: 200, headers: JSON_TYPE, body: { access_token: token, scope: app.scopes.filter((scope) => !(scope.startsWith('read_') && app.scopes.includes(scope.replace('read_', 'write_') as Scope))).join(','), expires_in: TOKEN_LASTS } }
  }
  async function atGraph(call: AppCall): Promise<Answer> {
    const who = whoIs(call)
    if (!who) return NOT_SIGNED_IN
    const asked = jsonOf(call.body)
    const good = (body: unknown): Answer => ({ status: 200, headers: { ...JSON_TYPE, 'x-shopify-api-version': VERSION }, body })
    if (!isRecord(asked) || typeof asked.query !== 'string') return { status: 400, headers: JSON_TYPE, body: { errors: { query: 'Required parameter missing or invalid' } } }
    let document: DocumentNode
    try {
      document = parse(asked.query)
    } catch (error) {
      return good({ errors: [{ message: (error as Error).message, extensions: { code: 'GRAPHQL_PARSE_FAILED' } }] })
    }
    const problems = validate(shopSchema(), document)
    if (problems.length > 0) return good({ errors: problems.map(({ message, locations }) => ({ message, locations, extensions: { code: 'undefinedField' } })) })
    const variables = isRecord(asked.variables) ? asked.variables : {}
    const cost = pointsOf(document, variables)
    if (cost > MOST_POINTS) return good({ errors: [{ message: `Query cost is ${cost}, which exceeds the single query max cost limit (${MOST_POINTS}).`, extensions: { code: 'MAX_COST_EXCEEDED', cost, maxCost: MOST_POINTS, documentation: 'https://shopify.dev/api/usage/rate-limits' } }] })
    if (limits.take(`shopify/${who.person ?? 'app'}`, BUCKET, EACH_SECOND, cost) !== null) return good(throttled(cost))
    const place = new Asked(who, call.pageSize)
    const { data, errors } = await execute({ schema: shopSchema(), document, rootValue: { ...place.questions, ...place.orders }, variableValues: variables, typeResolver: () => 'Order' })
    // "the bucket is refunded the difference between the requested cost and the actual cost of the query"
    const actual = Math.min(cost, document.definitions.some((one) => one.kind === Kind.OPERATION_DEFINITION && one.operation === 'mutation') ? cost : objectsIn(data) - 1)
    limits.take(`shopify/${who.person ?? 'app'}`, BUCKET, EACH_SECOND, actual - cost)
    return good({ ...(data !== undefined && { data }), ...(errors && { errors: errors.map((error) => ({ ...error.toJSON(), extensions: { code: 'INVALID_VARIABLE', ...error.extensions } })) }), extensions: { cost: { requestedQueryCost: cost, actualQueryCost: actual, throttleStatus: { maximumAvailable: BUCKET, currentlyAvailable: BUCKET - actual, restoreRate: EACH_SECOND } } } })
  }
  const throttled = (cost: number) => ({ errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED', documentation: 'https://shopify.dev/api/usage/rate-limits' } }], extensions: { cost: { requestedQueryCost: cost, actualQueryCost: null, throttleStatus: { maximumAvailable: BUCKET, currentlyAvailable: 0, restoreRate: EACH_SECOND } } } })

  // ── Commands ──────────────────────────────────────────────────────────────────────────────

  const orderMeant = (input: Input): Order => {
    const name = textIn(input, 'order')
    const order = orders.find((one) => one.name === name || one.name === `#${name}`)
    if (!order) throw new BadCommand('order is one that is there, such as #1001')
    return order
  }
  const goodsMeant = (input: Input): Goods => {
    const one = goods.find(({ sku }) => sku === input.sku)
    if (!one) throw new BadCommand(`sku is one of ${goods.map(({ sku }) => sku).filter(Boolean).join(', ')}`)
    return one
  }
  const itemsIn = (value: unknown): Array<[string, number]> => {
    if (!isRecord(value) || Object.values(value).some((one) => typeof one !== 'number' || !Number.isInteger(one) || one < 1)) throw new BadCommand('items says how many of each: { "LAMP-1": 2 }')
    return Object.entries(value) as Array<[string, number]>
  }
  const newOrderIn = (input: Input, more: Partial<NewOrder> = {}): Order => newOrder({
    customer: input.customer === undefined ? 'kim' : customerKey(input.customer), items: input.items === undefined ? [['LAMP-1', 1]] : itemsIn(input.items), ...(input.by !== undefined && { by: listIn(input, 'by') }), ...(input.currency !== undefined && { currency: textIn(input, 'currency') }), ...(input.reserve === true && { reserved: true }),
    ...(input.sent === true && { sent: true }), ...(input.tags !== undefined && { tags: listIn(input, 'tags') }), ...(input.note !== undefined && { note: textIn(input, 'note') }), ...(typeof input.shipping === 'number' && { shipping: input.shipping }), ...more,
  })
  const customerKey = (value: unknown): string => (customerOf(value), String(value))

  reset()
  return {
    name: 'shopify',
    label: 'Shopify',
    hosts: [HOST],
    async handle(call) {
      if (call.path === '/admin/oauth/access_token' && call.method === 'POST') return atToken(call)
      const [, version] = /^\/admin\/api\/([^/]+)\/graphql\.json$/.exec(call.path) ?? []
      if (version === undefined || call.method !== 'POST') return { status: 404, headers: JSON_TYPE, body: { errors: 'Not Found' } }
      // a version that is over is answered by the oldest one that still holds, and this shop knows only one
      if (version !== VERSION) return { status: 404, headers: JSON_TYPE, body: { errors: 'Not Found' } }
      return atGraph(call)
    },
    failure(kind, call) {
      if (kind === 'limit_429') return { status: 200, headers: JSON_TYPE, body: throttled(100) }
      if (kind === 'error_500') return { status: 500, headers: JSON_TYPE, body: { errors: [{ message: 'Internal error. Looks like something went wrong on our end.\nRequest ID: made-up (include this in support requests).', extensions: { code: 'INTERNAL_SERVER_ERROR', requestId: 'made-up' } }] } }
      const token = call.headers['x-shopify-access-token'] ?? ''
      const person = Object.keys(may).find((key) => shopifyToken(key) === token)
      if (person !== undefined) ended.add(person)
      tokens.delete(token)
      return NOT_SIGNED_IN
    },
    state: () => structuredClone({
      orders: orders.map((order) => ({
        id: order.id, name: order.name, customer: order.customer, currency: order.currency, total: totalOf(order), paid: paidOf(order), financial: financialOf(order), sending: sendingOf(order), is_cancelled: order.cancelAt !== null, note: order.note, tags: order.tags, lines: order.lines.map(({ id, goods: { sku }, quantity, back, sent }) => ({ id, sku, quantity, back, sent })),
        payments: order.payments.map(({ id, kind, gateway, amount }) => ({ id, kind, gateway, amount })), refunds: order.refunds.map((refund) => ({ id: refund.id, note: refund.note, shipping: refund.shipping, lines: refund.lines.map(({ line, quantity, restock, location }) => ({ line: line.id, quantity, restock, location })), payments: refund.payments.map(({ gateway, amount, status, parent }) => ({ gateway, amount, status, parent })) })),
      })),
      goods: goods.map(({ id, item, sku, title, stock }) => ({ id, item, sku, title, stock: Object.fromEntries(stock) })), mails: mails.map(({ to, about }) => ({ to, about })), changes, may, app, webhook: hook.url,
    }),
    signIns: () => ({ shop: DEV_SHOPIFY.shop, app: { client_id: DEV_SHOPIFY.clientId, client_secret: DEV_SHOPIFY.clientSecret }, token: shopifyToken('adam'), api: `${around.at(HOST)}/admin/api/${VERSION}`, people: Object.fromEntries(Object.entries(may).map(([key, scopes]) => [key, { token: shopifyToken(key), scopes }])) }),
    guide: {
      follows: [`${DOCS}/api/admin-graphql/${VERSION}`, `${DOCS}/api/usage/access-scopes`, `${DOCS}/api/usage/search-syntax`, `${DOCS}/apps/build/apis/graphql-admin/rate-limits`, `${DOCS}/apps/build/apis/graphql-admin/implementing-idempotency`, `${DOCS}/apps/build/authentication-authorization/access-tokens/client-credentials-grant`, `${DOCS}/apps/build/webhooks/subscribe/https`, `${DOCS}/apps/build/orders-fulfillment/inventory-management-apps/manage-quantities-states`],
      read: '2026-12-29',
      notPlayed: ['how a customer orders and how the goods are sent: the commands order and send say that somebody has', 'discounts, duties, exchanges and returns with a parcel', 'store credit as the way of a refund', 'products that are made or changed', 'the words of a refused refund: the documents have only those about too many goods', 'what the search says about a wrong name of a field, beside giving everything', 'the REST Admin API'],
      refusals: [
        { what: 'A refund of more than what is left of a payment', answer: '200 with userErrors: "Refund amount cannot exceed the amount that is available for refund"', document: `${DOCS}/api/admin-graphql/${VERSION}/mutations/refundCreate` },
        { what: 'A refund of more goods than were bought, or a return of goods that were never sent', answer: '200 with userErrors', document: `${DOCS}/api/admin-rest/latest/resources/refund` },
        { what: 'A refund in another currency than the customer paid in, or without one when it is another one than that of the shop', answer: '200 with userErrors', document: `${DOCS}/api/admin-graphql/${VERSION}/input-objects/RefundInput` },
        { what: 'A refund or a change of the stock without a key', answer: '200 with errors: "The @idempotent directive is required"', document: `${DOCS}/api/usage/idempotent-requests` },
        { what: 'The same key with something else', answer: '200 with userErrors: IDEMPOTENCY_KEY_PARAMETER_MISMATCH', document: `${DOCS}/apps/build/apis/graphql-admin/implementing-idempotency` },
        { what: 'A change of the stock that names another number than the one that is there', answer: '200 with userErrors: CHANGE_FROM_QUANTITY_STALE', document: `${DOCS}/apps/build/orders-fulfillment/inventory-management-apps/manage-quantities-states` },
        { what: 'An order that is cancelled already', answer: '200 with orderCancelUserErrors', document: `${DOCS}/api/admin-graphql/${VERSION}/mutations/orderCancel` },
        { what: 'A field for which the app has no scope, or who has ordered without the access to protected customer data', answer: '200 with errors: ACCESS_DENIED', document: `${DOCS}/api/usage/access-scopes` },
        { what: 'An order that is older than 60 days, without read_all_orders', answer: '200 with order: null', document: `${DOCS}/api/usage/access-scopes#orders-permissions` },
        { what: 'A question that does not fit the schema', answer: '200 with errors', document: `${DOCS}/api/admin-graphql/${VERSION}` },
        { what: 'A question that costs more than 1,000 points', answer: '200 with errors: MAX_COST_EXCEEDED', document: `${DOCS}/apps/build/apis/graphql-admin/rate-limits` },
        { what: 'More than 2,000 points at once, or 100 in a second for longer', answer: '200 with errors: THROTTLED, and no Retry-After', document: `${DOCS}/api/admin-graphql/${VERSION}#status-and-error-codes` },
        { what: 'No token, or one that is over', answer: '401', document: `${DOCS}/api/admin-graphql/${VERSION}#authentication` },
        { what: 'A wrong name or secret of the app, or an app that is not installed', answer: '400 application_cannot_be_found, invalid_client, app_not_installed', document: `${DOCS}/apps/build/authentication-authorization/access-tokens/client-credentials-grant` },
      ],
    },
    commands: {
      app: {
        takes: `{ "request_url"?: "http://127.0.0.1:…", "secret"?: "…", "scopes"?: ["read_orders"], "sees_people"?: false, "installed"?: false }: where the events go, with which secret they are signed, and what the app of the company may do: ${SHOPIFY_SCOPES.join(', ')}`,
        run(input) {
          onlyFields(input, 'request_url', 'secret', 'scopes', 'sees_people', 'installed')
          if (input.request_url !== undefined) hook.url = input.request_url === '' ? '' : appAddress(input.request_url, 'request_url')
          if (input.secret !== undefined) hook.secret = textIn(input, 'secret')
          if (input.scopes !== undefined) app.scopes = scopesIn(input)
          if (typeof input.sees_people === 'boolean') app.seesPeople = input.sees_people
          if (typeof input.installed === 'boolean') app.isInstalled = input.installed
        },
      },
      order: {
        takes: '{ "customer"?: "kim", "items"?: { "LAMP-1": 1 }, "by"?: ["gift_card", "card", "bank"], "currency"?: "EUR" | "JPY" | "CHF", "shipping"?: 490, "reserve"?: true, "sent"?: true, "tags"?: ["vip"], "note"? }: a customer orders. Two ways of paying: the first one takes 20 euros',
        run(input) {
          onlyFields(input, 'customer', 'items', 'by', 'currency', 'shipping', 'reserve', 'sent', 'tags', 'note')
          const order = newOrderIn(input)
          tell('orders/create', orderSent(order))
          return { order: String(order.id), name: order.name, items: order.lines.map(({ id }) => String(id)) }
        },
      },
      refund: {
        takes: '{ "order": "#1001", "cents"?: 1000, "note"?: "…" }: a colleague refunds in Shopify, without goods',
        run(input) {
          onlyFields(input, 'order', 'cents', 'note')
          const order = orderMeant(input)
          const payment = order.payments.find((one) => TAKEN.includes(one.kind) && freeOf(order, one) > 0)
          if (!payment) throw new BadCommand('nothing is left of this order')
          const amount = typeof input.cents === 'number' ? input.cents : freeOf(order, payment)
          if (amount < 1 || amount > freeOf(order, payment)) throw new BadCommand('so much is not left')
          const refund = refunded(order, { note: maybeText(input, 'note') ?? '', lines: [], shipping: 0, transactions: [{ payment, amount }] })
          tell('refunds/create', refundSent(order, refund))
          return { refund: String(refund.id) }
        },
      },
      send: {
        takes: '{ "order": "#1004" }: the goods are sent',
        run(input) { onlyFields(input, 'order'); const order = orderMeant(input); for (const line of order.lines) { line.goods.stock.get(order.location)!.committed -= openOf(line); line.sent += openOf(line) } order.updatedAt = time() },
      },
      change: {
        takes: '{ "order": "#1001", "note"?: "…", "tags"?: ["vip"], "cancelled"?: true }: a colleague changes or cancels an order in Shopify',
        run(input) {
          onlyFields(input, 'order', 'note', 'tags', 'cancelled')
          const order = orderMeant(input)
          Object.assign(order, { ...(input.note !== undefined && { note: textIn(input, 'note') }), ...(input.tags !== undefined && { tags: listIn(input, 'tags') }), ...(input.cancelled === true && { cancelAt: time(), cancelReason: 'STAFF' }), updatedAt: time() })
          tell(input.cancelled === true ? 'orders/cancelled' : 'orders/updated', orderSent(order))
        },
      },
      sell: {
        takes: '{ "sku": "LAMP-1", "quantity"?: 1, "location"?: "7001" }: the shop sells some of them, or gets new ones with a quantity below zero',
        run(input) { onlyFields(input, 'sku', 'quantity', 'location'); const there = goodsMeant(input).stock.get(Number(input.location ?? 7001)); if (!there) throw new BadCommand('location is 7001 or 7002'); there.available -= typeof input.quantity === 'number' ? input.quantity : 1 },
      },
      product: {
        takes: '{ "title": "A new lamp", "quantity"?: 5 }: a colleague makes a product whose stock is counted',
        run(input) {
          onlyFields(input, 'title', 'quantity')
          newGoods(textIn(input, 'title'), null, `NEW-${goods.length + 1}`, 1_000, [Number(input.quantity ?? 5), 0])
        },
      },
      bank: {
        takes: '{ "does": "answers" | "is_slow" | "refuses" }: what happens with the next refunds to a card. With "answers", those that wait are done',
        run(input) {
          onlyFields(input, 'does')
          const does = textIn(input, 'does')
          if (does !== 'answers' && does !== 'is_slow' && does !== 'refuses') throw new BadCommand('does is answers, is_slow or refuses')
          bank = does
          if (does !== 'is_slow') for (const payment of orders.flatMap(refundsOf)) if (payment.status === 'PENDING') payment.status = does === 'answers' ? 'SUCCESS' : 'FAILURE'
        },
      },
      location: {
        takes: '{ "location": "7002", "open": false }: a colleague closes a location, or opens it again',
        run(input) { onlyFields(input, 'location', 'open'); const id = Number(input.location); if (!LOCATIONS.some((one) => one.id === id)) throw new BadCommand('location is 7001 or 7002'); if (input.open === false) closed.add(id); else closed.delete(id) },
      },
      jobs: { takes: '{ "seconds": 20 }: so long Shopify needs until an order is cancelled', run(input) { onlyFields(input, 'seconds'); jobsTake = Number(input.seconds ?? 0) * 1_000 } },
      search: { takes: '{ "behind": 60 }: so many seconds the search does not know a new order', run(input) { onlyFields(input, 'behind'); searchBehind = Number(input.behind ?? 0) * 1_000 } },
      may: {
        takes: `{ "person": "eddie", "scopes": ["read_orders"] }: what the token of this person may do: ${SHOPIFY_SCOPES.join(', ')}`,
        run(input) { onlyFields(input, 'person', 'scopes'); may[personOf(input.person).key] = scopesIn(input) },
      },
      revoke: { takes: '{ "person": "adam" }: the token of this person is taken back', run(input) { onlyFields(input, 'person'); ended.add(personOf(input.person).key) } },
    },
    messages: () => mails.map(({ to, about, at }) => ({ at: new Date(at).toISOString(), from: 'Acme Outdoor', place: `mail to ${to}`, text: about })),
    begin(start) {
      if (!isRecord(start) || Object.keys(start).join() !== 'orders' || !Array.isArray(start.orders) || start.orders.some((one) => !isRecord(one))) throw new BadCommand('shopify begins with { "orders": [{ "customer": "kim", "items": { "LAMP-1": 2 }, "tags": ["vip"] }] }')
      orders = []
      for (const one of start.orders as Input[]) {
        onlyFields(one, 'customer', 'items', 'by', 'currency', 'shipping', 'reserve', 'sent', 'tags', 'note')
        newOrderIn(one, { at: time() - HOUR })
      }
    },
    reset,
  }

  function scopesIn(input: Input): Scope[] {
    const all = listIn(input, 'scopes')
    if (all.some((one) => !SHOPIFY_SCOPES.includes(one as Scope))) throw new BadCommand(`scopes is a list of ${SHOPIFY_SCOPES.join(', ')}`)
    return all as Scope[]
  }
}

export const shopifySignature = (secret: string, body: string): string => createHmac('sha256', secret).update(body).digest('base64')
