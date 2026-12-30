/**
 * A made-up Stripe (CNX-9, #2017): customers, payments, refunds, disputes and events of one account, over version 1 of its API.
 *
 * What goes wrong with money goes wrong here too. **A refund is made as often as it is asked for**, unless the key of the first one comes along, and
 * after 24 hours the key is forgotten. A refund that is more than what is left is refused, also when two arrive together. The search is a minute behind.
 * The state shows every refund, so a test can count them.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHash, createHmac } from 'node:crypto'
import { appAddress, BadCommand, bearerOf, formOf, idOf, isRecord, onlyFields, partsOf, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input } from './core.ts'
import { customerOf, deskToken, maybeText } from './desk.ts'

export const DEV_STRIPE = { account: 'acct_1MadeUpAcme0000', signingSecret: 'made-up-stripe-signing-secret' } as const
export const stripeKey = (person: string): string => deskToken('stripe', person)
/** The permissions of a restricted key, as https://docs.stripe.com/keys/permissions-reference names them. */
export const STRIPE_PERMISSIONS = ['charge_read', 'charge_write', 'customer_read', 'customer_write', 'event_read'] as const
type Permission = (typeof STRIPE_PERMISSIONS)[number]
/** Who has made a key, and what it may do. Eddie works with customers and may not refund. */
const MAY: Readonly<Record<string, readonly Permission[]>> = { adam: STRIPE_PERMISSIONS, mia: STRIPE_PERMISSIONS, eddie: ['charge_read', 'customer_read', 'customer_write', 'event_read'], victor: ['charge_read', 'customer_read', 'event_read'] }

const DOCS = 'https://docs.stripe.com'
const [MINUTE, HOUR, DAY] = [60, 3_600, 86_400]
/** "Under normal operating conditions, data is searchable in under 1 minute". */
const SEARCH_BEHIND = MINUTE
const KEYS_KEPT = DAY
const EVENTS_KEPT = 30 * DAY
const WHOLE = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'vnd', 'vuv', 'xaf', 'xof', 'xpf'])
const THOUSANDTHS = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd'])
/** The ways of paying for which Stripe has to ask the customer for a bank account. */
const ASKS_CUSTOMER = new Set(['customer_balance', 'konbini', 'promptpay', 'boleto'])

type Row = Record<string, any>
interface Said { type: string; at: number; row: Row; id: string }
interface Kept { asked: string; at: number; status: number; body: unknown }

/** An error in the shape of the API: `{ "error": { "type": "invalid_request_error", "code": "resource_missing", "message": "…", "param": "id" } }`. */
class No extends Error {
  /** `isEarly`: the request was not carried out, so nothing is kept for its key. */
  constructor(readonly status: number, readonly code: string | null, message: string, readonly more: Record<string, unknown> = {}, readonly isEarly = false) {
    super(message)
  }
}
const wrong = (code: string | null, message: string, param?: string) => new No(400, code, message, param === undefined ? {} : { param }, true)
const missing = (what: string, id: string, param = 'id') => new No(404, 'resource_missing', `No such ${what}: '${id}'`, { param })
const places = (currency: string): number => (WHOLE.has(currency) ? 0 : THOUSANDTHS.has(currency) ? 3 : 2)
const money = (coins: number, currency: string): string => new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: places(currency), maximumFractionDigits: places(currency) }).format(coins / 10 ** places(currency))
/** `metadata[order_id]=…`: the fields below one name. */
const below = (form: ReadonlyMap<string, string>, name: string): Array<[string, string]> => [...form].flatMap(([key, value]) => (key.startsWith(`${name}[`) && key.endsWith(']') ? [[key.slice(name.length + 1, -1), value] as [string, string]] : []))
const wholeIn = (text: string, param: string): number => {
  if (!/^-?\d{1,15}$/.test(text)) throw wrong('parameter_invalid_integer', `Invalid integer: ${text}`, param)
  return Number(text)
}

