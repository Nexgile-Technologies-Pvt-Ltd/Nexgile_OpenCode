/**
 * Shopify: orders, refunds and stock of one shop, over the GraphQL Admin API.
 *
 * - Orders and refunds: https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Order and …/mutations/refundCreate
 * - How long a key holds: https://shopify.dev/docs/apps/build/apis/graphql-admin/implementing-idempotency. 24 hours, and then the same key does it again
 * - The search: https://shopify.dev/docs/api/usage/search-syntax
 *
 * Four rules for refunds:
 *
 * - The order is read right before. Nothing goes out that is more than what is left, or in another currency than the one that the customer paid in.
 * - Shopify counts a refund only when its bank has answered. Until then it would let the same money go twice in its own sum, so every refund that is still
 *   on its way counts here.
 * - Our key stands at the end of the note of the refund. So a refund whose answer was lost is found again after days, when Shopify has forgotten the key.
 * - "allowOverRefunding" is never set, so Shopify refuses the second one of two that come in the same moment.
 *
 * The stock changes with every sale. A change names the number that it was read with, and when somebody was faster it is read again.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, NotDone } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { each, instant, refusalIn, timeIn } from './asking.ts'
import type { ChoicesOf } from './choices.ts'
import { inAnswer, isText, textOrNull, versionOf } from './common.ts'
import type { AppFunction, FunctionParts } from './index.ts'
import { amountFrom, amountOf, currencyOf, fromCoins, inCoins, quantityFrom } from './money.ts'

type Asks = Pick<FunctionParts, 'ask'>

// ── Asking ────────────────────────────────────────────────────────────────────

const GRAPH = { method: 'POST', path: '/graphql.json', body: { query: '${input.query}', variables: '${input.variables}' } } as const
const partOf = (one: Json | undefined, ...steps: string[]): Json => steps.reduce<Json>((at, step) => (isObject(at) ? (at[step] ?? null) : null), one ?? null)
const list = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? (value as JsonObject[]) : [])
const nodesIn = (value: Json | undefined): JsonObject[] => list(partOf(value, 'nodes'))

async function graph({ ask }: Asks, query: string, variables: JsonObject = {}): Promise<JsonObject> {
  return dataOf((await ask(GRAPH, { query, variables }, { prepares: true, mayRepeat: true })).value)
}
function dataOf(value: Json | undefined): JsonObject {
  const data = partOf(value, 'data')
  if (!isObject(data)) throw new TypeError('Shopify gave no answer to the question.')
  return data
}
/** Shopify is not done with the same call, or does not know what became of it. With the same key it says so later. */
const NOT_OVER = new Set(['IDEMPOTENCY_CONCURRENT_REQUEST', 'SERVICE_UNAVAILABLE', 'ADJUST_QUANTITIES_FAILED', 'INTERNAL_ERROR'])
interface Refusal { code: string | null; words: string }
/** What stands in "userErrors". Some of them have no code, and then only the words tell that the first call is still at work. */
function refusalsIn(done: Json | undefined, name = 'userErrors'): Refusal | null {
  const errors = list(partOf(done, name))
  if (errors.length === 0) return null
  const code = errors.map((one) => one.code).find(isText) ?? null
  const words = startOf(errors.map(({ message }) => String(message)).join(' '), 500)
  if ((code !== null && NOT_OVER.has(code)) || (code === null && /idempoten\w*.*(progress|concurrent)/i.test(words))) throw new TypeError('Shopify is still busy with the same call.')
  return { code, words }
}
/** One change. What Shopify refuses stands in an answer that is good. */
async function change({ ask }: Asks, query: string, variables: JsonObject): Promise<JsonObject> {
  return dataOf((await ask(GRAPH, { query, variables })).value)
}

/**
 * One question may cost 1,000 points: one for each object, times the entries of the lists around it (https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits).
 * So a page is short, and nothing with a list in it is asked for in a list.
 */
const [PAGE, MOST_PAGES] = [50, 100]
/** Two lists of an order have no pages. One that is full can go on, and then nobody can say what is left. */
const [MOST_PAYMENTS, MOST_REFUNDS] = [100, 250]
const PAGE_INFO = 'pageInfo { hasNextPage endCursor }'
/** `ask` gives the page behind this cursor. */
async function pagesOf(ask: (after: Json) => Promise<Json>, most: number, isWanted: (row: JsonObject) => boolean = () => true): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  let after: Json = null
  for (let page = 1; ; page++) {
    const answer = await ask(after)
    if (!Array.isArray(partOf(answer, 'nodes'))) throw new TypeError('no list')
    all.push(...nodesIn(answer).filter(isWanted))
    const next = partOf(answer, 'pageInfo', 'hasNextPage') === true ? partOf(answer, 'pageInfo', 'endCursor') : null
    if (next === null || next === after || all.length >= most || page === MOST_PAGES) return all.slice(0, most)
    after = next
  }
}

/** `gid://shopify/Order/5412`: everybody knows the number at its end, which stands in the address of its page too. */
const keyOf = (id: Json | undefined): string => {
  const [, key] = /^gid:\/\/shopify\/\w+\/(\d+)/.exec(String(id)) ?? []
  if (key === undefined) throw new TypeError('no record')
  return key
}
function idIn(value: Json | undefined, name: string, kind: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!/^\d{1,20}$/.test(text)) throw new BadInput(`"${name}" has to be the number that Shopify has given, such as "5412345678901"${kind === 'Order' ? '. The number that a customer knows, such as "#1001", is found with "Find orders"' : ''}.`)
  return `gid://shopify/${kind}/${text}`
}
const textOf = (value: Json | undefined): string | null => (isText(value) ? value : null)
const time = (value: Json | undefined): string => {
  const at = Date.parse(String(value))
  if (Number.isNaN(at)) throw new TypeError('no record')
  return instant(at)
}

// ── The search ────────────────────────────────────────────────────────────────

