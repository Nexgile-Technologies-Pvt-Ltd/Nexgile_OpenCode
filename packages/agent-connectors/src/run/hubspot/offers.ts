/**
 * Products, the lines of deals and quotes, and quotes with their people, their sums and their link.
 *
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/objects/products/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/objects/line-items/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/objects/quotes/guide
 *
 * "Line items belong to one single parent object", so a quote gets lines of its own, also when they are those of its deal. A quote is made first and its
 * lines after it, because only then they can be found again when an answer was lost: the quote by our number, and each line by its place in the quote.
 *
 * A quote is shared with a change of its state. From then on everybody with the link can read it, so a person sees before what stands in it, and it is
 * read once more behind that: when it is not what the person has seen, it goes back.
 */
import { BadInput, ChangedThere, NotReady, NotYet } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { preparedOnce, refusalIn } from '../asking.ts'
import { inAnswer, isSameText, isText, NOTHING_BEGUN, stillComing, textOrNull, versionOf } from '../common.ts'
import type { AppFunction, FunctionParts, Prepare, PrepareParts } from '../index.ts'
import { amountFrom, compared, quantityFrom, quantityOf } from '../money.ts'
import type { Show, ShownPart } from '../shown.ts'
import { nameFrom } from './kinds.ts'
import { asItWasRead, type Asks, beside, CRM, currencyHere, HUBSPOT_MARK, inParts, is, type Kind, link, listOf, MOST_FOUND, namesOf, numberOf, numbersOf, once, readAll, type Row, said, searched, since, textOr, time, usualOf, withOwn, written } from './shared.ts'
import { type Line, percentOf, priceOf, type Sum, sumOf, sumsOf } from './sums.ts'

const PRODUCT: Kind = {
  one: 'product', many: 'products', title: 'Product', changed: 'hs_lastmodifieddate', belongsTo: {},
  fields: { name: 'name', number: 'hs_sku', about: 'description', price: 'price', cost: 'hs_cost_of_goods_sold', every: 'recurringbillingfrequency', lasts: 'hs_recurring_billing_period', address: 'hs_url' },
}
const LINE: Kind = {
  one: 'lineItem', many: 'line_items', title: 'Line item', changed: 'hs_lastmodifieddate', belongsTo: { deal: 20, quote: 68 },
  fields: { name: 'name', number: 'hs_sku', about: 'description', product: 'hs_product_id', quantity: 'quantity', price: 'price', discountPercent: 'hs_discount_percentage', discountEach: 'discount', taxRate: 'hs_tax_rate_group_id', every: 'recurringbillingfrequency', lasts: 'hs_recurring_billing_period' },
}
const QUOTE: Kind = {
  one: 'quote', many: 'quotes', title: 'Quote', changed: 'hs_lastmodifieddate', belongsTo: { deal: 64, contact: 69, company: 71 },
  fields: { title: 'hs_title', expiresOn: 'hs_expiration_date', letter: 'hs_cover_letter', comments: 'hs_comments', terms: 'hs_terms', acceptedBy: 'hs_acceptance_method', payWithinDays: 'hs_net_payment_terms', owner: 'hubspot_owner_id' },
}
/** The order of the lines as the customer reads them. */
const PLACE = 'hs_position_on_quote'
const LINE_CURRENCY = 'hs_line_item_currency_code'
const [SIGNER, TEMPLATE, LINE_TO_QUOTE] = [702, 286, 68]

/** Prices and shares as somebody writes them, each a number before anything leaves. A price is never below zero. */
function amounts(input: JsonObject): JsonObject {
  const { price, cost, discountEach, discountPercent, quantity } = input
  if (discountEach !== undefined && discountPercent !== undefined && discountEach !== null && discountPercent !== null) throw new BadInput('Say a discount in percent or for each piece, and not both.')
  if (isText(input.lasts) && !/^P[1-9]\d{0,3}[YMWD]$/.test(input.lasts)) throw new BadInput('"lasts" has to be a time such as "P12M" for twelve months, or "P2Y" for two years.')
  const checked = said({
    ...input, price: price && priceOf(price, 'price'), cost: cost && priceOf(cost, 'cost'), discountEach: discountEach && priceOf(discountEach, 'discountEach'),
    discountPercent: discountPercent && percentOf(discountPercent, 'discountPercent'), quantity: quantity && quantityOf(quantity, 'quantity'),
  })
  // the one takes the place of the other
  return { ...checked, ...(isText(checked.discountPercent) && { discountEach: null }), ...(isText(checked.discountEach) && { discountPercent: null }) }
}
/** Those that a line can take: one that is not used any more is still known to HubSpot. */
async function checkRates(parts: Asks, wanted: ReadonlyArray<Json | undefined>, bad: (at: number, words: string) => Error = (_, words) => new BadInput(words)): Promise<void> {
  if (!wanted.some(isText)) return
  const rates = new Set((await taxRates(parts)).filter(({ active }) => active).map(({ id }) => String(id)))
  for (const [at, one] of wanted.entries()) if (isText(one) && !rates.has(one)) throw bad(at, `HubSpot has no tax rate ${one} that can be used. "list-tax-rates" says which there are.`)
}
/** The company's own fields of an input. None of them is one that the input fills by itself, which is said before anything is asked. */
const ownFields = (kind: Kind, input: JsonObject): JsonObject => (withOwn(usualOf(kind, input), input.more), isObject(input.more) ? input.more : {})
const valuesOf = (kind: Kind, parts: PrepareParts, isNew: boolean): Promise<Record<string, string>> => written(parts, kind.many, withOwn(usualOf(kind, isNew ? withoutNothing(amounts(parts.input)) : amounts(parts.input)), parts.input.more), { isNew })
const withoutNothing = (input: JsonObject): JsonObject => Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null))

