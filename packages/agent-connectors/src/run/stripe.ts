/**
 * Stripe: customers, payments and refunds, over its API version 1.
 *
 * - How long a key holds: https://docs.stripe.com/api/idempotent_requests. At least 24 hours, and then the same key makes a second refund
 * - What may be refunded: https://docs.stripe.com/refunds#issue-refunds
 * - Amounts: https://docs.stripe.com/currencies
 *
 * What a person knows as a payment is a charge here (`ch_…`, or `py_…` for some ways of paying). A shop often keeps the number of the intent in front of
 * it (`pi_…`), so both are taken, and a refund always goes to the charge.
 *
 * Three rules for refunds:
 *
 * - The payment is read right before. Nothing goes out that is more than what is left, in another currency, or with a part of its smallest coin.
 * - Our key stands in the refund too (`nexgile_key`). So a refund whose answer was lost is found again after days, when Stripe has forgotten the key.
 * - When two people refund at the same moment, both rules above hold for each of them, and Stripe refuses the second one.
 */
import { BadInput, ChangedThere, NotDone } from '../calls/fill.ts'
import { type Json, type JsonObject, isObject } from '../json.ts'
import { got, instant, type Query, refusalIn, timeIn } from './asking.ts'
import { isText } from './common.ts'
import type { AppFunction, FunctionParts } from './index.ts'
import { amountFrom, amountOf, currencyOf, fromCoins, inCoins, quantityFrom } from './money.ts'

// ── Amounts ─────────────────────────────────────────────────────────────────────────────────

/**
 * https://docs.stripe.com/currencies#zero-decimal. The króna and the shilling of Uganda have no coins, and Stripe counts them in hundredths all the same.
 * The other way round, it counts the ariary in whole ones.
 */
const WHOLE = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'])
/** The last of the three places is always 0: the networks of the cards know only two. */
const THOUSANDTHS = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND'])
const coinPlaces = (currency: string): number => (WHOLE.has(currency) ? 0 : THOUSANDTHS.has(currency) ? 3 : 2)
const currencyIn = (value: Json | undefined): string => String(value).toUpperCase()

const amountIn = (coins: Json | bigint | undefined, currency: string): string | null => amountFrom(fromCoins(coins, coinPlaces(currency)), currency)
/** An amount of an input as Stripe counts it. One that it cannot count is refused. */
function coinsOf(value: Json | undefined, currency: string, name: string): bigint {
  const amount = quantityFrom(amountOf(value, currency, name))!
  const places = coinPlaces(currency)
  if ((amount.split('.')[1]?.length ?? 0) > places) throw new BadInput(`"${name}" has a part of a coin, and Stripe takes ${currency} only in whole ones. Nothing is rounded here.`)
  const coins = inCoins(amount, places)
  if (places === 3 && coins % 10n !== 0n) throw new BadInput(`"${name}" has three places, and Stripe takes ${currency} only with a 0 at the third one. Nothing is rounded here.`)
  return coins
}

// ── Questions ───────────────────────────────────────────────────────────────────────────────

const [PAGE, MOST_PAGES] = [100, 50]
type Wanted = (row: JsonObject) => boolean

/** The newest first, page by page, until there are `most` that are wanted. */
async function pages(parts: Pick<FunctionParts, 'ask'>, path: string, query: Query, most: number, isWanted: Wanted | undefined, next: (answer: JsonObject, rows: JsonObject[]) => Query): Promise<JsonObject[]> {
  const found: JsonObject[] = []
  let after: Query = {}
  for (let page = 1; ; page++) {
    const answer = (await got(parts, path, { query: { ...query, limit: isWanted ? PAGE : Math.min(PAGE, most), ...after } })) as JsonObject
    const rows = answer.data
    if (!Array.isArray(rows)) throw new TypeError('no list')
    found.push(...(rows as JsonObject[]).filter(isWanted ?? (() => true)))
    if (answer.has_more !== true || rows.length === 0 || found.length >= most || page === MOST_PAGES) return found.slice(0, most)
    after = next(answer, rows as JsonObject[])
  }
}
const listed = (parts: Pick<FunctionParts, 'ask'>, path: string, query: Query, most: number, isWanted?: Wanted): Promise<JsonObject[]> => pages(parts, path, query, most, isWanted, (_, rows) => ({ starting_after: String(rows.at(-1)!.id) }))
const searched = (parts: Pick<FunctionParts, 'ask'>, path: string, clauses: readonly string[], most: number, isWanted?: Wanted): Promise<JsonObject[]> => pages(parts, `${path}/search`, { query: clauses.join(' AND ') }, most, isWanted, (answer) => ({ page: String(answer.next_page) }))