const quoted = (value: string): string => `"${value.trim().replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
const term = (name: string, value: Json | undefined): string[] => (isText(value) ? [`${name}:${quoted(value)}`] : [])
const within = (field: string, from: Json | undefined, to: Json | undefined): string[] => [
  ...(isText(from) ? [`${field}:>='${instant(timeIn(from, 'madeFrom'))}'`] : []), ...(isText(to) ? [`${field}:<'${instant(timeIn(to, 'madeTo'))}'`] : []),
]

// ── Amounts ───────────────────────────────────────────────────────────────────

/** More places than any currency has, so that every amount is a whole number here. */
const PLACES = 4
const coinsOf = (amount: Json | undefined): bigint => {
  const known = quantityFrom(amount)
  if (known === null) throw new TypeError('no amount')
  return inCoins(known, PLACES)
}
const amountIn = (coins: bigint, currency: string): string => amountFrom(fromCoins(coins, PLACES), currency)!
const least = (one: bigint, other: bigint): bigint => (one < other ? one : other)
/** What the customer sees, in their currency. */
const THEIRS = '{ presentmentMoney { amount } }'
const theirs = (bag: Json | undefined): bigint => coinsOf(partOf(bag, 'presentmentMoney', 'amount'))

// ── Orders ────────────────────────────────────────────────────────────────────

const PAYMENT: Readonly<Record<string, string>> = { AUTHORIZED: 'authorized', PAID: 'paid', PARTIALLY_PAID: 'partly_paid', PARTIALLY_REFUNDED: 'partly_refunded', PENDING: 'pending', REFUNDED: 'refunded', VOIDED: 'voided', EXPIRED: 'expired' }
const SENDING: Readonly<Record<string, string>> = {
  FULFILLED: 'sent', PARTIALLY_FULFILLED: 'partly_sent', UNFULFILLED: 'not_sent', OPEN: 'not_sent', RESTOCKED: 'not_sent', IN_PROGRESS: 'in_progress', PENDING_FULFILLMENT: 'in_progress', ON_HOLD: 'on_hold', SCHEDULED: 'scheduled', REQUEST_DECLINED: 'declined', FULFILLMENT_NOT_REQUIRED: 'not_needed',
}
/** The words of the search are other ones than those of the answer. */
const ASKED_PAYMENT = Object.fromEntries(Object.entries(PAYMENT).map(([theirs, ours]) => [ours, theirs.toLowerCase()]))
const ASKED_SENDING: Readonly<Record<string, string>> = { sent: 'fulfilled', partly_sent: 'partial', not_sent: 'unfulfilled', on_hold: 'on_hold', scheduled: 'scheduled', declined: 'request_declined' }

const ORDER = `id name createdAt cancelledAt presentmentCurrencyCode currencyCode displayFinancialStatus displayFulfillmentStatus note tags test poNumber totalPriceSet { presentmentMoney { amount } shopMoney { amount } } totalReceivedSet ${THEIRS} totalRefundedSet ${THEIRS}`
const WHO = 'email phone customer { id displayName }'
const WHERE = 'shippingAddress { name company address1 address2 zip city province countryCodeV2 }'

/** "This app is not approved to access the Customer object", or "Required access: `read_customers` access scope". */
const isAboutPeople = (error: unknown): boolean => refusalIn(error) === 'not_allowed' && /customer|approved/i.test((error as Error).message)
/** An app sees who has ordered only when it may. Without it, everything else of the order is still there. */
async function withPeople<T>({ note }: Pick<FunctionParts, 'note'>, fields: string, ask: (fields: string) => Promise<T>): Promise<T> {
  try {
    return await ask(fields)
  } catch (error) {
    if (!isAboutPeople(error) || fields === '') throw error
    const found = await ask('')
    note('Shopify does not show this app who has ordered. An administrator allows it with the right "read_customers" and with the access to protected customer data.')
    return found
  }
}

const pageOf = ({ settings }: Pick<FunctionParts, 'settings'>, order: string): string => `https://${settings.shop}.myshopify.com/admin/orders/${order}`
function orderFrom(parts: Pick<FunctionParts, 'settings'>, row: JsonObject): JsonObject {
  const [order, currency, shopCurrency] = [keyOf(row.id), String(inAnswer(row.presentmentCurrencyCode, 'the currency of the order')), String(inAnswer(row.currencyCode, 'the currency of the shop'))]
  return {
    order, name: row.name!, madeAt: time(row.createdAt), currency, total: amountIn(theirs(row.totalPriceSet), currency), paid: amountIn(theirs(row.totalReceivedSet), currency), refunded: amountIn(theirs(row.totalRefundedSet), currency),
    shopCurrency, shopTotal: amountIn(coinsOf(partOf(row.totalPriceSet, 'shopMoney', 'amount')), shopCurrency), payment: PAYMENT[String(row.displayFinancialStatus)] ?? null, sending: SENDING[String(row.displayFulfillmentStatus)] ?? 'not_sent',
    isCancelled: row.cancelledAt !== null, cancelledAt: row.cancelledAt === null ? null : time(row.cancelledAt), customer: isObject(row.customer) ? keyOf(row.customer.id) : null, customerName: textOf(partOf(row.customer, 'displayName')), mail: textOf(row.email), phone: textOf(row.phone),
    note: textOf(row.note), tags: (row.tags as string[]).toSorted(), purchaseOrder: textOf(row.poNumber), isTest: row.test === true, url: pageOf(parts, order),
  }
}
const ADDRESS = { recipient: 'name', company: 'company', street: 'address1', street2: 'address2', postalCode: 'zip', city: 'city', region: 'province', country: 'countryCodeV2' } as const

const ordersLike = (parts: FunctionParts, terms: readonly string[], most: number, { fields = ORDER, sort = 'CREATED_AT', size = PAGE, isWanted }: { fields?: string; sort?: string; size?: number; isWanted?: (row: JsonObject) => boolean } = {}): Promise<JsonObject[]> =>
  withPeople(parts, fields === ORDER ? WHO : '', (who) =>
    pagesOf(async (after) => (await graph(parts, `query ($search: String, $after: String, $first: Int) { orders(query: $search, after: $after, first: $first, sortKey: ${sort}, reverse: true) { nodes { ${fields} ${who} } ${PAGE_INFO} } }`, { search: terms.join(' '), after, first: isWanted ? size : Math.min(size, most) })).orders!, most, isWanted))