// ── Products ──────────────────────────────────────────────────────────────────────────────────

const productOf = ({ id, properties: at, createdAt, updatedAt }: Row, currency: string): JsonObject => ({
  product: id, name: textOr(at.name), number: textOr(at.hs_sku), about: textOr(at.description), price: amountFrom(at.price, currency), cost: amountFrom(at.hs_cost_of_goods_sold, currency), currency,
  every: textOr(at.recurringbillingfrequency), lasts: textOr(at.hs_recurring_billing_period), address: textOr(at.hs_url), madeAt: createdAt, changedAt: updatedAt, properties: at,
})
/** What somebody looks for: words, a number of an article, and since when. */
function conditions(kind: Kind, input: JsonObject, more: JsonObject[] = []): { words?: string; filters: JsonObject[] } {
  const filters = [...more]
  if (isText(input.changedSince)) filters.push(since(kind.changed, time(input.changedSince)))
  if (isText(input.madeSince)) filters.push(since('createdate', time(input.madeSince)))
  return { filters, ...(isText(input.words) && { words: input.words }) }
}
const findProducts: AppFunction = async (parts) => {
  const { input, limit } = parts
  const names = await namesOf(PRODUCT.many, Object.values(PRODUCT.fields), parts)
  const found = await searched(parts, PRODUCT.many, { ...conditions(PRODUCT, input, isText(input.number) ? [is('hs_sku', input.number.trim())] : []), names, sort: 'createdate' }, limit)
  const currency = found.length === 0 ? '' : await currencyHere(parts)
  return { products: found.map((one) => productOf(one, currency)) }
}
const recordOf = async ({ ask }: Asks, object: string, id: string, names: readonly string[], associations: readonly string[] = []): Promise<Row> =>
  (await ask({ method: 'GET', path: `${CRM}/{object}/{id}`, query: { properties: '${input.names}', associations: '${input.associations}' } }, { object, id, names: names.join(','), ...(associations.length > 0 && { associations: associations.join(',') }) })).value as unknown as Row
const readProduct: AppFunction = async (parts) => productOf(await recordOf(parts, PRODUCT.many, numberOf(parts.input.product, 'product'), await namesOf(PRODUCT.many, Object.values(PRODUCT.fields), parts)), await currencyHere(parts))

// ── Lines ─────────────────────────────────────────────────────────────────────────────────────

export interface Rate { id: string; name: string; label: string; percentageRate: number; active: boolean }
/** https://developers.hubspot.com/docs/api-reference/latest/crm/objects/line-items/guide#retrieve-tax-rates */
export const taxRates = once(async ({ ask }): Promise<Rate[]> => {
  const { value } = await ask({ method: 'GET', path: '/tax-rates/v1/tax-rates' })
  const rates = isObject(value) ? value.results : value
  if (!Array.isArray(rates)) throw new TypeError('an answer without the tax rates')
  return rates as unknown as Rate[]
})
const listTaxRates: AppFunction = async (parts) => ({ rates: (await taxRates(parts)).map(({ id, name, label, percentageRate, active }) => ({ taxRate: textOrNull(id), name, label, percent: quantityFrom(percentageRate) ?? '0', isUsed: active })) })

/** What HubSpot counts for a line by itself. It is empty while a line is new. */
const COUNTED = ['amount', 'hs_tax_amount', 'hs_post_tax_amount']
const LINE_NAMES = [...Object.values(LINE.fields), LINE_CURRENCY, PLACE, ...COUNTED]
interface Shown extends Line { row: Row; name: string; sum: Sum; currency: string }