/** https://docs.stripe.com/search#quotes says how a quotation mark is written, and nothing about the sign in front of it. */
function quoted(value: string): string {
  if (value.includes('\\')) throw new BadInput('The search of Stripe takes no "\\". Look for something without it.')
  return `"${value.replaceAll('"', '\\"')}"`
}
const seconds = (value: Json | undefined, name: string): number => Math.floor(timeIn(value, name) / 1_000)
/** A change goes as a form. `once`: with our key, so that a second one with it does nothing. */
const changed = async (parts: Pick<FunctionParts, 'ask'>, path: string, values: JsonObject, body: JsonObject, once = false): Promise<JsonObject> =>
  (await parts.ask({ method: 'POST', path, as: 'form', ...(once && { headers: { 'Idempotency-Key': '${run.uuid}' } }), body: '${input.body}' }, { ...values, body })).value as JsonObject

/** Stripe has no version of a record, so what is in it is its version. */
async function versionOf(what: Json): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(what)))
  return [...new Uint8Array(digest)].slice(0, 16).map((one) => one.toString(16).padStart(2, '0')).join('')
}
async function held({ run }: Pick<FunctionParts, 'run'>, what: string, now: Json): Promise<void> {
  if (isText(run.version ?? undefined) && run.version !== (await versionOf(now))) throw new ChangedThere(`Somebody has changed this ${what} in Stripe since it was read. Read it again.`)
}

// ── Own fields ──────────────────────────────────────────────────────────────────────────────

/** Our key, where Stripe keeps the fields of the company. Nobody else sees it there or writes it. */
const MARK = 'nexgile_key'
const madeWith = ({ run }: Pick<FunctionParts, 'run'>) => (row: JsonObject): boolean => isObject(row.metadata) && row.metadata[MARK] === run.uuid
const fieldsIn = (metadata: Json | undefined): JsonObject[] => (isObject(metadata) ? Object.entries(metadata) : []).filter(([name]) => name !== MARK).map(([name, value]) => ({ name, value: value! })).sort((a, b) => (a.name < b.name ? -1 : 1))
function fieldsOf({ fields }: JsonObject): Array<{ name: string; value: string }> {
  const all = (Array.isArray(fields) ? (fields as Array<{ name: string; value: string }>) : []).map(({ name, value }) => ({ name: name.trim(), value }))
  const wrong = all.find(({ name }) => name === '' || name === MARK || /[[\]]/.test(name))
  if (wrong) throw new BadInput(`Stripe takes no field with the name "${wrong.name}".`)
  if (new Set(all.map(({ name }) => name)).size < all.length) throw new BadInput('A field stands twice in "fields".')
  return all
}
const asMetadata = (input: JsonObject): JsonObject => Object.fromEntries(fieldsOf(input).map(({ name, value }) => [name, value]))
/** An empty value takes a field away. */
const areWritten = (input: JsonObject, metadata: Json | undefined): boolean => fieldsOf(input).every(({ name, value }) => ((isObject(metadata) ? metadata[name] : undefined) ?? '') === value)
const byFields = (input: JsonObject): string[] => fieldsOf(input).map(({ name, value }) => `metadata[${quoted(name)}]:${quoted(value)}`)

// ── Customers ───────────────────────────────────────────────────────────────────────────────

const PLAIN = { name: 'name', mail: 'email', phone: 'phone', about: 'description' } as const
const ADDRESS = { street: 'line1', street2: 'line2', postalCode: 'postal_code', city: 'city', region: 'state', country: 'country' } as const
const textOf = (value: Json | undefined): string | null => (isText(value) ? value : null)
const from = (row: JsonObject, names: Readonly<Record<string, string>>): JsonObject => Object.fromEntries(Object.entries(names).map(([ours, theirs]) => [ours, textOf(row[theirs])]))
function timeOf(value: Json | undefined): string {
  // every record of Stripe says when it was made, so what does not is none
  if (!Number.isSafeInteger(value)) throw new TypeError('no record')
  return instant((value as number) * 1_000)
}