export function createStripe(around: Around): AppService {
  const { now, limits } = around
  let customers: Row[] = []
  let charges: Row[] = []
  let refunds: Row[] = []
  let events: Said[] = []
  let keys = new Map<string, Kept>()
  let may: Record<string, Permission[]> = {}
  let ended = new Set<string>()
  let hook: { url: string; secrets: string[] } = { url: '', secrets: [] }
  let canSearch = true
  let isEmpty = false
  let mails: Array<{ to: string; about: string; at: number }> = []
  let count = 0

  const second = () => Math.floor(now().getTime() / 1_000)
  const newId = (prefix: string, length = 24) => idOf(`${prefix}_`, `stripe/${++count}`, length)

  // ── What is there ─────────────────────────────────────────────────────────────────────────

  const newCustomer = (more: Row = {}): Row => ({
    id: newId('cus', 14), object: 'customer', address: null, balance: 0, created: second(), currency: null, default_source: null, delinquent: false, description: null, email: null, invoice_prefix: idOf('', `stripe/${count}`, 8),
    invoice_settings: { custom_fields: null, default_payment_method: null, footer: null }, livemode: false, metadata: {}, name: null, next_invoice_sequence: 1, phone: null, preferred_locales: [], shipping: null, tax_exempt: 'none', test_clock: null, ...more,
  })
  function customer(key: string, more: Row = {}): Row {
    const { name, email, phone } = customerOf(key)
    const row = newCustomer({ created: second() - 200 * DAY, name, email, phone: phone === '' ? null : phone, ...more })
    customers.push(row)
    return row
  }
  function charge(of: Row | null, amount: number, currency: string, more: Row = {}): Row {
    const row: Row = {
      id: newId('ch'), object: 'charge', amount, amount_captured: amount, amount_refunded: 0, application: null, balance_transaction: newId('txn'), billing_details: { address: { city: null, country: 'DE', line1: null, line2: null, postal_code: '50667', state: null }, email: of?.email ?? null, name: of?.name ?? null, phone: null },
      calculated_statement_descriptor: 'ACME SHOP', captured: true, created: second(), currency, customer: of?.id ?? null, description: null, disputed: false, failure_code: null, failure_message: null, fraud_details: {}, livemode: false, metadata: {}, on_behalf_of: null,
      outcome: { network_status: 'approved_by_network', risk_level: 'normal', seller_message: 'Payment complete.', type: 'authorized' }, paid: true, payment_intent: newId('pi'), payment_method: newId('pm'), payment_method_details: { card: { brand: 'visa', country: 'DE', exp_month: 4, exp_year: 2030, funding: 'credit', last4: '4242', network: 'visa' }, type: 'card' },
      receipt_email: null, receipt_number: null, refunded: false, review: null, shipping: null, source_transfer: null, statement_descriptor: null, statement_descriptor_suffix: null, status: 'succeeded', transfer_data: null, transfer_group: null, ...more,
    }
    row.receipt_url = `https://pay.stripe.com/receipts/payment/${row.id}?s=ap`
    charges.push(row)
    return row
  }
  const card = (brand: string, last4: string) => ({ payment_method_details: { card: { brand, country: 'DE', exp_month: 8, exp_year: 2029, funding: 'credit', last4, network: brand }, type: 'card' } })

  /** The refund itself, without a question whether it may be. */
  function refund(charge: Row, amount: number, more: Row = {}): Row {
    const way = charge.payment_method_details.type as string
    const isAsked = ASKS_CUSTOMER.has(way)
    const row: Row = {
      id: newId(charge.id.startsWith('py_') ? 'pyr' : 're'), object: 'refund', amount, balance_transaction: newId('txn'), charge: charge.id, created: second(), currency: charge.currency, destination_details: way === 'card' ? { card: { reference_status: 'pending', reference_type: 'acquirer_reference_number', type: 'refund' }, type: 'card' } : { type: way, [way]: {} },
      metadata: {}, payment_intent: charge.payment_intent, reason: null, receipt_number: null, source_transfer_reversal: null, status: isAsked ? 'requires_action' : 'succeeded', transfer_reversal: null, ...more,
    }
    if (isAsked) {
      const to = more.instructions_email ?? charge.billing_details.email
      row.next_action = { display_details: { email_sent: { email_sent_at: second(), email_sent_to: to }, expires_at: second() + 45 * DAY }, type: 'display_details' }
      mails.push({ to, about: `Where should ${money(amount, charge.currency)} go?`, at: second() })
    }
    refunds.push(row)
    // "If your available balance doesn't cover the amount of the refund, Stripe holds the refund as pending for card transactions (refunds for other payment method types fail)"
    if (isEmpty && way === 'card') row.status = 'pending'
    if (isEmpty && way !== 'card') return Object.assign(row, { status: 'failed', failure_reason: 'insufficient_funds', next_action: undefined })
    charge.amount_refunded += amount
    charge.refunded = charge.captured && charge.amount_refunded >= charge.amount_captured
    return row
  }
  /** "Stripe adds it back to your balance": the amount can be refunded once more. */
  function comesBack(row: Row, status: 'failed' | 'canceled', reason: string): void {
    Object.assign(row, { status, failure_reason: reason, failure_balance_transaction: newId('txn'), next_action: undefined })
    const charge = charges.find(({ id }) => id === row.charge)!
    charge.amount_refunded -= row.amount
    charge.refunded = false
  }

  function reset(): void {
    ;[customers, charges, refunds, events, mails, count, canSearch, isEmpty] = [[], [], [], [], [], 0, true, false]
    keys = new Map()
    ended = new Set()
    may = Object.fromEntries(Object.entries(MAY).map(([key, all]) => [key, [...all]]))
    hook = { url: '', secrets: [DEV_STRIPE.signingSecret] }
    const ago = (days: number, more = 0) => second() - days * DAY - more
    const [kim, otto, una, percy] = [customer('kim', { address: { city: 'Köln', country: 'DE', line1: 'Hafenstraße 4', line2: null, postal_code: '50667', state: null }, currency: 'eur', metadata: { crm: 'K-1001' } }), customer('otto', { currency: 'jpy' }), customer('una', { balance: -500, currency: 'eur' }), customer('percy', { delinquent: true, currency: 'eur', balance: 1999 })]
    // the same person with a second account, and capitals in the address
    customer('kim2', { email: 'Kim.Kunde@Northwind.test' })
    charge(kim!, 12_000, 'eur', { created: ago(3), description: 'Order B-2027-17', metadata: { order: 'B-2027-17' } })
    refund(charge(kim!, 4_990, 'eur', { created: ago(10), metadata: { order: 'B-2027-11' } }), 1_000, { created: ago(8), reason: 'requested_by_customer' })
    charge(otto!, 12_000, 'jpy', { created: ago(2), metadata: { order: 'B-2027-18' }, ...card('mastercard', '4444') })
    charge(una!, 45_120, 'kwd', { created: ago(2, HOUR) })
    charge(otto!, 8_000, 'eur', { created: ago(1), amount_captured: 0, captured: false, balance_transaction: null, metadata: { order: 'B-2027-19' } })
    charge(percy!, 1_999, 'eur', { created: ago(5), amount_captured: 0, captured: false, paid: false, status: 'failed', balance_transaction: null, failure_code: 'card_declined', failure_message: 'Your card was declined.', ...card('visa', '0002') })
    charge(una!, 250_000, 'isk', { created: ago(4) })
    charge(kim!, 30_000, 'eur', { id: newId('py'), created: ago(6), payment_method_details: { customer_balance: {}, type: 'customer_balance' } })
    charge(otto!, 6_000, 'eur', { created: ago(20), disputed: true })
  }

  // ── What happens ──────────────────────────────────────────────────────────────────────────

  const newest = <T extends { created: number }>(rows: readonly T[]): T[] => rows.map((row, index) => ({ row, index })).sort((a, b) => b.row.created - a.row.created || b.index - a.index).map(({ row }) => row)
  /** Stripe writes down what the record was like, and tells the address that somebody has entered. "Stripe attempts to deliver events for up to three days". */
  function happens(type: string, row: Row): void {
    const event: Said = { id: newId('evt'), type, at: second(), row: structuredClone(row) }
    events.push(event)
    if (hook.url === '') return
    const { url, secrets } = hook
    const body = JSON.stringify({ ...eventShown(event), api_version: '2022-11-15' })
    void around.send({
      service: 'stripe', kind: type, url, body, timeoutMs: 20_000, again: [5 * MINUTE, 30 * MINUTE, 2 * HOUR, 5 * HOUR, 10 * HOUR, 12 * HOUR].map((seconds) => seconds * 1_000),
      headers(signed) {
        const time = second() - (signed === 'old' ? 600 : 0)
        const each = (signed === 'wrong' ? ['another secret'] : secrets).map((secret) => `v1=${stripeSignature(time, body, secret)}`)
        // "ignore all schemes that aren't v1"
        return { 'content-type': 'application/json; charset=utf-8', 'user-agent': 'Stripe/1.0 (+https://stripe.com/docs/webhooks)', 'stripe-signature': [`t=${time}`, ...each, `v0=${'0'.repeat(64)}`].join(',') }
      },
    }).catch(() => {})
  }
  const eventShown = ({ id, type, at, row }: Said) => ({ id, object: 'event', account: DEV_STRIPE.account, api_version: '2026-12-16.endive', created: at, data: { object: row }, livemode: false, pending_webhooks: hook.url === '' ? 0 : 1, request: { id: null, idempotency_key: null }, type })

  // ── The API ───────────────────────────────────────────────────────────────────────────────

  function known(params: Iterable<string>, ...names: string[]): void {
    for (const param of params) if (!names.includes(param.replace(/\[.*$/s, ''))) throw wrong('parameter_unknown', `Received unknown parameter: ${param}`, param)
  }
  function sizeIn(query: URLSearchParams): number {
    const size = wholeIn(query.get('limit') ?? '10', 'limit')
    if (size < 1 || size > 100) throw wrong(null, size < 1 ? 'This value must be greater than or equal to 1.' : `This value must be less than or equal to 100 (it currently is '${size}').`, 'limit')
    return size
  }
  const madeWithin = (query: URLSearchParams): ((row: { created: number }) => boolean) => {
    const bounds = [...query].filter(([name]) => name.startsWith('created')).map(([name, value]) => [name, wholeIn(value, name)] as const)
    const odd = bounds.find(([name]) => !['created', 'created[gt]', 'created[gte]', 'created[lt]', 'created[lte]'].includes(name))
    if (odd) throw wrong('parameter_unknown', `Received unknown parameter: ${odd[0]}`, odd[0])
    return ({ created }) => bounds.every(([name, at]) => (name === 'created[gt]' ? created > at : name === 'created[gte]' ? created >= at : name === 'created[lt]' ? created < at : name === 'created[lte]' ? created <= at : created === at))
  }
  function listed(call: AppCall, all: readonly Row[], what: string): Answer {
    const { query } = call
    const [size, isWithin, after] = [Math.min(sizeIn(query), call.pageSize ?? 100), madeWithin(query), query.get('starting_after')]
    const rows = newest(all as Array<Row & { created: number }>).filter(isWithin)
    // what is gone since, or was never there, is no place to go on from
    const from = after === null ? 0 : rows.findIndex(({ id }) => id === after) + 1
    if (after !== null && from === 0) throw new No(400, 'resource_missing', `No such ${what}: '${after}'`, { param: 'starting_after' }, true)
    return { status: 200, body: { object: 'list', data: rows.slice(from, from + size), has_more: from + size < rows.length, url: call.path } }
  }

  /** https://docs.stripe.com/search#search-query-language */
  function searched(call: AppCall, all: readonly Row[], fields: Readonly<Record<string, 'token' | 'string' | 'numeric'>>): Answer {
    const { query } = call
    known(query.keys(), 'query', 'limit', 'page', 'expand')
    // "a rate limit of up to 20 read operations per second which applies for all search endpoints"
    if (limits.take('stripe/search', 20, 20) !== null) throw limited()
    // Not documented: how it refuses an account in India
    if (!canSearch) throw wrong(null, 'The Search API is not available for your account.')
    const asked = query.get('query')
    if (asked === null) throw wrong('parameter_missing', 'Missing required param: query.', 'query')
    const clauses: Array<(row: Row) => boolean> = []
    const joins = new Set<string>()
    let rest = asked.trim()
    while (rest !== '') {
      const found = /^(-?)([a-z_.0-9]+)(?:\["((?:[^"\\]|\\")*)"\])?(:|~|>=|<=|>|<|=)(?:"((?:[^"\\]|\\")*)"|([^\s"]+))(?:\s+(AND|OR)\s+(?=\S)|\s+(?=\S)|$)/i.exec(rest)
      if (!found) throw wrong(null, `Search syntax error in "${rest.slice(0, 60)}". See the docs for help: ${DOCS}/search#search-query-language`, 'query')
      const [whole, minus, name, key, sign, quoted, bare, join] = found
      rest = rest.slice(whole.length)
      if (rest !== '') joins.add((join ?? 'AND').toUpperCase())
      const kind = name === 'metadata' && key !== undefined ? 'token' : fields[name!]
      if (kind === undefined) throw wrong(null, `Field \`${name}\` is an unsupported search field for resource.`, 'query')
      if ((sign === '~' && kind !== 'string') || (!':~'.includes(sign!) && kind !== 'numeric')) throw wrong(null, `Operator \`${sign}\` is not supported for field \`${name}\`.`, 'query')
      const value = (quoted ?? bare!).replaceAll('\\"', '"').toLowerCase()
      if (sign === '~' && value.length < 3) throw wrong(null, 'Substring search needs at least 3 characters.', 'query')
      const says = (row: Row): boolean => {
        const there = key === undefined ? name!.split('.').reduce<any>((at, part) => at?.[part], row) : row.metadata[key.replaceAll('\\"', '"')]
        if (value === 'null' && quoted === undefined) return there === null || there === undefined
        if (there === null || there === undefined) return false
        if (kind === 'numeric') { const [one, other] = [Number(there), Number(value)]; return sign === '>' ? one > other : sign === '>=' ? one >= other : sign === '<' ? one < other : sign === '<=' ? one <= other : one === other }
        const text = String(there).toLowerCase()
        if (kind === 'token') return text === value
        // "any record where that record contains all of the words from the query in the same order"
        const words = (of: string) => ` ${of.split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `
        return sign === '~' ? text.includes(value) : words(text).includes(words(value))
      }
      clauses.push(minus === '-' ? (row) => !says(row) : says)
    }
    if (clauses.length === 0) throw wrong('parameter_invalid_empty', 'You passed an empty string for \'query\'.', 'query')
    if (clauses.length > 10) throw wrong(null, 'Queries can have at most 10 clauses.', 'query')
    if (joins.size > 1) throw wrong(null, 'You can’t combine AND and OR in the same query.', 'query')
    const [size, page] = [Math.min(sizeIn(query), call.pageSize ?? 100), query.get('page')]
    const from = page === null ? 0 : Number(Buffer.from(page, 'base64url').toString())
    if (!Number.isInteger(from) || from < 0) throw wrong(null, 'Invalid page.', 'page')
    const rows = newest(all as Array<Row & { created: number }>).filter((row) => row.created <= second() - SEARCH_BEHIND && (joins.has('OR') ? clauses.some((clause) => clause(row)) : clauses.every((clause) => clause(row))))
    const isMore = from + size < rows.length
    return { status: 200, body: { object: 'search_result', data: rows.slice(from, from + size), has_more: isMore, next_page: isMore ? Buffer.from(String(from + size)).toString('base64url') : null, url: call.path } }
  }

  /** "Metadata: up to 50 keys, with key names up to 40 characters long and values up to 500 characters long". An empty value takes a key away. */
  function metadataOf(form: ReadonlyMap<string, string>, before: Row): Row {
    const metadata = { ...before }
    if (form.get('metadata') === '') return {}
    for (const [key, value] of below(form, 'metadata')) {
      if (key.length > 40 || /[[\]]/.test(key)) throw wrong(null, `Metadata keys can be at most 40 characters and hold no square brackets: ${key.slice(0, 60)}`, `metadata[${key}]`)
      if (value.length > 500) throw wrong(null, `Metadata values must be up to 500 characters, but you passed in a value that is ${value.length} characters. Invalid value: ${value.slice(0, 20)}…`, `metadata[${key}]`)
      if (value === '') delete metadata[key]
      else metadata[key] = value
    }
    if (Object.keys(metadata).length > 50) throw wrong(null, 'Metadata can have up to 50 keys.', 'metadata')
    return metadata
  }
  const texts = (form: ReadonlyMap<string, string>, ...names: string[]): Row => Object.fromEntries(names.flatMap((name) => (form.has(name) ? [[name, form.get(name) === '' ? null : form.get(name)]] : [])))
  function writtenTo(form: ReadonlyMap<string, string>, row: Row): void {
    known(form.keys(), 'name', 'email', 'phone', 'description', 'address', 'metadata', 'balance', 'preferred_locales', 'shipping', 'expand')
    const email = form.get('email')
    if (email !== undefined && email !== '' && (email.length > 512 || !/^[^\s@]+@[^\s@]+$/.test(email))) throw wrong('email_invalid', `Invalid email address: ${email.slice(0, 100)}`, 'email')
    const parts = below(form, 'address')
    const odd = parts.find(([name]) => !['city', 'country', 'line1', 'line2', 'postal_code', 'state'].includes(name))
    if (odd) throw wrong('parameter_unknown', `Received unknown parameter: address[${odd[0]}]`, `address[${odd[0]}]`)
    const country = form.get('address[country]')
    if (country !== undefined && !/^([A-Z]{2})?$/.test(country)) throw wrong('country_code_invalid', `Country '${country.slice(0, 20)}' is unknown. Try using a 2-character alphanumeric country code instead, such as 'US', 'EG', or 'GB'.`, 'address[country]')
    // "address: hash". Not documented: whether the parts that are not named stay. Here they do not
    const address = Object.fromEntries(parts.map(([name, value]) => [name, value === '' ? null : value]))
    const metadata = metadataOf(form, row.metadata)
    Object.assign(row, texts(form, 'name', 'email', 'phone', 'description'), { metadata }, form.get('address') === '' ? { address: null } : parts.length === 0 ? {} : { address: Object.values(address).every((one) => one === null) ? null : { city: null, country: null, line1: null, line2: null, postal_code: null, state: null, ...address } })
  }

  function refundMade(form: ReadonlyMap<string, string>): Row {
    known(form.keys(), 'charge', 'payment_intent', 'amount', 'reason', 'metadata', 'instructions_email', 'expand')
    const [id, intent, asked, reason] = [form.get('charge'), form.get('payment_intent'), form.get('amount'), form.get('reason')]
    if (id === undefined && intent === undefined) throw wrong(null, 'One of the following params should be provided for this request: payment_intent or charge.')
    if (id !== undefined && intent !== undefined) throw wrong('parameters_exclusive', 'You may only specify one of these parameters: charge, payment_intent.')
    if (reason !== undefined && !['duplicate', 'fraudulent', 'requested_by_customer'].includes(reason)) throw wrong(null, 'Invalid reason: must be one of duplicate, fraudulent, or requested_by_customer', 'reason')
    const amount = asked === undefined ? null : wholeIn(asked, 'amount')
    if (amount !== null && amount < 1) throw wrong('parameter_invalid_integer', 'This value must be greater than or equal to 1.', 'amount')
    const metadata = metadataOf(form, {})
    const charge = charges.find((one) => (id === undefined ? one.payment_intent === intent && one.status === 'succeeded' : one.id === id))
    if (!charge) throw missing(id === undefined ? 'payment_intent' : 'charge', (id ?? intent)!, id === undefined ? 'payment_intent' : 'charge')
    if (charge.disputed) throw new No(400, 'charge_disputed', `Charge ${charge.id} has been charged back; cannot issue a refund.`)
    // Not documented: which code this has. "The charge attached to the PaymentIntent remains uncaptured and can't be refunded directly"
    if (charge.status !== 'succeeded' || charge.amount_captured === 0) throw new No(400, null, `Charge ${charge.id} was not captured, so it can't be refunded. Cancel its PaymentIntent.`)
    const left = charge.amount_captured - charge.amount_refunded
    if (left <= 0) throw new No(400, 'charge_already_refunded', `Charge ${charge.id} has already been refunded.`)
    const wanted = amount ?? left
    if (wanted > left) throw new No(400, null, charge.amount_refunded === 0 ? `Refund amount (${money(wanted, charge.currency)}) is greater than charge amount (${money(left, charge.currency)})` : `Refund amount (${money(wanted, charge.currency)}) is greater than unrefunded amount on charge (${money(left, charge.currency)})`, { param: 'amount' })
    if (THOUSANDTHS.has(charge.currency) && wanted % 10 !== 0) throw new No(400, 'parameter_invalid_integer', `Invalid amount: in ${charge.currency.toUpperCase()}, the last digit has to be 0.`, { param: 'amount' })
    const email = form.get('instructions_email')
    if (ASKS_CUSTOMER.has(charge.payment_method_details.type) && email === undefined && charge.billing_details.email === null) throw new No(400, 'parameter_missing', 'Missing required param: instructions_email.', { param: 'instructions_email' })
    const made = refund(charge, wanted, { metadata, reason: reason ?? null, ...(email !== undefined && { instructions_email: email }) })
    happens('refund.created', made)
    happens('charge.refunded', charge)
    return made
  }

  /** The path of a call, and what the key needs for it. */
  const ROUTES: ReadonlyArray<readonly [method: string, pattern: string, needs: Permission, run: (call: AppCall, id: string, form: ReadonlyMap<string, string>) => Answer]> = [
    ['GET', '/v1/customers', 'customer_read', (call) => { known(call.query.keys(), 'email', 'created', 'limit', 'starting_after', 'expand'); const email = call.query.get('email'); return listed(call, customers.filter((row) => !row.deleted && (email === null || row.email === email)), 'customer') }],
    ['GET', '/v1/customers/search', 'customer_read', (call) => searched(call, customers.filter((row) => !row.deleted), { created: 'numeric', email: 'string', name: 'string', phone: 'string' })],
    ['POST', '/v1/customers', 'customer_write', (_, __, form) => {
      const row = newCustomer()
      writtenTo(form, row)
      customers.push(row)
      return { status: 200, body: row }
    }],
    ['GET', '/v1/customers/{id}', 'customer_read', (_, id) => { const row = customers.find((one) => one.id === id); if (!row) throw missing('customer', id); return { status: 200, body: row.deleted ? { id, object: 'customer', deleted: true } : row } }],
    ['POST', '/v1/customers/{id}', 'customer_write', (_, id, form) => { const row = customers.find((one) => one.id === id && !one.deleted); if (!row) throw missing('customer', id); const next = structuredClone(row); writtenTo(form, next); Object.assign(row, next); return { status: 200, body: row } }],
    ['DELETE', '/v1/customers/{id}', 'customer_write', (_, id) => { const row = customers.find((one) => one.id === id && !one.deleted); if (!row) throw missing('customer', id); row.deleted = true; return { status: 200, body: { id, object: 'customer', deleted: true } } }],
    ['GET', '/v1/charges', 'charge_read', (call) => { known(call.query.keys(), 'customer', 'payment_intent', 'created', 'limit', 'starting_after', 'expand'); const [of, intent] = [call.query.get('customer'), call.query.get('payment_intent')]; return listed(call, charges.filter((row) => (of === null || row.customer === of) && (intent === null || row.payment_intent === intent)), 'charge') }],
    ['GET', '/v1/charges/search', 'charge_read', (call) => searched(call, charges, { amount: 'numeric', created: 'numeric', currency: 'token', customer: 'token', disputed: 'token', refunded: 'token', status: 'token', 'billing_details.address.postal_code': 'token', 'payment_method_details.card.last4': 'token', 'payment_method_details.card.brand': 'token' })],
    ['GET', '/v1/charges/{id}', 'charge_read', (_, id) => { const row = charges.find((one) => one.id === id); if (!row) throw missing('charge', id); return { status: 200, body: row } }],
    ['POST', '/v1/charges/{id}', 'charge_write', (_, id, form) => {
      const row = charges.find((one) => one.id === id)
      if (!row) throw missing('charge', id)
      known(form.keys(), 'description', 'metadata', 'receipt_email', 'customer', 'transfer_group', 'expand')
      Object.assign(row, { metadata: metadataOf(form, row.metadata) }, texts(form, 'description', 'receipt_email'))
      return { status: 200, body: row }
    }],
    ['GET', '/v1/refunds', 'charge_read', (call) => { known(call.query.keys(), 'charge', 'payment_intent', 'created', 'limit', 'starting_after', 'expand'); const [of, intent] = [call.query.get('charge'), call.query.get('payment_intent')]; return listed(call, refunds.filter((row) => (of === null || row.charge === of) && (intent === null || row.payment_intent === intent)), 'refund') }],
    ['POST', '/v1/refunds', 'charge_write', (_, __, form) => ({ status: 200, body: refundMade(form) })],
    ['GET', '/v1/refunds/{id}', 'charge_read', (_, id) => { const row = refunds.find((one) => one.id === id); if (!row) throw missing('refund', id); return { status: 200, body: row } }],
    ['POST', '/v1/refunds/{id}/cancel', 'charge_write', (_, id) => {
      const row = refunds.find((one) => one.id === id)
      if (!row) throw missing('refund', id)
      // "You can cancel a refund while it's in the requires_action state". Not documented: the words
      if (row.status !== 'requires_action') throw new No(400, null, `This refund can't be canceled, because it has a status of ${row.status}. Only a refund with the status requires_action can be canceled.`)
      comesBack(row, 'canceled', 'merchant_request')
      happens('refund.updated', row)
      return { status: 200, body: row }
    }],
    ['GET', '/v1/events', 'event_read', (call) => {
      known(call.query.keys(), 'types', 'type', 'created', 'limit', 'starting_after', 'expand')
      const types = [...call.query.getAll('types[]'), ...call.query.getAll('type')]
      if (types.length > 20) throw wrong(null, 'You may pass at most 20 types.', 'types')
      return listed(call, events.filter(({ type, at }) => at > second() - EVENTS_KEPT && (types.length === 0 || types.includes(type))).map(eventShown), 'event')
    }],
  ]

  async function answer(call: AppCall): Promise<Answer> {
    const token = bearerOf(call.headers.authorization)
    const person = Object.keys(may).find((key) => stripeKey(key) === token)
    if (token === null) throw new No(401, null, 'You did not provide an API key. You need to provide your API key in the Authorization header, using Bearer auth (e.g. \'Authorization: Bearer YOUR_SECRET_KEY\').', {}, true)
    if (person === undefined) throw new No(401, null, `Invalid API Key provided: ${'*'.repeat(8)}${token.slice(-4)}`, {}, true)
    if (ended.has(person)) throw new No(401, 'api_key_expired', `Expired API Key provided: ${'*'.repeat(8)}${token.slice(-4)}`, {}, true)
    // "100 operations per second in live mode"
    if (limits.take('stripe', 100, 100) !== null) throw limited()
    const version = call.headers['stripe-version']
    if (version !== undefined && !/^20\d\d-\d\d-\d\d(\.[a-z]+)?$/.test(version)) throw wrong(null, `Invalid Stripe API version: ${version.slice(0, 40)}`)
    const route = ROUTES.map(([method, pattern, needs, run]) => ({ needs, run, found: method === call.method ? (pattern.includes('{') ? partsOf(call.path, pattern) : pattern === call.path ? {} : null) : null })).find(({ found }) => found !== null)
    if (!route) throw new No(404, null, `Unrecognized request URL (${call.method}: ${call.path}). Please see ${DOCS} or we can help at https://support.stripe.com/.`, {}, true)
    const mine = may[person]!
    if (!mine.includes(route.needs) && !mine.includes(route.needs.replace('_read', '_write') as Permission)) throw new No(403, null, `The provided key 'rk_test_${'*'.repeat(8)}' does not have the required permissions for this endpoint on account '${DEV_STRIPE.account}'. Having the 'rak_${route.needs}' permission would allow this request to continue.`, {}, true)
    const form = new Map<string, string>()
    if (call.method === 'POST' && call.body.byteLength > 0) {
      const given = await formOf(call)
      if (!given) throw wrong(null, 'Invalid request: the body has to be form-encoded (Content-Type: application/x-www-form-urlencoded).')
      for (const [name, value] of given) if (typeof value === 'string') form.set(name, value)
    }
    const run = (): Answer => asItIs(route.run(call, route.found!.id ?? '', form))
    const key = call.headers['idempotency-key']
    if (call.method !== 'POST' || key === undefined) return run()
    if (key.length > 255) throw wrong(null, 'Idempotency keys can be at most 255 characters.')
    const asked = createHash('sha256').update(JSON.stringify([call.path, [...form]])).digest('hex')
    const kept = keys.get(key)
    if (kept && kept.at > second() - KEYS_KEPT) {
      if (kept.asked !== asked) throw new No(400, null, `Keys for idempotent requests can only be used with the same parameters they were first used with. Try using a key other than '${key}' if you meant to execute a different request.`, { type: 'idempotency_error' }, true)
      return { status: kept.status, headers: { 'idempotent-replayed': 'true', 'original-request': 'req_made_up' }, body: kept.body }
    }
    try {
      const made = run()
      keys.set(key, { asked, at: second(), status: made.status, body: made.body })
      return made
    } catch (error) {
      // "We save results only after the execution of an endpoint begins"
      if (error instanceof No && !error.isEarly) keys.set(key, { asked, at: second(), status: error.status, body: refused(error).body })
      throw error
    }
  }
  /** What a kept answer or a list shows is how it was, whatever happens later. */
  const asItIs = (made: Answer): Answer => ({ ...made, body: structuredClone(made.body) })
  const limited = () => new No(429, 'rate_limit', 'Request rate limit exceeded. Learn more about rate limits here https://docs.stripe.com/rate-limits.', {}, true)
  const refused = ({ status, code, message, more }: No): Answer => ({
    status, headers: status === 429 ? { 'stripe-rate-limited-reason': 'global-rate' } : {},
    body: { error: { ...(code !== null && { code, doc_url: `${DOCS}/error-codes/${code.replaceAll('_', '-')}` }), message, request_log_url: 'https://dashboard.stripe.com/test/logs/req_made_up', type: status >= 500 ? 'api_error' : 'invalid_request_error', ...more } },
  })

  // ── Commands ──────────────────────────────────────────────────────────────────────────────

  const chargeMeant = (input: Input): Row => {
    const asked = textIn(input, 'payment')
    const row = charges.find(({ id, payment_intent, metadata }) => id === asked || payment_intent === asked || metadata.order === asked)
    if (!row) throw new BadCommand(`there is no payment ${JSON.stringify(asked.slice(0, 40))}: say its number, or that of its order`)
    return row
  }
  const coinsIn = (input: Input, usual: number): number => {
    const coins = input.coins ?? usual
    if (typeof coins !== 'number' || !Number.isSafeInteger(coins) || coins < 1) throw new BadCommand('coins is an amount in the smallest coins, such as 1250 for 12.50')
    return coins
  }

  reset()
  return {
    name: 'stripe',
    label: 'Stripe: customers, payments, refunds and disputes',
    hosts: ['api.stripe.com'],
    fixed: ['api.stripe.com/v1/customers/search', 'api.stripe.com/v1/charges/search'],
    async handle(call) {
      try {
        return await answer(call)
      } catch (error) {
        if (error instanceof No) return refused(error)
        throw error
      }
    },
    failure(kind, call) {
      if (kind === 'limit_429') return refused(limited())
      if (kind === 'error_500') return refused(new No(500, null, 'An unknown error occurred'))
      const person = Object.keys(may).find((key) => stripeKey(key) === bearerOf(call.headers.authorization))
      if (person !== undefined) ended.add(person)
      return refused(new No(401, 'api_key_expired', 'Expired API Key provided: ********'))
    },
    state: () => structuredClone({
      customers: customers.map(({ id, name, email, deleted, metadata, created }) => ({ id, name, email, deleted: deleted === true, metadata, created })),
      payments: charges.map(({ id, payment_intent: intent, amount, amount_captured: captured, amount_refunded: refunded, currency, status, description, metadata }) => ({ id, intent, amount, captured, refunded, currency, status, description, metadata })),
      refunds: refunds.map(({ id, charge: payment, amount, currency, status, reason, metadata }) => ({ id, payment, amount, currency, status, reason, metadata })),
      events: events.map(({ id, type, at, row }) => ({ id, type, at, of: row.id })), mails: mails.map(({ to, about }) => ({ to, about })), may, ended: [...ended], webhook: hook.url,
    }),
    signIns: () => ({ account: DEV_STRIPE.account, key: stripeKey('adam'), signing_secret: DEV_STRIPE.signingSecret, api: `${around.at('api.stripe.com')}/v1`, people: Object.fromEntries(Object.entries(may).map(([key, permissions]) => [key, { key: stripeKey(key), permissions }])) }),
    guide: {
      follows: [`${DOCS}/api`, `${DOCS}/api/idempotent_requests`, `${DOCS}/refunds`, `${DOCS}/search`, `${DOCS}/webhooks`, `${DOCS}/keys/permissions-reference`, `${DOCS}/currencies`, `${DOCS}/error-codes`, `${DOCS}/payments/multicapture`],
      read: '2026-12-29',
      notPlayed: ['how a customer pays: the command pay says that somebody has', 'subscriptions, invoices, products, payouts and the balance', 'accounts that work for other accounts (Connect)', 'a search that is more than a minute behind', 'two requests that hold the same record (lock_timeout)', 'GET /v1/account, which most keys with chosen permissions may not ask'],
      refusals: [
        { what: 'A refund of more than what is left', answer: '400 "Refund amount (€60.00) is greater than unrefunded amount on charge (€50.00)"', document: `${DOCS}/api/refunds/create` },
        { what: 'A refund of a payment that went back already', answer: '400 charge_already_refunded', document: `${DOCS}/error-codes#charge-already-refunded` },
        { what: 'A refund of a payment that the customer disputes', answer: '400 charge_disputed', document: `${DOCS}/error-codes#charge-disputed` },
        { what: 'A refund of a payment that is only reserved', answer: '400', document: `${DOCS}/refunds#issue-refunds` },
        { what: 'The same key with another amount', answer: '400 idempotency_error', document: `${DOCS}/api/idempotent_requests` },
        { what: 'Cancelling a refund that is on its way', answer: '400', document: `${DOCS}/refunds#cancel-refund` },
        { what: 'A key without the permission', answer: "403 with the name of the permission, such as 'rak_charge_write'", document: `${DOCS}/keys/permissions-reference` },
        { what: 'A key that was taken back, or none', answer: '401', document: `${DOCS}/api/errors` },
        { what: 'Something with a number that is not there', answer: '404 resource_missing', document: `${DOCS}/error-codes#resource-missing` },
        { what: 'A field that the API does not know', answer: '400 parameter_unknown', document: `${DOCS}/error-codes#parameter-unknown` },
        { what: 'A search with AND and OR, with more than ten parts, or in a field that it does not know', answer: '400', document: `${DOCS}/search#search-query-language` },
        { what: 'More than 100 requests in a second, or 20 searches', answer: '429 rate_limit, and no Retry-After', document: `${DOCS}/rate-limits` },
      ],
    },
    commands: {
      app: {
        takes: '{ "request_url": "http://127.0.0.1:…" } says where the events go. An empty text: nowhere',
        run(input) { onlyFields(input, 'request_url'); hook.url = input.request_url === '' ? '' : appAddress(input.request_url, 'request_url') },
      },
      roll_secret: {
        takes: '{}: the secret of the address is changed, and for a day both sign ("Stripe generates one signature for each secret")',
        run(input) { onlyFields(input); hook.secrets = [`${DEV_STRIPE.signingSecret}-${hook.secrets.length + 1}`, hook.secrets[0]!]; return { secret: hook.secrets[0] } },
      },
      pay: {
        takes: '{ "customer": "kim", "coins"?: 12000, "currency"?: "eur", "order"?: "B-2027-20", "about"?: "An order", "by"?: "card" | "customer_balance", "reserve"?: true }: a customer pays in the shop, or only allows it',
        run(input) {
          onlyFields(input, 'customer', 'coins', 'currency', 'order', 'about', 'by', 'reserve')
          const { email } = customerOf(input.customer)
          const [coins, currency, order, by] = [coinsIn(input, 12_000), textIn(input, 'currency', 'eur').toLowerCase(), maybeText(input, 'order'), textIn(input, 'by', 'card')]
          if (!/^[a-z]{3}$/.test(currency)) throw new BadCommand('currency has three letters')
          const row = charge(customers.find((one) => !one.deleted && one.email.toLowerCase() === email) ?? null, coins, currency, { metadata: order === undefined ? {} : { order }, ...(input.about !== undefined && { description: textIn(input, 'about') }), ...(by !== 'card' && { id: newId('py'), payment_method_details: { type: by, [by]: {} } }), ...(input.reserve === true && { amount_captured: 0, captured: false, balance_transaction: null }) })
          happens('charge.succeeded', row)
          return { payment: row.id, intent: row.payment_intent }
        },
      },
      capture: {
        takes: '{ "payment": "B-2027-19", "coins"?: 5000, "more"?: true, "older"?: true }: the shop takes the money that is reserved, or a part. more: another part comes. older: the shop speaks a version of before 2025-03-31, and the rest counts as refunded',
        run(input) {
          onlyFields(input, 'payment', 'coins', 'more', 'older')
          const row = chargeMeant(input)
          const taken = row.amount_captured + coinsIn(input, row.amount - row.amount_captured)
          if (row.captured || taken > row.amount) throw new BadCommand('so much is not reserved')
          Object.assign(row, { amount_captured: taken, captured: input.more !== true, balance_transaction: newId('txn'), ...(input.older === true && { amount_refunded: row.amount - taken }) })
          if (row.captured) happens('charge.captured', row)
          return { payment: row.id }
        },
      },
      refund: {
        takes: '{ "payment": "B-2027-17", "coins"?: 1000, "reason"?: "duplicate" }: a colleague refunds in the Dashboard',
        run(input) {
          onlyFields(input, 'payment', 'coins', 'reason')
          const row = chargeMeant(input)
          try {
            return { refund: refundMade(new Map(Object.entries({ charge: row.id, amount: String(coinsIn(input, row.amount_captured - row.amount_refunded)), ...(input.reason !== undefined && { reason: textIn(input, 'reason') }) }))).id }
          } catch (error) {
            throw new BadCommand((error as Error).message)
          }
        },
      },
      refund_becomes: {
        takes: '{ "refund": "re_…", "status": "pending" | "succeeded" | "failed", "because"?: "lost_or_stolen_card" }: the bank of the customer answers',
        run(input) {
          onlyFields(input, 'refund', 'status', 'because')
          const row = refunds.find(({ id }) => id === input.refund)
          if (!row || ['failed', 'canceled'].includes(row.status)) throw new BadCommand('this refund is not there, or it is over')
          const status = textIn(input, 'status')
          if (!['pending', 'succeeded', 'failed'].includes(status)) throw new BadCommand('status is pending, succeeded or failed')
          if (status === 'failed') comesBack(row, 'failed', textIn(input, 'because', 'lost_or_stolen_card'))
          else Object.assign(row, { status, next_action: undefined })
          if (status === 'succeeded' && row.destination_details.card) Object.assign(row.destination_details.card, { reference: '74537604221222132710572', reference_status: 'available' })
          happens(status === 'failed' ? 'refund.failed' : 'refund.updated', row)
        },
      },
      dispute: {
        takes: '{ "payment": "B-2027-17", "reason"?: "product_not_received", "no_answer"?: true }: the customer complains at the bank. no_answer: the bank takes none',
        run(input) {
          onlyFields(input, 'payment', 'reason', 'no_answer')
          const row = chargeMeant(input)
          row.disputed = true
          const dispute = { id: newId('dp'), object: 'dispute', amount: row.amount_captured, balance_transactions: [], charge: row.id, created: second(), currency: row.currency, evidence: {}, evidence_details: { due_by: input.no_answer === true ? 0 : second() + 14 * DAY, has_evidence: false, past_due: false, submission_count: 0 }, is_charge_refundable: false, livemode: false, metadata: {}, payment_intent: row.payment_intent, reason: textIn(input, 'reason', 'product_not_received'), status: 'needs_response' }
          happens('charge.dispute.created', dispute)
          return { dispute: dispute.id }
        },
      },
      customer: {
        takes: '{ "customer": "kim", "name"?: "Kim Neu", "phone"?: "+49 30 0000009" }: a colleague changes a customer in the Dashboard',
        run(input) {
          onlyFields(input, 'customer', 'name', 'phone')
          const { email } = customerOf(input.customer)
          const row = customers.find((one) => !one.deleted && one.email.toLowerCase() === email)
          if (!row) throw new BadCommand('this customer is not there any more')
          Object.assign(row, { ...(input.name !== undefined && { name: textIn(input, 'name') }), ...(input.phone !== undefined && { phone: textIn(input, 'phone') }) })
          return { customer: row.id }
        },
      },
      balance: { takes: '{ "empty": true }: there is no money left at Stripe, so a refund to a card waits, and another one fails', run(input) { onlyFields(input, 'empty'); isEmpty = input.empty !== false } },
      search: { takes: '{ "on": false }: this account may not search, as one in India', run(input) { onlyFields(input, 'on'); canSearch = input.on !== false } },
      may: {
        takes: `{ "person": "eddie", "permissions": ["charge_read"] }: what the key of this person may do: ${STRIPE_PERMISSIONS.join(', ')}`,
        run(input) {
          onlyFields(input, 'person', 'permissions')
          const { key } = personOf(input.person)
          if (!Array.isArray(input.permissions) || input.permissions.some((one) => !STRIPE_PERMISSIONS.includes(one as Permission))) throw new BadCommand(`permissions is a list of ${STRIPE_PERMISSIONS.join(', ')}`)
          may[key] = input.permissions as Permission[]
        },
      },
      revoke: { takes: '{ "person": "adam" }: the key of this person is taken back', run(input) { onlyFields(input, 'person'); ended.add(personOf(input.person).key) } },
    },
    messages: () => mails.map(({ to, about, at }) => ({ at: new Date(at * 1_000).toISOString(), from: 'Stripe', place: `mail to ${to}`, text: about })),
    begin(start) {
      if (!isRecord(start) || Object.keys(start).join() !== 'payments' || !Array.isArray(start.payments) || start.payments.some((one) => !isRecord(one))) throw new BadCommand('stripe begins with { "payments": [{ "customer": "kim", "coins": 12000, "currency": "eur", "order": "B-1" }] }')
      ;[charges, refunds, events] = [[], [], []]
      for (const one of start.payments as Input[]) {
        onlyFields(one, 'customer', 'coins', 'currency', 'order')
        const { email } = customerOf(one.customer)
        // an hour ago, so that the search knows them
        charge(customers.find((row) => row.email.toLowerCase() === email) ?? null, coinsIn(one, 12_000), textIn(one, 'currency', 'eur').toLowerCase(), { created: second() - HOUR, metadata: one.order === undefined ? {} : { order: textIn(one, 'order') } })
      }
    },
    reset,
  }
}

/** "The signed_payload string is created by concatenating the timestamp, the character . and the actual JSON payload", as HMAC-SHA256 in hex. */
export const stripeSignature = (time: number, body: string, secret: string): string => createHmac('sha256', secret).update(`${time}.${body}`).digest('hex')