/** The lines with what each comes to. A rate that is not there any more has no percent, and nobody can count with it. */
async function counted(parts: Pick<PrepareParts, 'ask' | 'note'>, rows: readonly Row[], currency: string): Promise<Shown[]> {
  const rates = new Map(rows.some(({ properties }) => isText(properties.hs_tax_rate_group_id)) ? (await taxRates(parts)).map((one) => [String(one.id), quantityFrom(one.percentageRate) ?? '0']) : [])
  const others: string[] = []
  const lines = rows.map((row): Shown => {
    const { properties: at } = row
    const rate = textOr(at.hs_tax_rate_group_id)
    if (rate !== null && !rates.has(rate)) throw new BadInput(`The line "${at.name ?? row.id ?? ''}" has a tax rate that HubSpot does not know any more. Give it another one.`)
    const line: Line = { quantity: quantityFrom(at.quantity) ?? '1', price: quantityFrom(at.price) ?? '0', discountPercent: quantityFrom(at.hs_discount_percentage), discountEach: quantityFrom(at.discount), taxPercent: rate === null ? null : rates.get(rate)! }
    const its = textOr(at[LINE_CURRENCY]) ?? currency
    const sum = sumOf(line, its)
    const [net, tax, total] = COUNTED.map((name) => amountFrom(at[name], its))
    const there = { net: net ?? sum.net, tax: tax ?? sum.tax, total: total ?? sum.total }
    const isSame = (['net', 'tax', 'total'] as const).every((name) => compared(there[name], sum[name]) === 0)
    if (!isSame) others.push(at.name ?? row.id)
    return { ...line, row, name: at.name ?? row.id, currency: its, sum: isSame ? sum : { ...sum, ...there } }
  })
  if (others.length > 0) parts.note(`HubSpot counts another amount for ${others.slice(0, 5).map((name) => `"${name}"`).join(', ')}${others.length > 5 ? ` and ${others.length - 5} more` : ''}. Its amounts stand here, because the customer reads them.`)
  return lines
}
const lineOf = ({ row: { id, properties: at, createdAt, updatedAt }, name, quantity, price, discountPercent = null, discountEach = null, taxPercent = null, currency, sum }: Shown): JsonObject => ({
  lineItem: id, name, number: textOr(at.hs_sku), about: textOr(at.description), product: textOr(at.hs_product_id), quantity, price: amountFrom(price, currency), currency, discountPercent, discountEach: discountEach === null ? null : amountFrom(discountEach, currency),
  taxRate: textOr(at.hs_tax_rate_group_id), taxPercent, net: sum.net, tax: sum.tax, total: sum.total, every: textOr(at.recurringbillingfrequency), lasts: textOr(at.hs_recurring_billing_period), madeAt: createdAt, changedAt: updatedAt, properties: at,
})
const inOrder = (rows: readonly Row[]): Row[] => [...rows].sort((a, b) => Number(a.properties[PLACE] ?? 0) - Number(b.properties[PLACE] ?? 0) || Number(a.id) - Number(b.id))
/** The lines of a deal or a quote, as they stand there now: no search has to know them first. */
const linesAt = async (parts: Asks, row: Row, names: readonly string[] = LINE_NAMES): Promise<Row[]> => inOrder(await readAll(parts, LINE.many, beside(row, 'line items').concat(beside(row, 'line_items')), names))