function customerFrom(row: JsonObject): JsonObject {
  const currency = textOf(row.currency)?.toUpperCase() ?? null
  return { customer: row.id!, ...from(row, PLAIN), ...from(isObject(row.address) ? row.address : {}, ADDRESS), currency, balance: currency === null ? null : amountIn(row.balance, currency), isBehind: row.delinquent === true, fields: fieldsIn(row.metadata), madeAt: timeOf(row.created) }
}

const findCustomers: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const mail = isText(input.mail) ? input.mail.trim() : null
  const since = isText(input.madeSince) ? seconds(input.madeSince, 'madeSince') : null
  const clauses = [
    ...(mail === null ? [] : [`email:${quoted(mail)}`]), ...(isText(input.name) ? [`name~${quoted(input.name.trim())}`] : []), ...(isText(input.phone) ? [`phone:${quoted(input.phone.trim())}`] : []),
    ...byFields(input), ...(since === null ? [] : [`created>=${since}`]),
  ]
  // "email" of the search finds longer ones too that have these words in them
  const isTheirs: Wanted | undefined = mail === null ? undefined : (row) => String(row.email).toLowerCase() === mail.toLowerCase()
  const search = async (): Promise<Json> => ({ customers: (await searched(parts, '/customers', clauses, limit + 1, isTheirs)).map(customerFrom) })
  const isSearch = clauses.length > (since === null ? 0 : 1)
  if (isSearch && !(mail !== null && clauses.length === 1)) return search()
  const exact = await listed(parts, '/customers', { email: mail, 'created[gte]': since }, limit + 1)
  if (exact.length > 0 || mail === null) return { customers: exact.map(customerFrom) }
  try {
    // the list minds capitals
    return await search()
  } catch (error) {
    if (refusalIn(error) === null) throw error
    note('Stripe does not let this account search, so only an address with the same capitals was looked for.')
    return { customers: [] }
  }
}

function numberIn(value: Json | undefined, name: string, kinds: readonly string[]): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!new RegExp(`^(${kinds.join('|')})_[A-Za-z0-9_]{1,250}$`).test(text)) throw new BadInput(`"${name}" has to be a number of Stripe such as "${kinds[0]}_…".`)
  return text
}
const customerNumber = (input: JsonObject): string => numberIn(input.customer, 'customer', ['cus'])
async function customerRow(parts: FunctionParts, customer: string): Promise<JsonObject> {
  const row = (await got(parts, '/customers/{customer}', { values: { customer } })) as JsonObject
  if (row.deleted === true) throw new BadInput(`Somebody has deleted the customer ${customer} in Stripe.`)
  return row
}
const readCustomer: AppFunction = async (parts) => {
  const customer = customerFrom(await customerRow(parts, customerNumber(parts.input)))
  return { ...customer, version: await versionOf(customer) }
}

const isFilled = ({ input }: Pick<FunctionParts, 'input'>, ...but: string[]): boolean => Object.entries(input).some(([name, value]) => !but.includes(name) && value !== undefined && (!Array.isArray(value) || value.length > 0))
/** What an input says of a customer. Nothing (null) empties a field, which is an empty text here. */
const written = (input: JsonObject, names: Readonly<Record<string, string>>): JsonObject => Object.fromEntries(Object.entries(names).flatMap(([ours, theirs]) => (input[ours] === undefined ? [] : [[theirs, input[ours] ?? '']])))
const countryIn = ({ country }: JsonObject): void => {
  if (isText(country) && !/^[A-Za-z]{2}$/.test(country)) throw new BadInput('"country" has to be a country in two letters, such as "DE".')
}