const findOrders: AppFunction = async (parts) => {
  const { input, limit } = parts
  const name = isText(input.name) ? input.name.trim().replace(/^#/, '').toLowerCase() : null
  const mail = isText(input.mail) ? input.mail.trim().toLowerCase() : null
  const terms = [
    ...term('name', name ?? undefined), ...term('email', mail ?? undefined), ...(isText(input.customer) ? [`customer_id:${keyOf(idIn(input.customer, 'customer', 'Customer'))}`] : []), ...(isText(input.payment) ? [`financial_status:${ASKED_PAYMENT[input.payment]}`] : []),
    ...(isText(input.sending) ? [`fulfillment_status:${ASKED_SENDING[input.sending]}`] : []), ...term('tag', input.tag), ...term('sku', input.sku), ...(typeof input.isCancelled === 'boolean' ? [`${input.isCancelled ? '' : '-'}status:cancelled`] : []),
    ...within('created_at', input.madeFrom, input.madeTo), ...(isText(input.words) ? [quoted(input.words)] : []),
  ]
  // the search finds what only begins like it too
  const isWanted = name === null && mail === null ? undefined : (row: JsonObject) => (name === null || String(row.name).replace(/^#/, '').toLowerCase() === name) && (mail === null || !isText(row.email) || row.email.toLowerCase() === mail)
  return { orders: (await ordersLike(parts, terms, limit + 1, { isWanted })).map((row) => orderFrom(parts, row)) }
}

/** The payments of an order that took money, with what is left of each. */
interface Way { id: string | null; parent: string | null; gateway: string | null; title: string; isByHand: boolean; left: bigint }
interface Money { ways: Way[]; paid: bigint; back: bigint; left: bigint; isWhole: boolean }
const TAKEN = new Set(['SALE', 'CAPTURE'])
/** A refund counts from the moment in which it was made, until the bank has refused it. */
const IS_OVER = new Set(['FAILURE', 'ERROR'])
const TRANSACTION = `id kind status gateway formattedGateway manualPaymentGateway amountSet ${THEIRS} parentTransaction { id }`
function moneyOf(row: JsonObject): Money {
  const all = list(row.transactions)
  const ways = all.filter(({ kind, status }) => TAKEN.has(String(kind)) && status === 'SUCCESS').map((one): Way => ({ id: textOrNull(one.id), parent: textOf(partOf(one.parentTransaction, 'id')), gateway: textOrNull(one.gateway), title: textOf(one.formattedGateway) ?? String(one.gateway), isByHand: one.manualPaymentGateway === true, left: theirs(one.amountSet) }))
  const paid = ways.reduce((sum, { left }) => sum + left, 0n)
  for (const one of all.filter(({ kind, status }) => (kind === 'REFUND' && !IS_OVER.has(String(status))) || (kind === 'CHANGE' && status === 'SUCCESS'))) {
    const parent = textOf(partOf(one.parentTransaction, 'id'))
    const nearest = (way: Way): number => (parent !== null && (way.id === parent || way.parent === parent) ? 0 : way.gateway === one.gateway ? 1 : 2)
    let rest = theirs(one.amountSet)
    for (const way of ways.toSorted((a, b) => nearest(a) - nearest(b))) {
      const part = least(way.left, rest)
      way.left -= part
      rest -= part
    }
  }
  const own = ways.reduce((sum, { left }) => sum + left, 0n)
  const theirMost = isObject(row.suggestedRefund) ? theirs(row.suggestedRefund.maximumRefundableSet) : own
  return { ways, paid, back: paid - own, left: least(own, theirMost < 0n ? 0n : theirMost), isWhole: all.length < MOST_PAYMENTS }
}

const ITEM = `id title variantTitle sku quantity refundableQuantity unfulfilledQuantity variant { id } discountedUnitPriceSet ${THEIRS} discountedTotalSet ${THEIRS}`
interface Whole { row: JsonObject; shown: JsonObject; money: Money; items: JsonObject[]; currency: string }
const noOrder = (id: string): BadInput => new BadInput(`Shopify shows no order ${keyOf(id)}. One that is older than 60 days needs the right "read_all_orders" too.`)
/** Everything that a step can rest on. Its version is made from it, because Shopify has none. */
async function wholeOrder(parts: FunctionParts, id: string): Promise<Whole> {
  const row = await withPeople(parts, `${WHO} ${WHERE}`, async (who) => (await graph(parts, `query ($id: ID!) { order(id: $id) { ${ORDER} ${who} transactions(first: ${MOST_PAYMENTS}) { ${TRANSACTION} } suggestedRefund { maximumRefundableSet ${THEIRS} } } }`, { id })).order!)
  if (!isObject(row)) throw noOrder(id)
  const items = await pagesOf(async (after) => partOf((await graph(parts, `query ($id: ID!, $after: String) { order(id: $id) { lineItems(first: ${PAGE}, after: $after) { nodes { ${ITEM} } ${PAGE_INFO} } } }`, { id, after })).order, 'lineItems'), 1_000)
  const money = moneyOf(row)
  const order = orderFrom(parts, row)
  const currency = String(order.currency)
  const address = isObject(row.shippingAddress) ? row.shippingAddress : {}
  const shown = {
    ...order, paid: amountIn(money.paid, currency), refunded: amountIn(money.back, currency), left: amountIn(money.left, currency), ...Object.fromEntries(Object.entries(ADDRESS).map(([ours, name]) => [ours, textOf(address[name])])),
    paidWith: [...new Set(money.ways.map(({ title }) => title))],
    items: items.map((one) => ({ item: keyOf(one.id), variant: isObject(one.variant) ? keyOf(one.variant.id) : null, title: [one.title, one.variantTitle].filter(isText).join(', '), sku: textOf(one.sku), quantity: one.quantity!, left: one.refundableQuantity!, notSent: one.unfulfilledQuantity!, price: amountIn(theirs(one.discountedUnitPriceSet), currency), total: amountIn(theirs(one.discountedTotalSet), currency) })),
  }
  return { row, shown, money, items, currency }
}
const orderId = (input: JsonObject): string => idIn(input.order, 'order', 'Order')
const readOrder: AppFunction = async (parts) => {
  const { shown } = await wholeOrder(parts, orderId(parts.input))
  return { ...shown, version: await versionOf(shown) }
}
async function held({ run }: Pick<FunctionParts, 'run'>, shown: JsonObject): Promise<void> {
  if (isText(run.version ?? undefined) && run.version !== (await versionOf(shown))) throw new ChangedThere('Somebody has changed this order in Shopify since it was read. Read it again.')
}

const tagsIn = (value: Json | undefined, name: string): string[] => {
  const all = (Array.isArray(value) ? (value as string[]) : []).map((one) => one.trim()).filter((one) => one !== '')
  if (all.some((one) => one.includes(','))) throw new BadInput(`Shopify takes no comma in a tag. Write one tag in each entry of "${name}".`)
  return all
}
const hasTag = (tags: Json | undefined, tag: string): boolean => (tags as string[]).some((one) => one.toLowerCase() === tag.toLowerCase())
const changeOrder: AppFunction = async (parts) => {
  const { input } = parts
  const id = orderId(input)
  const [add, remove] = [tagsIn(input.addTags, 'addTags'), tagsIn(input.removeTags, 'removeTags')]
  if (input.note === undefined && add.length + remove.length === 0) throw new BadInput('Say what is to be changed.')
  if (add.some((tag) => hasTag(remove, tag))) throw new BadInput('The same tag stands in "addTags" and in "removeTags".')
  await held(parts, (await wholeOrder(parts, id)).shown)
  // each of them changes only what it names, so a tag that a colleague adds in the same moment stays
  const steps = [
    ...(input.note === undefined ? [] : [['$note: String', 'noted: orderUpdate(input: { id: $id, note: $note })']]), ...(add.length === 0 ? [] : [['$add: [String!]!', 'added: tagsAdd(id: $id, tags: $add)']]), ...(remove.length === 0 ? [] : [['$remove: [String!]!', 'removed: tagsRemove(id: $id, tags: $remove)']]),
  ]
  const done = await change(parts, `mutation ($id: ID!, ${steps.map(([variable]) => variable).join(', ')}) { ${steps.map(([, step]) => `${step} { userErrors { field message } }`).join(' ')} }`, { id, ...(input.note !== undefined && { note: input.note ?? '' }), ...(add.length > 0 && { add }), ...(remove.length > 0 && { remove }) })
  const refused = Object.values(done).map((one) => refusalsIn(one)).find((one) => one !== null)
  if (refused) throw new NotDone(refused.words)
  return { order: keyOf(id) }
}
const orderChanged: AppFunction = async (parts) => {
  const { input } = parts
  const id = orderId(input)
  const { order } = await graph(parts, 'query ($id: ID!) { order(id: $id) { note tags } }', { id })
  if (!isObject(order)) return { found: [] }
  const isSame = (input.note === undefined || (textOf(order.note) ?? '') === (textOf(input.note) ?? '')) && tagsIn(input.addTags, 'addTags').every((tag) => hasTag(order.tags, tag)) && !tagsIn(input.removeTags, 'removeTags').some((tag) => hasTag(order.tags, tag))
  return { found: isSame ? [{ order: keyOf(id) }] : [] }
}

const isCancelledNow = async (parts: Asks, id: string): Promise<boolean> => {
  const { order } = await graph(parts, 'query ($id: ID!) { order(id: $id) { cancelledAt } }', { id })
  return isText(partOf(order, 'cancelledAt'))
}
const cancelOrder: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const id = orderId(input)
  const { shown } = await wholeOrder(parts, id)
  if (shown.isCancelled) {
    // Shopify cancels behind our back, so the first call can have done it although nobody saw it yet
    if (known !== null) return { order: shown.order!, isDone: true }
    throw new BadInput(`The order ${String(shown.name)} is cancelled already, since ${String(shown.cancelledAt)}.`)
  }
  if (known === null) {
    await held(parts, shown)
    await writeDown({ asked: true })
  }
  const { done } = await change(parts, 'mutation ($id: ID!, $reason: OrderCancelReason!, $restock: Boolean!, $notify: Boolean, $note: String) { done: orderCancel(orderId: $id, reason: $reason, restock: $restock, notifyCustomer: $notify, staffNote: $note, refundMethod: { originalPaymentMethodsRefund: false }) { job { id done } orderCancelUserErrors { code field message } } }', {
    id, reason: String(input.reason).toUpperCase(), restock: input.restock === true, notify: input.notify === true, note: textOf(input.note),
  })
  const refused = refusalsIn(done, 'orderCancelUserErrors')
  if (refused) {
    if (known !== null && (await isCancelledNow(parts, id))) return { order: shown.order!, isDone: true }
    throw new NotDone(refused.words)
  }
  return { order: shown.order!, isDone: await isCancelledNow(parts, id) }
}
const orderCancelled: AppFunction = async (parts) => {
  const id = orderId(parts.input)
  return { found: (await isCancelledNow(parts, id)) ? [{ order: keyOf(id), isDone: true }] : [] }
}

// ── Refunds ───────────────────────────────────────────────────────────────────

/** Our key at the end of the note. Nobody but the people of the shop sees it. */
const MARK = /(?<!\s)\s*\[nexgile_key ([0-9a-f-]{36})\]\s*$/
const isMadeWith = ({ run }: Pick<FunctionParts, 'run'>, row: JsonObject): boolean => MARK.exec(String(row.note ?? ''))?.[1] === run.uuid
const REFUND = `id createdAt note transactions(first: 20) { nodes { status amountSet { presentmentMoney { amount currencyCode } } manualPaymentGateway } } refundLineItems(first: 50) { nodes { quantity restockType lineItem { id title sku } } }`
const STOCK: Readonly<Record<string, string>> = { NO_RESTOCK: 'unchanged', RETURN: 'returned', CANCEL: 'not_sent', LEGACY_RESTOCK: 'returned' }

interface Paid { amount: bigint; failed: bigint; byHand: bigint; state: string }
function paidWith(refund: JsonObject): Paid {
  const all = nodesIn(refund.transactions)
  const sum = (rows: JsonObject[]): bigint => rows.reduce((all, row) => all + theirs(row.amountSet), 0n)
  const failed = all.filter(({ status }) => IS_OVER.has(String(status)))
  const good = all.filter((one) => !failed.includes(one))
  // only written down: Shopify says that it went well, and moves no money
  const byHand = sum(good.filter((one) => one.manualPaymentGateway === true))
  return { amount: sum(all), failed: sum(failed), byHand, state: failed.length > 0 ? (good.length === 0 ? 'failed' : 'partly_failed') : all.length > 0 && all.every(({ status }) => status === 'SUCCESS') ? 'done' : all.length === 0 ? 'no_money' : 'pending' }
}
function refundFrom(row: JsonObject, order: JsonObject): JsonObject {
  const currency = String(inAnswer(order.presentmentCurrencyCode, 'the currency of the order'))
  const { amount, failed, byHand, state } = paidWith(row)
  return {
    refund: keyOf(row.id), order: keyOf(order.id), orderName: order.name!, currency, amount: amountIn(amount - failed, currency), byHand: amountIn(byHand, currency), state, note: textOf(String(row.note ?? '').replace(MARK, '')),
    items: nodesIn(row.refundLineItems).map((one) => ({ item: keyOf(partOf(one.lineItem, 'id')), title: textOrNull(partOf(one.lineItem, 'title')), sku: textOf(partOf(one.lineItem, 'sku')), quantity: one.quantity!, stock: STOCK[String(one.restockType)] ?? 'unchanged' })), madeAt: time(row.createdAt),
  }
}
const newestFirst = (rows: JsonObject[]): JsonObject[] => rows.toSorted((a, b) => Date.parse(String(b.createdAt)) - Date.parse(String(a.createdAt)) || Number(BigInt(keyOf(b.id)) - BigInt(keyOf(a.id))))
/** The refunds of an order, the newest first, with nothing but when they were made and their notes. */
async function headsOf(parts: Asks, id: string): Promise<JsonObject[]> {
  const { order } = await graph(parts, `query ($id: ID!) { order(id: $id) { refunds(first: ${MOST_REFUNDS}) { id createdAt note } } }`, { id })
  if (!isObject(order)) throw noOrder(id)
  return newestFirst(list(order.refunds))
}
async function refundOf(parts: Asks, id: Json | undefined): Promise<JsonObject> {
  const { refund } = await graph(parts, `query ($id: ID!) { refund(id: $id) { ${REFUND} order { id name presentmentCurrencyCode } } }`, { id: id! })
  if (!isObject(refund) || !isObject(refund.order)) throw new BadInput(`Shopify shows no refund ${keyOf(id)}.`)
  return refund
}
const asEntry = (row: JsonObject): JsonObject => refundFrom(row, row.order as JsonObject)
const findRefunds: AppFunction = async (parts) => ({ refunds: (await each((await headsOf(parts, orderId(parts.input))).slice(0, parts.limit + 1), ({ id }) => refundOf(parts, id))).map(asEntry) })
const readRefund: AppFunction = async (parts) => asEntry(await refundOf(parts, idIn(parts.input.refund, 'refund', 'Refund')))

interface Row { item: string; quantity: number; stock?: string }
const RESTOCK: Readonly<Record<string, string>> = { unchanged: 'NO_RESTOCK', returned: 'RETURN', not_sent: 'CANCEL' }
/** The items of a refund as Shopify takes them, when there are so many of each. */
function itemsOf(input: JsonObject, { items }: Pick<Whole, 'items'>): JsonObject[] {
  const rows = (Array.isArray(input.items) ? (input.items as unknown as Row[]) : []).map((row) => ({ ...row, id: idIn(row.item, 'item', 'LineItem') }))
  const asked = new Map<string, number>()
  for (const { id, quantity } of rows) asked.set(id, (asked.get(id) ?? 0) + quantity)
  for (const [id, quantity] of asked) {
    const there = items.find((one) => one.id === id)
    if (!there) throw new BadInput(`There is no item ${keyOf(id)} in this order. "Read an order" names its items.`)
    if (quantity > (there.refundableQuantity as number)) throw new BadInput(`Only ${String(there.refundableQuantity)} of "${String(there.title)}" can still be given back, and ${quantity} are asked for.`)
  }
  const location = isText(input.location) ? idIn(input.location, 'location', 'Location') : null
  return rows.map(({ id, quantity, stock = 'unchanged' }) => ({ lineItemId: id, quantity, restockType: RESTOCK[stock]!, ...(location !== null && stock !== 'unchanged' && { locationId: location }) }))
}
const SUGGESTED = `amountSet ${THEIRS} maximumRefundableSet ${THEIRS} totalTaxSet ${THEIRS} shipping { amountSet ${THEIRS} maximumRefundableSet ${THEIRS} } refundLineItems { quantity restockType location { id } lineItem { id title } subtotalSet ${THEIRS} totalTaxSet ${THEIRS} }`
async function suggested(parts: Asks, id: string, items: JsonObject[], shipping: string | null, isAll = false): Promise<JsonObject> {
  const { order } = await graph(parts, `query ($id: ID!, $items: [RefundLineItemInput!], $shipping: Money, $all: Boolean) { order(id: $id) { suggestedRefund(refundLineItems: $items, shippingAmount: $shipping, refundShipping: $all, suggestFullRefund: $all) { ${SUGGESTED} } } }`, { id, items, shipping, all: isAll })
  const found = partOf(order, 'suggestedRefund')
  if (!isObject(found)) throw new BadInput('Shopify cannot work out a refund for this order.')
  return found
}
/** Shopify changes what does not fit, such as goods that come back and were never sent. Here nobody guesses. */
function asSuggested(items: JsonObject[], found: JsonObject): JsonObject[] {
  const rows = list(found.refundLineItems)
  return items.map((item) => {
    if (item.restockType === 'NO_RESTOCK') return item
    const row = rows.find((one) => partOf(one.lineItem, 'id') === item.lineItemId && one.restockType === item.restockType && one.quantity === item.quantity)
    if (!row) throw new BadInput(item.restockType === 'RETURN' ? `Shopify does not know that ${String(item.quantity)} of the item ${keyOf(item.lineItemId)} were sent, so they cannot come back. Write "not_sent" for goods that never left.` : `${String(item.quantity)} of the item ${keyOf(item.lineItemId)} were sent already. Write "returned" when they are back.`)
    const location = item.locationId ?? partOf(row.location, 'id')
    if (location === null) throw new BadInput(`Shopify does not know where the item ${keyOf(item.lineItemId)} goes back to. Say the "location".`)
    return { ...item, locationId: location }
  })
}
function shippingOf(input: JsonObject, currency: string): string | null {
  if (!isText(input.shipping)) return null
  const shipping = amountOf(input.shipping, currency, 'shipping')
  if (coinsOf(shipping) < 0n) throw new BadInput('"shipping" cannot be below zero.')
  return shipping
}

const workOutRefund: AppFunction = async (parts) => {
  const { input } = parts
  const id = orderId(input)
  const whole = await wholeOrder(parts, id)
  const { currency, money } = whole
  const [items, shipping] = [itemsOf(input, whole), shippingOf(input, currency)]
  const isAll = items.length === 0 && shipping === null
  const found = await suggested(parts, id, items, shipping, isAll)
  asSuggested(items, found)
  const amount = least(theirs(found.amountSet), money.left)
  if (theirs(found.amountSet) > money.left) parts.note('This is what is left of the payments. For these goods alone, Shopify would give back more.')
  const [there, most] = [theirs(partOf(found.shipping, 'amountSet')), theirs(partOf(found.shipping, 'maximumRefundableSet'))]
  if (shipping !== null && coinsOf(shipping) > most) throw new BadInput(`Only ${amountIn(most, currency)} ${currency} were paid for the shipping and can still be given back.`)
  return {
    order: keyOf(id), orderName: whole.shown.name!, currency, amount: amountIn(amount, currency), tax: amountIn(theirs(found.totalTaxSet), currency), shipping: amountIn(there, currency), left: amountIn(money.left, currency),
    items: list(found.refundLineItems).map((one) => ({ item: keyOf(partOf(one.lineItem, 'id')), title: textOrNull(partOf(one.lineItem, 'title')), quantity: one.quantity!, amount: amountIn(theirs(one.subtotalSet), currency), tax: amountIn(theirs(one.totalTaxSet), currency) })),
  }
}

/** A refund that every bank has refused gave nobody any money. */
function madeRefund(row: JsonObject, { shown, currency }: Whole, asked: bigint, left: bigint): JsonObject {
  const { amount, failed, byHand, state } = paidWith(row)
  if (state === 'failed') throw new NotDone(`Shopify has written down the refund ${keyOf(row.id)}, and its payment failed. The customer gets nothing from it.`)
  // Shopify can say that it made the refund before it knows of the payment
  return { refund: keyOf(row.id), order: shown.order!, currency, amount: amountIn((state === 'no_money' ? asked : amount) - failed, currency), byHand: amountIn(byHand, currency), state: state === 'no_money' ? 'pending' : state, left: amountIn(left, currency) }
}
const makeRefund: AppFunction = async (parts) => {
  const { input, run } = parts
  const id = orderId(input)
  const wanted = currencyOf(input.currency)
  const amount = amountOf(input.amount, wanted, 'amount')
  const asked = coinsOf(amount)
  if (asked <= 0n) throw new BadInput('"amount" has to be above zero.')
  const words = isText(input.note) ? input.note.trim() : ''
  if (MARK.test(words)) throw new BadInput('"note" ends like a key of the Runtime.')
  const whole = await wholeOrder(parts, id)
  const { currency, money, shown } = whole
  // when the answer was lost, or the program ended behind it, the refund is there already
  const heads = await headsOf(parts, id)
  const made = heads.find((row) => isMadeWith(parts, row))
  if (made) return madeRefund(await refundOf(parts, made.id), whole, asked, money.left)
  if (!money.isWhole || heads.length === MOST_REFUNDS) throw new BadInput(`The order ${String(shown.name)} has more payments than can be counted here. Refund it in Shopify.`)
  await held(parts, shown)

  const says = (coins: bigint): string => `${amountIn(coins, currency)} ${currency}`
  if (wanted !== currency) throw new BadInput(`The customer has paid in ${currency}, and the refund is in ${wanted}. Nothing was refunded.`)
  if (money.paid === 0n) throw new BadInput(`Nobody has paid anything for the order ${String(shown.name)} yet, so there is nothing to refund. The state of its payment is "${String(shown.payment)}".`)
  if (asked > money.left) throw new BadInput(`${money.left === 0n ? 'Nothing' : `Only ${says(money.left)}`} can still be refunded of the order ${String(shown.name)}, and ${says(asked)} are asked for: ${says(money.paid)} were paid, and ${says(money.back)} went back or are on their way. Nothing was refunded.`)
  const shipping = shippingOf(input, currency)
  if (shipping !== null && coinsOf(shipping) > asked) throw new BadInput('"shipping" is a part of the amount, and cannot be more than it.')
  const items = itemsOf(input, whole)
  const rows = items.some(({ restockType }) => restockType !== 'NO_RESTOCK') ? asSuggested(items, await suggested(parts, id, items, shipping)) : items

  // as few payments as possible: the largest rest first
  const transactions: JsonObject[] = []
  let rest = asked
  for (const way of money.ways.toSorted((a, b) => (a.left === b.left ? 0 : a.left < b.left ? 1 : -1))) {
    const part = least(way.left, rest)
    if (part > 0n) transactions.push({ orderId: id, parentId: inAnswer(way.id, 'the number of a payment'), gateway: inAnswer(way.gateway, 'the way of a payment'), kind: 'REFUND', amount: amountIn(part, currency) })
    rest -= part
  }
  const { done } = await change(parts, `mutation ($input: RefundInput!, $key: String!) { done: refundCreate(input: $input) @idempotent(key: $key) { refund { ${REFUND} } userErrors { field message } } }`, {
    key: run.uuid!,
    input: { orderId: id, currency, note: `${words}${words === '' ? '' : ' '}[nexgile_key ${run.uuid!}]`, notify: input.notify === true, transactions, ...(rows.length > 0 && { refundLineItems: rows }), ...(shipping !== null && { shipping: { amount: shipping } }), ...(isText(input.reason) && { discrepancyReason: input.reason.toUpperCase() }) },
  })
  const refused = refusalsIn(done)
  if (refused) throw new NotDone(refused.words)
  const row = partOf(done, 'refund')
  if (!isObject(row)) throw new TypeError('Shopify did not say whether it made the refund.')
  return madeRefund(row, whole, asked, money.left - asked + paidWith(row).failed)
}

// ── Goods and stock ───────────────────────────────────────────────────────────

const PRODUCT_STATES: Readonly<Record<string, string>> = { ACTIVE: 'active', ARCHIVED: 'archived', DRAFT: 'draft', UNLISTED: 'unlisted' }
const findProducts: AppFunction = async (parts) => {
  const { input, limit } = parts
  const terms = [...term('sku', input.sku), ...term('barcode', input.barcode), ...(isText(input.product) ? [`product_id:${keyOf(idIn(input.product, 'product', 'Product'))}`] : []), ...(isText(input.state) ? [`product_status:${input.state.toUpperCase()}`] : []), ...(isText(input.words) ? [quoted(input.words)] : [])]
  const sku = isText(input.sku) ? input.sku.trim() : null
  let currency = ''
  const rows = await pagesOf(async (after) => {
    const { shop, productVariants } = await graph(parts, `query ($search: String, $after: String, $first: Int) { shop { currencyCode } productVariants(query: $search, after: $after, first: $first, sortKey: ID) { nodes { id sku barcode displayName price inventoryQuantity inventoryItem { tracked } product { id status } } ${PAGE_INFO} } }`, { search: terms.join(' '), after, first: Math.min(PAGE, sku === null ? limit + 1 : PAGE) })
    currency = String(inAnswer(partOf(shop, 'currencyCode'), 'the currency of the shop'))
    return productVariants!
  }, limit + 1, sku === null ? undefined : (row) => String(row.sku).toLowerCase() === sku.toLowerCase())
  return {
    variants: rows.map((row) => {
      const isCounted = partOf(row.inventoryItem, 'tracked') === true
      return { variant: keyOf(row.id), product: keyOf(partOf(row.product, 'id')), title: row.displayName!, sku: textOf(row.sku), barcode: textOf(row.barcode), price: amountFrom(row.price, currency), currency, state: PRODUCT_STATES[String(partOf(row.product, 'status'))] ?? 'draft', isCounted, stock: isCounted ? (row.inventoryQuantity ?? null) : null }
    }),
  }
}

const QUANTITIES = { available: 'available', onHand: 'on_hand', committed: 'committed', incoming: 'incoming' } as const
const numberOf = (level: JsonObject, name: string): number | null => {
  const found = list(level.quantities).find((one) => one.name === name)?.quantity
  return typeof found === 'number' ? found : null
}
const variantId = (input: JsonObject): string => idIn(input.variant, 'variant', 'ProductVariant')
const noVariant = (id: string): BadInput => new BadInput(`Shopify shows no goods with the number ${keyOf(id)}.`)
const readStock: AppFunction = async (parts) => {
  const id = variantId(parts.input)
  let isCounted = true
  const levels = await pagesOf(async (after) => {
    const { productVariant } = await graph(parts, `query ($id: ID!, $after: String) { productVariant(id: $id) { inventoryItem { tracked inventoryLevels(first: ${PAGE}, after: $after) { nodes { updatedAt location { id name } quantities(names: ["${Object.values(QUANTITIES).join('", "')}"]) { name quantity } } ${PAGE_INFO} } } } }`, { id, after })
    if (!isObject(productVariant)) throw noVariant(id)
    isCounted = partOf(productVariant.inventoryItem, 'tracked') === true
    return partOf(productVariant.inventoryItem, 'inventoryLevels')
  }, parts.limit + 1)
  if (!isCounted) parts.note('Shopify does not count the stock of these goods, so the numbers say nothing.')
  return { levels: levels.map((level) => ({ variant: keyOf(id), location: keyOf(partOf(level.location, 'id')), locationName: textOrNull(partOf(level.location, 'name')), ...Object.fromEntries(Object.entries(QUANTITIES).map(([ours, name]) => [ours, numberOf(level, name) ?? 0])) })) }
}

/** One call less than a day, so that a key that Shopify still has never counts as forgotten. */
const KEYS_KEPT_MS = 23 * 3_600_000
const MOST_TURNS = 5
interface Turn { turn: number; from: number; at: number }
const changeStock: AppFunction = async (parts) => {
  const { input, run, known, writeDown, now } = parts
  const [variant, location, by] = [variantId(input), idIn(input.location, 'location', 'Location'), input.by as number]
  if (by === 0) throw new BadInput('"by" is 0, so there is nothing to change.')
  const read = async (): Promise<{ item: string; from: number }> => {
    const { productVariant: found } = await graph(parts, 'query ($id: ID!, $location: ID!) { productVariant(id: $id) { displayName inventoryItem { id tracked inventoryLevel(locationId: $location) { isActive quantities(names: ["available"]) { name quantity } } } } }', { id: variant, location })
    if (!isObject(found)) throw noVariant(variant)
    const [item, level] = [partOf(found.inventoryItem, 'id'), partOf(found.inventoryItem, 'inventoryLevel')]
    if (partOf(found.inventoryItem, 'tracked') !== true) throw new BadInput(`Shopify does not count the stock of "${String(found.displayName)}", so there is no number to change.`)
    const from = isObject(level) && level.isActive === true ? numberOf(level, 'available') : null
    if (from === null) throw new BadInput(`"${String(found.displayName)}" is not kept at the location ${keyOf(location)}.`)
    return { item: String(inAnswer(item, 'the number under which Shopify counts the stock')), from }
  }
  const there = await read()
  const isAskedAgain = known !== null
  let { turn, from, at } = (known as unknown as Turn | null) ?? { turn: 0, from: there.from, at: now().getTime() }
  for (; turn < MOST_TURNS; turn++) {
    if (from + by < 0) throw new BadInput(`Only ${from} are there, and ${-by} are to be taken away. Nothing was changed.`)
    // Shopify has forgotten our key, and the same number can stand there again after our own change
    if (isAskedAgain && now().getTime() - at >= KEYS_KEPT_MS) throw new BadInput('Nobody can tell any more whether the stock was changed: Shopify remembers a change for one day. Look at the history of the stock in Shopify.')
    await writeDown({ turn, from, at })
    const { done } = await change(parts, 'mutation ($input: InventoryAdjustQuantitiesInput!, $key: String!) { done: inventoryAdjustQuantities(input: $input) @idempotent(key: $key) { inventoryAdjustmentGroup { id } userErrors { code field message } } }', {
      key: turn === 0 ? run.uuid! : `${run.uuid!}-${turn}`, input: { name: 'available', reason: String(input.reason), changes: [{ inventoryItemId: there.item, locationId: location, delta: by, changeFromQuantity: from }] },
    })
    const refused = refusalsIn(done)
    if (refused === null) return { variant: keyOf(variant), location: keyOf(location), before: from, now: from + by }
    if (refused.code !== 'CHANGE_FROM_QUANTITY_STALE' && refused.code !== 'IDEMPOTENCY_PREVIOUS_ATTEMPT_FAILED') throw new NotDone(refused.words)
    // something was sold in between, so nothing was changed
    ;({ from } = await read())
    at = now().getTime()
  }
  throw new NotDone('The number of these goods changes faster than it can be read. Nothing was changed.')
}

const locationsOf = (parts: Asks, most: number): Promise<JsonObject[]> => pagesOf(async (after) => (await graph(parts, `query ($after: String) { locations(first: ${PAGE}, after: $after, sortKey: NAME) { nodes { id name isActive } ${PAGE_INFO} } }`, { after })).locations!, most)
const findLocations: AppFunction = async (parts) => ({ locations: (await locationsOf(parts, parts.limit + 1)).map(({ id, name }) => ({ location: keyOf(id), name: name! })) })

// ── What is new ───────────────────────────────────────────────────────────────

const isWithin = ({ run }: Pick<FunctionParts, 'run'>, value: Json | undefined): boolean => {
  const at = Date.parse(String(value))
  return at >= timeIn(run.since, 'since') && at < timeIn(run.until, 'until')
}
const only = ({ tag, sku }: JsonObject): string[] => [...term('tag', tag), ...term('sku', sku)]
const ordersMade: AppFunction = async (parts) => {
  const { input, run, limit } = parts
  const rows = await ordersLike(parts, [...within('created_at', run.since, run.until), ...only(input)], limit + 1, { isWanted: (row) => isWithin(parts, row.createdAt) })
  return { entries: rows.map((row) => ({ ...orderFrom(parts, row), at: time(row.createdAt) })) }
}
const ordersCancelled: AppFunction = async (parts) => {
  const { input, run, limit } = parts
  // whoever is cancelled is changed too, and an older one can have been changed since
  const rows = await ordersLike(parts, ['status:cancelled', ...within('updated_at', run.since, undefined), ...only(input)], limit + 1, { sort: 'UPDATED_AT', isWanted: (row) => isWithin(parts, row.cancelledAt) })
  return { entries: rows.map((row) => ({ ...orderFrom(parts, row), at: time(row.cancelledAt) })) }
}
const refundsMade: AppFunction = async (parts) => {
  const { input, run, limit } = parts
  const FEW = 20
  const orders = await ordersLike(parts, [...within('updated_at', run.since, undefined), ...only(input)], Number.MAX_SAFE_INTEGER, { sort: 'UPDATED_AT', size: 25, fields: `id refunds(first: ${FEW}) { id createdAt }`, isWanted: ({ refunds }) => list(refunds).length === FEW || list(refunds).some(({ createdAt }) => isWithin(parts, createdAt)) })
  const heads = (await each(orders, async ({ id, refunds }) => (list(refunds).length === FEW ? headsOf(parts, String(id)) : list(refunds)))).flat().filter(({ createdAt }) => isWithin(parts, createdAt))
  return { entries: (await each(newestFirst(heads).slice(0, limit + 1), ({ id }) => refundOf(parts, id))).map((row) => ({ ...asEntry(row), at: time(row.createdAt) })) }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-orders': findOrders, 'read-order': readOrder, 'change-order': changeOrder, 'order-changed': orderChanged, 'cancel-order': cancelOrder, 'order-cancelled': orderCancelled,
  'find-refunds': findRefunds, 'read-refund': readRefund, 'work-out-refund': workOutRefund, 'make-refund': makeRefund,
  'find-products': findProducts, 'read-stock': readStock, 'change-stock': changeStock, 'find-locations': findLocations,
  'orders-made': ordersMade, 'orders-cancelled': ordersCancelled, 'refunds-made': refundsMade,
}
export const CHOICES: ChoicesOf = {
  location: async (parts) => (await locationsOf(parts, 2_000)).flatMap(({ id, name }) => (isText(name) ? [{ value: keyOf(id), title: name }] : [])),
}