const findLines: AppFunction = async (parts) => {
  const { input, limit } = parts
  const names = await namesOf(LINE.many, LINE_NAMES, parts)
  const of = (['deal', 'quote'] as const).filter((name) => isText(input[name]))
  if (of.length > 1) throw new BadInput('Name the deal or the quote, and not both: each has lines of its own.')
  let rows: Row[]
  if (of[0] !== undefined) rows = await linesAt(parts, await recordOf(parts, `${of[0]}s`, numberOf(input[of[0]], of[0]), ['hs_object_id'], ['line_items']), names)
  else {
    const asked = conditions(LINE, input, isText(input.product) ? [is('hs_product_id', numberOf(input.product, 'product'))] : [])
    if (asked.words === undefined && asked.filters.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
    rows = await searched(parts, LINE.many, { ...asked, names }, limit)
  }
  return { lineItems: (await counted(parts, rows, rows.length === 0 ? '' : await currencyHere(parts))).map(lineOf) }
}
const readLine: AppFunction = async (parts) => {
  const row = await recordOf(parts, LINE.many, numberOf(parts.input.lineItem, 'lineItem'), await namesOf(LINE.many, LINE_NAMES, parts), ['deals', 'quotes'])
  const [line] = await counted(parts, [row], await currencyHere(parts))
  return { ...lineOf(line!), deal: beside(row, 'deals')[0] ?? null, quote: beside(row, 'quotes')[0] ?? null }
}
/** Those of these quotes that a customer can read. */
export const sharedQuotes = async (parts: Asks, ids: readonly string[]): Promise<Set<string>> => new Set((await readAll(parts, QUOTE.many, ids, ['hs_status', 'hs_locked'])).filter(({ properties: at }) => at.hs_locked === 'true' || isShared(at.hs_status)).map(({ id }) => id))
/** A customer has the link of a quote that is shared, so nobody changes what stands behind it. */
async function isOpenStill(parts: Asks, quote: string): Promise<void> {
  if ((await sharedQuotes(parts, [quote])).has(quote)) throw new BadInput('This quote is shared, and the customer may be reading it. Take it back first with "take-quote-back", and share it again afterwards.')
}
const makeLine: Prepare = async (parts) => {
  const { input, run } = parts
  ownFields(LINE, input)
  const belongs = (['deal', 'quote'] as const).filter((name) => isText(input[name]))
  if (belongs.length !== 1) throw new BadInput('A line belongs to one deal or to one quote: name one of the two.')
  if (!isText(input.product) && !(isText(input.name) && isText(input.price))) throw new BadInput('A line needs a product, or a name and a price.')
  const id = numberOf(input[belongs[0]!], belongs[0]!)
  if (belongs[0] === 'quote') await isOpenStill(parts, id)
  await checkRates(parts, [input.taxRate])
  return { properties: { ...(await valuesOf(LINE, { ...parts, input: { ...input, quantity: input.quantity ?? '1' } }, true)), [HUBSPOT_MARK]: run.attempt! }, associations: [link(id, LINE.belongsTo[belongs[0]!]!)] }
}
/** Neither a change nor an end for a line of a quote that is shared. */
const lineStillOpen = async (parts: PrepareParts): Promise<string> => {
  const id = numberOf(parts.input.lineItem, 'lineItem')
  ownFields(LINE, parts.input)
  const [quote] = beside(await recordOf(parts, LINE.many, id, ['hs_object_id'], ['quotes']), 'quotes')
  if (quote !== undefined) await isOpenStill(parts, quote)
  return id
}
const changesOf = async (kind: Kind, parts: PrepareParts): Promise<Record<string, string>> => {
  const values = await valuesOf(kind, parts, false)
  if (Object.keys(values).length === 0) throw new BadInput('Say what to change: the input has nothing beside the number.')
  return values
}

// ── Quotes ────────────────────────────────────────────────────────────────────────────────────

const STATES: Readonly<Record<string, string>> = { DRAFT: 'draft', PENDING_APPROVAL: 'waits_for_yes', APPROVED: 'approved', REJECTED: 'refused', APPROVAL_NOT_NEEDED: 'shared', ACCEPTED: 'accepted' }
const isShared = (state: string | null | undefined): boolean => state === 'APPROVAL_NOT_NEEDED' || state === 'APPROVED' || state === 'ACCEPTED'
const QUOTE_NAMES = [...Object.values(QUOTE.fields), 'hs_status', 'hs_quote_number', 'hs_currency', 'hs_quote_amount', 'hs_quote_link', 'hs_pdf_download_link', 'hs_locked']
const day = (value: string | null | undefined): string | null => (value ? (/^\d+$/.test(value) ? new Date(Number(value)).toISOString() : value).slice(0, 10) : null)

const headOf = ({ id, properties: at, createdAt, updatedAt }: Row, currency: string): JsonObject => ({
  quote: id, title: at.hs_title ?? '', number: textOr(at.hs_quote_number), state: STATES[at.hs_status ?? 'DRAFT'] ?? null, expiresOn: day(at.hs_expiration_date), currency: textOr(at.hs_currency) ?? currency,
  letter: textOr(at.hs_cover_letter), comments: textOr(at.hs_comments), terms: textOr(at.hs_terms), acceptedBy: textOr(at.hs_acceptance_method), owner: textOr(at.hubspot_owner_id),
  // a link of before leads nowhere while the quote is a draft again
  link: isShared(at.hs_status) ? textOr(at.hs_quote_link) : null, pdf: isShared(at.hs_status) ? textOr(at.hs_pdf_download_link) : null, madeAt: createdAt, changedAt: updatedAt, properties: at,
})
interface Whole { row: Row; currency: string; lines: Shown[]; sum: Sum; deal: Row | null; people: Array<{ contact: string; name: string; mail: string | null; signs: boolean }>; company: string | null }
const PEOPLE = ['firstname', 'lastname', 'email']
const personOf = ({ id, properties: at }: Row): { contact: string; name: string; mail: string | null } => ({ contact: id, name: nameFrom(at, PEOPLE) ?? id, mail: textOr(at.email) })

/** Everything that stands in a quote, as it is now. */
async function wholeQuote(parts: Pick<PrepareParts, 'ask' | 'note'>, id: string, names: readonly string[] = QUOTE_NAMES): Promise<Whole> {
  const row = await recordOf(parts, QUOTE.many, id, names, ['line_items', 'contacts', 'deals', 'companies'])
  const [deal] = await readAll(parts, 'deals', beside(row, 'deals').slice(0, 1), ['dealname', 'deal_currency_code'])
  const currency = textOr(row.properties.hs_currency) ?? textOr(deal?.properties.deal_currency_code) ?? (await currencyHere(parts))
  const lines = await counted(parts, await linesAt(parts, row), currency)
  const signers = new Set((row.associations?.contacts?.results ?? []).filter(({ type }) => type?.includes('sign')).map((one) => one.id))
  const people = (await readAll(parts, 'contacts', beside(row, 'contacts'), PEOPLE)).map((one) => ({ ...personOf(one), signs: signers.has(one.id) }))
  return { row, currency, lines, sum: sumsOf(lines.map(({ sum }) => sum), currency), deal: deal ?? null, people, company: beside(row, 'companies')[0] ?? null }
}
const quoteOf = ({ row, currency, lines, sum, deal, people, company }: Whole): JsonObject => ({
  ...headOf(row, currency), lines: lines.map(lineOf), discount: sum.discount, net: sum.net, tax: sum.tax, total: sum.total, deal: deal?.id ?? null, dealName: textOr(deal?.properties.dealname), people: people as unknown as Json, company,
})
const readQuote: AppFunction = async (parts) => quoteOf(await wholeQuote(parts, numberOf(parts.input.quote, 'quote'), await namesOf(QUOTE.many, QUOTE_NAMES, parts)))

const findQuotes: AppFunction = async (parts) => {
  const { input, limit } = parts
  const of = (['deal', 'contact', 'company'] as const).filter((name) => isText(input[name])).map((name) => is(`associations.${name}`, numberOf(input[name], name)))
  const state = Object.entries(STATES).find(([, name]) => name === input.state)?.[0]
  const found = await searched(parts, QUOTE.many, { ...conditions(QUOTE, input, [...of, ...(state === undefined ? [] : [is('hs_status', state)])]), names: await namesOf(QUOTE.many, QUOTE_NAMES, parts) }, Math.min(limit, MOST_FOUND))
  const currency = found.some(({ properties }) => !isText(properties.hs_currency)) ? await currencyHere(parts) : ''
  return { quotes: found.map((one) => { const head = headOf(one, currency); return { ...head, total: amountFrom(one.properties.hs_quote_amount, head.currency) } }) }
}
/** "hs_type" says which ones a new quote takes: https://developers.hubspot.com/docs/api-reference/latest/crm/objects/quotes/guide#quote-templates */
export async function templatesOf(parts: Pick<PrepareParts, 'ask' | 'note'>, limit: number): Promise<Row[]> {
  return searched(parts, 'quote_templates', { filters: [{ propertyName: 'hs_type', operator: 'CONTAINS_TOKEN', value: 'cpq_template' }], names: ['hs_name', 'hs_type'] }, limit)
}
const listTemplates: AppFunction = async (parts) => ({ templates: (await templatesOf(parts, parts.limit)).map(({ id, properties }) => ({ template: id, name: textOr(properties.hs_name) ?? id })) })

/** Each line as HubSpot takes it, with its place. A product gives what the line does not say itself, and a price only in its own currency. */
async function linesFor(parts: FunctionParts, deal: Row, currency: string): Promise<Array<Record<string, string>>> {
  const given = parts.input.lines === undefined ? null : listOf<JsonObject>(parts.input.lines)
  const wanted: JsonObject[] = given ?? (await linesAt(parts, deal)).map(({ properties: at }) => withoutNothing(Object.fromEntries(Object.entries(LINE.fields).map(([name, property]) => [name, at[property] || null]))))
  if (wanted.length === 0) throw new BadInput('This quote would have no line. Say its "lines", or give the deal some first.')
  const products = new Map((await readAll(parts, PRODUCT.many, wanted.flatMap(({ product }) => (isText(product) ? [numberOf(product, 'product')] : [])), ['name', 'price', 'hs_sku'])).map((one) => [one.id, one]))
  const own = products.size === 0 || given === null ? currency : await currencyHere(parts)
  await checkRates(parts, wanted.map(({ taxRate }) => taxRate), (at, words) => new BadInput(`Line ${at + 1}: ${words}`))
  const all: Array<Record<string, string>> = []
  for (const [at, line] of wanted.entries()) {
    const bad = (words: string): BadInput => new BadInput(`Line ${at + 1}: ${words}`)
    const product = isText(line.product) ? products.get(line.product) : undefined
    if (isText(line.product) && !product) throw bad(`HubSpot has no product ${line.product}, or it is archived.`)
    if (!product && !(isText(line.name) && isText(line.price))) throw bad('it needs a product, or a name and a price.')
    if (product && !isText(line.price)) {
      if (!isText(product.properties.price)) throw bad(`"${product.properties.name}" has no price. Say one.`)
      if (own !== currency) throw bad(`"${product.properties.name}" has its price in ${own}, and this deal is in ${currency}. Say the price in ${currency}: nothing is changed into another currency here.`)
    }
    let values: JsonObject
    try {
      values = usualOf(LINE, withoutNothing(amounts({ ...line, quantity: line.quantity ?? '1' })))
    } catch (error) {
      throw error instanceof BadInput ? bad(error.message) : error
    }
    all.push(await written(parts, LINE.many, { ...values, name: values.name ?? product!.properties.name ?? '', price: values.price ?? product!.properties.price!, [LINE_CURRENCY]: currency, [PLACE]: String(at) }, { isNew: true, hasMark: false }))
  }
  return all
}

const makeQuote: AppFunction = async (parts) => {
  const { input, run, known, now, ask, writeDown } = parts
  // a field that stands there twice or is not there is said before anything is asked
  if (isObject(input.more)) await written(parts, QUOTE.many, ownFields(QUOTE, input))
  if (isObject(known) && isText(known.done)) return quoteOf(await wholeQuote(parts, known.done))
  const deal = await recordOf(parts, 'deals', numberOf(input.deal, 'deal'), ['dealname', 'deal_currency_code'], ['contacts', 'companies', 'line_items'])
  const currency = textOr(deal.properties.deal_currency_code) ?? (await currencyHere(parts))
  const lines = await linesFor(parts, deal, currency)
  const signers = numbersOf(input.signers, 'signers')
  const contacts = [...new Set([...(input.contacts === undefined ? beside(deal, 'contacts') : numbersOf(input.contacts, 'contacts')), ...signers])]
  if (contacts.length === 0) throw new BadInput('This deal has no contact. Say in "contacts" for whom the quote is: HubSpot shares none without one.')
  // "print_and_sign (default) … requires at least one buyer contact to be associated with the quote as a signer"
  const acceptedBy = input.acceptedBy ?? (signers.length === 0 ? 'clickwrap' : 'print_and_sign')
  if (acceptedBy !== 'clickwrap' && signers.length === 0) throw new BadInput('Say in "signers" who signs it.')
  const there = new Set((await readAll(parts, 'contacts', contacts, PEOPLE)).map(({ id }) => id))
  const lost = contacts.filter((id) => !there.has(id))
  if (lost.length > 0) throw new BadInput(`HubSpot has no contact ${lost.join(', ')}, or it is archived.`)
  const [company] = isText(input.company) ? [numberOf(input.company, 'company')] : beside(deal, 'companies')
  const { hs_expiration_date: until, ...usual } = usualOf(QUOTE, { ...input, acceptedBy, title: input.title ?? textOr(deal.properties.dealname) ?? 'Quote' })
  const values = { ...(await written(parts, QUOTE.many, withOwn(usual, input.more), { hasMark: true })), hs_expiration_date: String(until), hs_template_type: 'CPQ_QUOTE' }

  const begun = isObject(known) ? (known as { attempt: string; begunAt: string; quote?: string }) : { attempt: run.attempt!, begunAt: now().toISOString() }
  let quote = begun.quote ?? (known === null ? undefined : (await readAll(parts, QUOTE.many, [begun.attempt], [HUBSPOT_MARK], { by: HUBSPOT_MARK }))[0]?.id)
  if (quote === undefined) {
    const left = known === null ? 0 : stillComing(now(), begun.begunAt)
    if (left > 0) throw new NotYet('No answer came from HubSpot, and it may still be at work on the quote.', left)
    await writeDown({ attempt: begun.attempt, begunAt: now().toISOString() })
    const associations = [link(deal.id, QUOTE.belongsTo.deal!), ...contacts.map((id) => link(id, QUOTE.belongsTo.contact!)), ...signers.map((id) => link(id, SIGNER)), ...(company === undefined ? [] : [link(company, QUOTE.belongsTo.company!)]), ...(isText(input.template) ? [link(numberOf(input.template, 'template'), TEMPLATE)] : [])]
    // without a line nobody can share it, so it counts as nothing until they are in it
    const made = ask({ method: 'POST', path: `${CRM}/quotes`, body: { properties: '${input.properties}', associations: '${input.associations}' } }, { properties: { ...values, [HUBSPOT_MARK]: begun.attempt }, associations }, { prepares: true })
    quote = String(inAnswer(((await preparedOnce(made, 'No answer came from HubSpot, and it may have begun the quote.')).value as JsonObject).id, 'the number of the quote'))
  }
  const its = quote
  await addLines(parts, { quote, attempt: begun.attempt, isAnew: known !== null }, lines).catch(async (error: unknown) => { throw await withoutLines(parts, its, error) })
  await writeDown({ done: quote })
  return quoteOf(await wholeQuote(parts, quote))
}
/** Soon it can be taken, as it is. */
const LATER = new Set(['too_many_calls', 'day_used_up', 'still_at_work', 'sign_in_needed'])
/** Its lines did not get there. A quote without them is worse than none, and a second one beside it too: this same try goes on with it, or HubSpot has said no, and then it goes. */
async function withoutLines({ ask }: FunctionParts, quote: string, error: unknown): Promise<unknown> {
  if (error instanceof BadInput || error instanceof NotYet) return error
  const no = refusalIn(error)
  if (no === null || LATER.has(no)) return new NotYet(`The quote ${quote} stands there, and HubSpot has not taken its lines yet.`)
  await thrownAway(ask, quote)
  return error
}
const thrownAway = (ask: FunctionParts['ask'], quote: string): Promise<boolean> => ask({ method: 'DELETE', path: `${CRM}/quotes/{quote}` }, { quote }, { prepares: true, mayRepeat: true }).then(() => true, () => false)
/** Those that are not there yet. When HubSpot refuses one, there is no quote at all: half of one would be worse than none. */
async function addLines(parts: FunctionParts, { quote, attempt, isAnew }: { quote: string; attempt: string; isAnew: boolean }, lines: ReadonlyArray<Record<string, string>>): Promise<void> {
  const { ask, writeDown, now } = parts
  const places = new Set(isAnew ? (await linesAt(parts, await recordOf(parts, QUOTE.many, quote, ['hs_object_id'], ['line_items']))).map(({ properties }) => properties[PLACE]) : [])
  const missing = lines.filter((one) => !places.has(one[PLACE]!))
  if (missing.length === 0) return
  if (isAnew) {
    const left = stillComing(now(), (parts.known as JsonObject).begunAt)
    if (left > 0) throw new NotYet('No answer came from HubSpot, and it may still be at work on the lines of the quote.', left)
  }
  await writeDown({ attempt, begunAt: now().toISOString(), quote })
  type Answer = { results?: Row[]; errors?: Array<{ message: string }>; message?: string }
  const all = inParts(missing)
  for (const [at, some] of all.entries()) {
    const isWhole = (answer: Json | undefined): boolean => { const { results = [], errors = [] } = answer as unknown as Answer; return errors.length === 0 && results.length === some.length }
    /** It says that it has not made all of them. An answer that says neither tells nothing. */
    const isNo = (answer: Json | undefined): boolean => isObject(answer) && ((answer as Answer).errors?.length ?? 0) + ((answer as Answer).message?.length ?? 0) > 0
    const { value } = await ask(
      { method: 'POST', path: `${CRM}/line_items/batch/create`, body: { inputs: '${input.inputs}' } },
      { inputs: some.map((properties) => ({ properties, objectWriteTraceId: properties[PLACE]!, associations: [link(quote, LINE_TO_QUOTE)] })) }, { takes: [400], ...(at === all.length - 1 ? { hasDone: (answer) => !isNo(answer) } : { prepares: true as const }) },
    )
    if (isWhole(value)) continue
    if (!isNo(value)) throw new TypeError('an answer without the lines')
    const { errors = [], message } = value as unknown as Answer
    const why = `HubSpot refuses the lines: ${errors[0]?.message ?? message ?? 'it does not say why.'}`
    const isGone = await thrownAway(ask, quote)
    throw new BadInput(isGone ? `${why} So there is no quote.` : `${why} The quote ${quote} stands there without them: archive it with "archive-quote".`)
  }
}
const madeQuote: AppFunction = async (parts) => {
  const { known, now } = parts
  if (!isObject(known)) return NOTHING_BEGUN
  if (isText(known.done)) return { found: [quoteOf(await wholeQuote(parts, known.done))] }
  if (stillComing(now(), known.begunAt) > 0) throw new NotReady('No answer came from HubSpot, and it may still be at work on the quote.')
  return NOTHING_BEGUN
}

const changeQuote: Prepare = async (parts) => {
  const { input } = parts
  const id = numberOf(input.quote, 'quote')
  const values = await quoteValues(parts)
  if (Object.keys(values).length === 0) throw new BadInput('Say what to change: the input has nothing beside the number of the quote.')
  await isOpenStill(parts, id)
  await asItWasRead(parts, QUOTE.many, id)
  return { properties: values }
}

// ── Sharing a quote ───────────────────────────────────────────────────────────────────────────

const sign = (value: string | null | undefined): string => (value ? String(value) : '')
/** What a person says yes to: every line with its price, its discount and its tax, the sums, and for whom it is. */
const quoteToShare: Show = async (parts) => {
  const id = numberOf(parts.input.quote, 'quote')
  const whole = await wholeQuote(parts, id)
  const { row, currency, lines, sum, deal, people } = whole
  const { hs_status: state, hs_title: title, hs_expiration_date: until, hs_cover_letter: letter, hs_comments: comments, hs_terms: terms } = row.properties
  if (isShared(state) && parts.known === null) throw new BadInput('This quote is shared already. "read-quote" has its link.')
  if (state === 'PENDING_APPROVAL') throw new BadInput('This quote waits for a yes in HubSpot. Nobody can go past that from here.')
  if (lines.length === 0) throw new BadInput('This quote has no line.')
  if (people.length === 0) throw new BadInput('This quote has no contact. HubSpot shares none without one.')
  if (!deal) throw new BadInput('This quote belongs to no deal. HubSpot shares none without one.')
  if (until && day(until)! < parts.now().toISOString().slice(0, 10)) throw new BadInput(`This quote has run out on ${day(until)}. Give it a later day first.`)
  const billing = ({ row: { properties: at } }: Shown): string => [at.recurringbillingfrequency, at.hs_recurring_billing_period].filter(isText).join(', ')
  const shown = lines.map((line): ShownPart => {
    const { quantity, price, discountPercent, discountEach, taxPercent } = line
    const way = [`${quantity} × ${amountFrom(price, line.currency)} ${line.currency}`, sign(discountPercent) && `− ${discountPercent} %`, sign(discountEach) && `− ${quantity} × ${amountFrom(discountEach!, line.currency)}`, sign(taxPercent) && `+ ${taxPercent} %`].filter(Boolean).join(' ')
    return { title: line.name, text: [`${way} = ${line.sum.total} ${line.currency}`, billing(line)].filter(isText).join('\n') }
  })
  return {
    parts: [{ title: title ?? '', text: [letter, comments, terms].filter(isText).join('\n\n'), raw: { quote: id, version: await stateOf(whole) } }, ...shown],
    people: people.length,
    facts: [
      { kind: 'seen_by', value: people.map(({ name, mail }) => (mail === null ? name : `${name}, ${mail}`)).join('; ') }, { kind: 'belongs_to', value: textOr(deal.properties.dealname) ?? deal.id },
      ...(compared(sum.discount, '0') === 0 ? [] : [{ kind: 'discount' as const, value: `${sum.discount} ${currency}` }]), { kind: 'net', value: `${sum.net} ${currency}` }, { kind: 'tax', value: `${sum.tax} ${currency}` }, { kind: 'total', value: `${sum.total} ${currency}` },
      ...(until ? [{ kind: 'until' as const, value: day(until)! }] : []),
    ],
  }
}
/** What the customer reads: two of the same are the same quote. */
const stateOf = ({ row: { properties: at }, lines, people, currency }: Whole): Promise<string> =>
  versionOf([currency, ...Object.values(QUOTE.fields).map((name) => (name === 'hs_expiration_date' ? day(at[name]) : (at[name] ?? null))), people.map(({ contact, signs }) => [contact, signs]), lines.map(({ row, sum }) => [row.id, ...Object.values(LINE.fields).map((name) => row.properties[name] ?? null), sum.total])])

/** Its link and its PDF are there some moments after its state. */
const WAITS = [500, 1_000, 2_000, 4_000] as const
const shareQuote: AppFunction = async (parts) => {
  const { ask, agreed, wait, note } = parts
  const raw = agreed?.parts[0]?.raw as { quote: string; version: string } | undefined
  if (!raw) throw new TypeError('nothing that was agreed')
  const change = (state: string) => ask({ method: 'PATCH', path: `${CRM}/quotes/{quote}`, body: { properties: { hs_status: '${input.state}' } } }, { quote: raw.quote, state }, { mayRepeat: true })
  await change('APPROVAL_NOT_NEEDED')
  let whole = await wholeQuote(parts, raw.quote)
  if ((await stateOf(whole)) !== raw.version) {
    await change('DRAFT')
    throw new ChangedThere('Somebody has changed the quote while it was shared, so it was taken back at once. Look at it again.')
  }
  for (const ms of WAITS) {
    // one that waits for a yes in HubSpot has none before that
    if (isText(whole.row.properties.hs_quote_link) || !isShared(whole.row.properties.hs_status)) break
    await wait(ms)
    whole = { ...whole, row: await recordOf(parts, QUOTE.many, raw.quote, QUOTE_NAMES) }
  }
  const { hs_quote_link: address, hs_pdf_download_link: pdf } = whole.row.properties
  if (!isShared(whole.row.properties.hs_status)) note('In this account a colleague has to say yes to a quote in HubSpot first. It goes out when that is done.')
  else if (!isText(address)) note('HubSpot has not said the link yet. "read-quote" has it in a moment.')
  return { quote: raw.quote, state: STATES[whole.row.properties.hs_status ?? ''] ?? null, link: textOr(address), pdf: textOr(pdf), total: whole.sum.total, currency: whole.currency }
}
const sharedQuote: AppFunction = async (parts) => {
  const { properties: at, id } = await recordOf(parts, QUOTE.many, numberOf(parts.input.quote, 'quote'), QUOTE_NAMES)
  return { found: isShared(at.hs_status) ? [{ quote: id, state: STATES[at.hs_status!]!, link: textOr(at.hs_quote_link), pdf: textOr(at.hs_pdf_download_link), total: amountFrom(at.hs_quote_amount, at.hs_currency ?? undefined), currency: textOr(at.hs_currency) }] : [] }
}
const takeQuoteBack: AppFunction = async (parts) => {
  const { ask, input } = parts
  const quote = numberOf(input.quote, 'quote')
  const { properties: at } = await recordOf(parts, QUOTE.many, quote, ['hs_status'])
  if (at.hs_status === 'ACCEPTED') throw new BadInput('The customer has accepted this quote. Nobody takes it back from here.')
  if (at.hs_status !== 'DRAFT') await ask({ method: 'PATCH', path: `${CRM}/quotes/{quote}`, body: { properties: { hs_status: 'DRAFT' } } }, { quote }, { mayRepeat: true })
  return { quote, state: 'draft' }
}
const isDraft: AppFunction = async (parts) => {
  const { properties: at, id } = await recordOf(parts, QUOTE.many, numberOf(parts.input.quote, 'quote'), ['hs_status'])
  return { found: at.hs_status === 'DRAFT' ? [{ quote: id, state: 'draft' }] : [] }
}

/** Whether a record stands as the change wants it. Then it was made, and once more would change nothing. */
const stands = (kind: Kind, id: string, wanted: (parts: PrepareParts) => Promise<Record<string, string>>): AppFunction => async (parts) => {
  const values = await wanted(parts)
  const row = await recordOf(parts, kind.many, numberOf(parts.input[id], id), Object.keys(values))
  const types = new Map((await parts.fields(kind.many)).fields.map(({ name, key = name, type }) => [key, type]))
  return { found: Object.entries(values).every(([name, one]) => (name === 'hs_expiration_date' ? day(row.properties[name]) === day(one) : isSameText(types.get(name) ?? 'text', one, row.properties[name]))) ? [{ [id]: row.id }] : [] }
}
const quoteValues = async (parts: PrepareParts): Promise<Record<string, string>> => {
  const { input } = parts
  ownFields(QUOTE, input)
  const { hs_expiration_date: until, ...usual } = usualOf(QUOTE, input)
  return { ...(await written(parts, QUOTE.many, withOwn(usual, input.more))), ...(isText(until) && { hs_expiration_date: until }) }
}
/** HubSpot says yes also for one that is not there. */
const isThere = async (parts: Asks, kind: Kind, id: string): Promise<string> => {
  if ((await readAll(parts, kind.many, [id], ['hs_object_id'])).length === 0) throw new BadInput(`HubSpot has no ${kind.title.toLowerCase()} with this number, or it is in the archive already.`)
  return id
}

export const PREPARE: Readonly<Record<string, Prepare>> = {
  'make-product': async (parts) => ({ properties: { ...(await valuesOf(PRODUCT, parts, true)), [HUBSPOT_MARK]: parts.run.attempt! } }),
  'change-product': async (parts) => {
    const values = await changesOf(PRODUCT, parts)
    await asItWasRead(parts, PRODUCT.many, numberOf(parts.input.product, 'product'))
    return { properties: values }
  },
  'make-line-item': makeLine,
  'change-line-item': async (parts) => { const lineItem = await lineStillOpen(parts); await checkRates(parts, [parts.input.taxRate]); const properties = await changesOf(LINE, parts); await asItWasRead(parts, LINE.many, lineItem); return { lineItem, properties } },
  'change-quote': changeQuote,
}
const archive = (kind: Kind, id: string, mayGo: (parts: FunctionParts, number: string) => Promise<unknown> = async () => undefined): AppFunction => async (parts) => {
  const number = await isThere(parts, kind, numberOf(parts.input[id], id))
  await mayGo(parts, number)
  // once more it says 204 too
  await parts.ask({ method: 'DELETE', path: `${CRM}/{object}/{number}` }, { object: kind.many, number }, { mayRepeat: true })
  return {}
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'archive-product': archive(PRODUCT, 'product'), 'archive-line-item': archive(LINE, 'lineItem', lineStillOpen), 'archive-quote': archive(QUOTE, 'quote', isOpenStill),
  'changed-product': stands(PRODUCT, 'product', (parts) => changesOf(PRODUCT, parts)), 'changed-line-item': stands(LINE, 'lineItem', (parts) => changesOf(LINE, parts)), 'changed-quote': stands(QUOTE, 'quote', quoteValues),
  'find-products': findProducts, 'read-product': readProduct, 'find-line-items': findLines, 'read-line-item': readLine, 'list-tax-rates': listTaxRates, 'list-quote-templates': listTemplates,
  'find-quotes': findQuotes, 'read-quote': readQuote, 'make-quote-for-deal': makeQuote, 'made-quote': madeQuote, 'share-quote': shareQuote, 'shared-quote': sharedQuote, 'take-quote-back': takeQuoteBack, 'is-draft': isDraft,
}
export const SHOW: Readonly<Record<string, Show>> = { 'quote-to-share': quoteToShare }