const makeCustomer: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  if (!isText(input.name) && !isText(input.mail)) throw new BadInput('Say at least the name or the mail address.')
  countryIn(input)
  const [address, metadata] = [written(input, ADDRESS), asMetadata(input)]
  if (known !== null) {
    // after a day Stripe has forgotten our key, and by then its search has the customer
    const made = await searched(parts, '/customers', [`metadata["${MARK}"]:${quoted(parts.run.uuid!)}`], 1).catch((error: unknown) => {
      if (refusalIn(error) === null) throw error
      return []
    })
    if (made[0]) return { customer: made[0].id! }
  } else await writeDown({ asked: true })
  const row = await changed(parts, '/customers', {}, { ...written(input, PLAIN), ...(Object.keys(address).length > 0 && { address }), metadata: { ...metadata, [MARK]: parts.run.uuid! } }, true)
  return { customer: row.id! }
}

const changeCustomer: AppFunction = async (parts) => {
  const { input } = parts
  if (!isFilled(parts, 'customer')) throw new BadInput('Say what is to be changed.')
  countryIn(input)
  const [customer, metadata, address] = [customerNumber(input), asMetadata(input), written(input, ADDRESS)]
  const before = customerFrom(await customerRow(parts, customer))
  await held(parts, 'customer', before)
  // an address goes as a whole, so what is not named goes back as it was
  const whole = Object.fromEntries(Object.entries(ADDRESS).map(([ours, theirs]) => [theirs, address[theirs] ?? before[ours] ?? '']))
  await changed(parts, '/customers/{customer}', { customer }, { ...written(input, PLAIN), ...(Object.keys(address).length > 0 && { address: whole }), ...(Object.keys(metadata).length > 0 && { metadata }) })
  return { customer }
}
const customerChanged: AppFunction = async (parts) => {
  const { input } = parts
  const customer = customerNumber(input)
  const row = await customerRow(parts, customer)
  const there = customerFrom(row)
  const isSame = [...Object.keys(PLAIN), ...Object.keys(ADDRESS)].every((name) => input[name] === undefined || (there[name] ?? '') === (input[name] ?? ''))
  return { found: isSame && areWritten(input, row.metadata) ? [{ customer }] : [] }
}
const deleteCustomer: AppFunction = async (parts) => {
  const customer = customerNumber(parts.input)
  await held(parts, 'customer', customerFrom(await customerRow(parts, customer)))
  await parts.ask({ method: 'DELETE', path: '/customers/{customer}' }, { customer })
  return { customer }
}
const customerDeleted: AppFunction = async (parts) => {
  const customer = customerNumber(parts.input)
  const row = (await got(parts, '/customers/{customer}', { values: { customer } })) as JsonObject
  return { found: row.deleted === true ? [{ customer }] : [] }
}

// ── Payments ────────────────────────────────────────────────────────────────────────────────

const coins = (value: Json | undefined): bigint => BigInt(Number.isSafeInteger(value) ? (value as number) : 0)
/** A shop that sends in parts takes the money in parts, and may refund what it has before the last one: https://docs.stripe.com/payments/multicapture#refunds */
const takenOf = (charge: JsonObject): bigint => (charge.status === 'succeeded' ? coins(charge.amount_captured) : 0n)
/**
 * Where only a part was taken by a program that still speaks a version of before 2025-03-31, Stripe counts the rest as refunded. Then less is said here
 * than could be refunded, and never more: https://support.stripe.com/questions/changes-to-balance-transaction-behavior-for-partial-capture-and-payment-cancellation-flows
 */
const wentBack = (charge: JsonObject): bigint => { const [taken, back] = [takenOf(charge), coins(charge.amount_refunded)]; return back < taken ? back : taken }
const leftOf = (charge: JsonObject): bigint => takenOf(charge) - wentBack(charge)
const stateOf = (charge: JsonObject): string => (charge.status !== 'succeeded' ? String(charge.status) : takenOf(charge) > 0n ? 'done' : 'not_taken')

function paymentFrom(charge: JsonObject): JsonObject {
  const currency = currencyIn(charge.currency)
  const payer = isObject(charge.billing_details) ? charge.billing_details : {}
  const how = isObject(charge.payment_method_details) ? charge.payment_method_details : {}
  const card = isText(how.type) && isObject(how[how.type]) ? (how[how.type] as JsonObject) : {}
  const money = (value: bigint | Json | undefined) => amountIn(value, currency)
  return {
    payment: charge.id!, intent: textOf(charge.payment_intent), currency, amount: money(charge.amount), paid: money(takenOf(charge)), refunded: money(wentBack(charge)), left: money(leftOf(charge)), state: stateOf(charge), isDisputed: charge.disputed === true,
    customer: textOf(charge.customer), name: textOf(payer.name), mail: textOf(payer.email) ?? textOf(charge.receipt_email), about: textOf(charge.description), method: textOf(how.type), cardBrand: textOf(card.brand), cardEnds: textOf(card.last4), fields: fieldsIn(charge.metadata), receipt: textOf(charge.receipt_url), madeAt: timeOf(charge.created),
  }
}
/** What a refund rests on. The page with the receipt can have another address each time. */
const seenOf = (charge: JsonObject): JsonObject => { const { receipt: _, ...payment } = paymentFrom(charge); return payment }

const findPayments: AppFunction = async (parts) => {
  const { input, limit } = parts
  const [after, before] = [isText(input.madeFrom) ? seconds(input.madeFrom, 'madeFrom') : null, isText(input.madeTo) ? seconds(input.madeTo, 'madeTo') : null]
  const customer = isText(input.customer) ? customerNumber(input) : null
  const intent = isText(input.intent) ? numberIn(input.intent, 'intent', ['pi']) : null
  const currency = isText(input.currency) ? currencyOf(input.currency) : null
  if (isText(input.amount) && currency === null) throw new BadInput('Say the "currency" of the amount too.')
  const ends = isText(input.cardEnds) ? input.cardEnds.trim() : null
  if (ends !== null && !/^\d{4}$/.test(ends)) throw new BadInput('"cardEnds" has to be four digits.')
  const clauses = [
    ...(isText(input.amount) ? [`amount=${coinsOf(input.amount, currency!, 'amount')}`] : []), ...(currency === null ? [] : [`currency:${quoted(currency.toLowerCase())}`]),
    ...(ends === null ? [] : [`payment_method_details.card.last4:${quoted(ends)}`]), ...(typeof input.isDisputed === 'boolean' ? [`disputed:"${input.isDisputed}"`] : []), ...byFields(input),
  ]
  if (clauses.length === 0) return { payments: (await listed(parts, '/charges', { customer, payment_intent: intent, 'created[gte]': after, 'created[lt]': before }, limit + 1)).map(paymentFrom) }
  if (intent !== null) throw new BadInput('"intent" names one payment, and goes only with the customer and the time.')
  const all = [...clauses, ...(customer === null ? [] : [`customer:${quoted(customer)}`]), ...(after === null ? [] : [`created>=${after}`]), ...(before === null ? [] : [`created<${before}`])]
  if (all.length > 10) throw new BadInput('Stripe looks for at most ten things at once.')
  return { payments: (await searched(parts, '/charges', all, limit + 1)).map(paymentFrom) }
}

async function chargeOf(parts: FunctionParts): Promise<JsonObject> {
  const payment = numberIn(parts.input.payment, 'payment', ['ch', 'py', 'pi'])
  if (!payment.startsWith('pi_')) return (await got(parts, '/charges/{payment}', { values: { payment } })) as JsonObject
  // each card that was tried has a charge of its own, and one of them can have worked
  const all = await listed(parts, '/charges', { payment_intent: payment }, PAGE)
  const charge = all.find(({ status }) => status === 'succeeded') ?? all[0]
  if (!charge) throw new BadInput(`Nobody has paid ${payment} yet.`)
  return charge
}
const readPayment: AppFunction = async (parts) => {
  const charge = await chargeOf(parts)
  return { ...paymentFrom(charge), version: await versionOf(seenOf(charge)) }
}
const changePayment: AppFunction = async (parts) => {
  const { input } = parts
  if (!isFilled(parts, 'payment')) throw new BadInput('Say what is to be changed.')
  const metadata = asMetadata(input)
  const charge = await chargeOf(parts)
  await held(parts, 'payment', seenOf(charge))
  await changed(parts, '/charges/{payment}', { payment: charge.id! }, { ...written(input, { about: 'description' }), ...(Object.keys(metadata).length > 0 && { metadata }) })
  return { payment: charge.id! }
}
const paymentChanged: AppFunction = async (parts) => {
  const { input } = parts
  const charge = await chargeOf(parts)
  const isSame = (input.about === undefined || (textOf(charge.description) ?? '') === (input.about ?? '')) && areWritten(input, charge.metadata)
  return { found: isSame ? [{ payment: charge.id! }] : [] }
}

// ── Refunds ─────────────────────────────────────────────────────────────────────────────────

const REFUND_STATES: Readonly<Record<string, string>> = { succeeded: 'done', pending: 'pending', requires_action: 'needs_customer', failed: 'failed', canceled: 'cancelled' }
function refundFrom(row: JsonObject): JsonObject {
  const currency = currencyIn(row.currency)
  const goes = isObject(row.destination_details) ? row.destination_details : {}
  const way = isText(goes.type) && isObject(goes[goes.type]) ? (goes[goes.type] as JsonObject) : {}
  return { refund: row.id!, payment: textOf(row.charge), intent: textOf(row.payment_intent), currency, amount: amountIn(row.amount, currency), state: REFUND_STATES[String(row.status)] ?? 'pending', reason: textOf(row.reason), failedBecause: textOf(row.failure_reason), reference: textOf(way.reference), fields: fieldsIn(row.metadata), madeAt: timeOf(row.created) }
}
const findRefunds: AppFunction = async (parts) => {
  const { input, limit } = parts
  const payment = isText(input.payment) ? numberIn(input.payment, 'payment', ['ch', 'py', 'pi']) : null
  const query = { ...(payment !== null && { [payment.startsWith('pi_') ? 'payment_intent' : 'charge']: payment }), 'created[gte]': isText(input.madeFrom) ? seconds(input.madeFrom, 'madeFrom') : null, 'created[lt]': isText(input.madeTo) ? seconds(input.madeTo, 'madeTo') : null }
  const asked = { state: isText(input.state) ? input.state : null, fields: fieldsOf(input) }
  // Stripe has no search for refunds
  const isWanted: Wanted | undefined = asked.state === null && asked.fields.length === 0 ? undefined : (row) => (asked.state === null || refundFrom(row).state === asked.state) && asked.fields.every(({ name, value }) => isObject(row.metadata) && row.metadata[name] === value)
  const rows = await listed(parts, '/refunds', query, limit + 1, isWanted)
  return { refunds: rows.map(refundFrom) }
}
const refundNumber = (input: JsonObject): string => numberIn(input.refund, 'refund', ['re', 'pyr'])
const refundRow = async (parts: FunctionParts): Promise<JsonObject> => (await got(parts, '/refunds/{refund}', { values: { refund: refundNumber(parts.input) } })) as JsonObject
const readRefund: AppFunction = async (parts) => refundFrom(await refundRow(parts))

/** A refund that Stripe has made and that has failed at once gave nobody any money. */
function madeRefund(row: JsonObject, payment: Json, left: bigint): JsonObject {
  const { refund, currency, amount, state, failedBecause } = refundFrom(row)
  if (state === 'failed' || state === 'cancelled') throw new NotDone(`Stripe has made the refund ${String(refund)}, and it failed${failedBecause === null ? '' : `: ${String(failedBecause)}`}. The customer gets nothing from it.`)
  return { refund: refund!, payment, currency: currency!, amount: amount!, state: state!, left: amountIn(left, String(currency)) }
}
const makeRefund: AppFunction = async (parts) => {
  const { input, run } = parts
  const wanted = currencyOf(input.currency)
  const asked = coinsOf(input.amount, wanted, 'amount')
  if (asked <= 0n) throw new BadInput('"amount" has to be above zero.')
  const metadata = asMetadata(input)
  const charge = await chargeOf(parts)
  const payment = charge.id!
  const left = leftOf(charge)
  // when the answer was lost, or the program ended behind it, the refund is there already
  const [made] = await listed(parts, '/refunds', { charge: String(payment) }, 1, madeWith(parts))
  if (made) return madeRefund(made, payment, left)
  await held(parts, 'payment', seenOf(charge))
  const currency = currencyIn(charge.currency)
  const says = (amount: bigint | Json | undefined) => `${amountIn(amount, currency)} ${currency}`
  const state = stateOf(charge)
  if (state !== 'done') throw new BadInput(state === 'not_taken' ? 'This payment was allowed, and no money was taken, so there is nothing to refund.' : `Nothing was taken with this payment, so there is nothing to refund. Its state is "${state}".`)
  if (wanted !== currency) throw new BadInput(`This payment was made in ${currency}, and the refund is in ${wanted}. Nothing was refunded.`)
  if (asked > left) throw new BadInput(`${left === 0n ? 'Nothing' : `Only ${says(left)}`} can still be refunded of this payment, and ${says(asked)} are asked for: ${says(takenOf(charge))} were paid, and ${says(wentBack(charge))} went back. Nothing was refunded.`)
  const row = await changed(parts, '/refunds', {}, { charge: payment, amount: String(asked), ...(isText(input.reason) && { reason: input.reason }), ...(isText(input.askAt) && { instructions_email: input.askAt.trim() }), metadata: { ...metadata, [MARK]: run.uuid! } }, true)
  return madeRefund(row, payment, left - asked)
}
const cancelRefund: AppFunction = async (parts) => {
  const row = await refundRow(parts)
  if (row.status !== 'requires_action') throw new BadInput(`Only a refund that waits for the customer can be cancelled. The state of this one is "${String(refundFrom(row).state)}".`)
  await changed(parts, '/refunds/{refund}/cancel', { refund: row.id! }, {})
  return { refund: row.id! }
}
const refundCancelled: AppFunction = async (parts) => {
  const { id, status } = await refundRow(parts)
  return { found: status === 'canceled' ? [{ refund: id! }] : [] }
}

// ── What is new ─────────────────────────────────────────────────────────────────────────────

/** Stripe keeps what has happened for 30 days: https://docs.stripe.com/api/events. What it says of a record is how it was at that moment. */
const told = (types: readonly string[], entryFrom: (row: JsonObject) => JsonObject | null): AppFunction => async (parts) => {
  const { input, run, limit } = parts
  const currency = isText(input.currency) ? currencyOf(input.currency) : null
  const customer = isText(input.customer) ? customerNumber(input) : null
  const rowOf = (event: JsonObject): JsonObject => (event.data as { object: JsonObject }).object
  const events = await listed(parts, '/events', { 'types[]': types, 'created[gte]': seconds(run.since, 'since'), 'created[lt]': seconds(run.until, 'until') }, limit + 1, (event) => {
    const entry = entryFrom(rowOf(event))
    return entry !== null && (currency === null || entry.currency === currency) && (customer === null || entry.customer === customer)
  })
  return { entries: events.map((event) => ({ ...entryFrom(rowOf(event))!, at: timeOf(event.created) })) }
}
const disputeFrom = (row: JsonObject): JsonObject => {
  const currency = currencyIn(row.currency)
  const until = isObject(row.evidence_details) ? row.evidence_details.due_by : null
  // 0: the bank takes no answer
  return { dispute: row.id!, payment: textOf(row.charge), intent: textOf(row.payment_intent), currency, amount: amountIn(row.amount, currency), reason: String(row.reason), answerUntil: typeof until === 'number' && until > 0 ? timeOf(until) : null }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-customers': findCustomers, 'read-customer': readCustomer, 'make-customer': makeCustomer, 'change-customer': changeCustomer, 'customer-changed': customerChanged, 'delete-customer': deleteCustomer, 'customer-deleted': customerDeleted,
  'find-payments': findPayments, 'read-payment': readPayment, 'change-payment': changePayment, 'payment-changed': paymentChanged,
  'find-refunds': findRefunds, 'read-refund': readRefund, 'make-refund': makeRefund, 'cancel-refund': cancelRefund, 'refund-cancelled': refundCancelled,
  'payments-received': told(['charge.succeeded', 'charge.captured'], (charge) => (stateOf(charge) === 'done' ? paymentFrom(charge) : null)), 'refunds-failed': told(['refund.failed'], refundFrom), 'disputes-opened': told(['charge.dispute.created'], disputeFrom),
}
