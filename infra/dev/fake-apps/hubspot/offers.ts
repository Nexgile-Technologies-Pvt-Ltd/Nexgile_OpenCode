/**
 * Products, lines and quotes of the made-up HubSpot (ACT-7, #2141): what a line comes to, when a quote can be shared, and the page that the customer
 * opens with its link.
 *
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/objects/quotes/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/objects/line-items/guide
 *
 * The sums are counted here in fractions, and in `packages/agent-connectors/src/run/hubspot/sums.ts` in another way, so that one checks the other.
 */
import type { Answer, AppCall } from '../core.ts'
import { html } from '../oauth.ts'
import { invalid, type Item } from './tables.ts'

/** What this part needs from the rest of it. */
export interface Here {
  now(): Date
  next(): number
  linked(item: Item, kind: string): Item[]
  /** Whether somebody signs this quote. */
  signers(quote: Item): Item[]
  write(item: Item, values: Readonly<Record<string, string | null>>): void
}

/** https://developers.hubspot.com/docs/api-reference/latest/crm/objects/line-items/guide#retrieve-tax-rates */
export const TAX_RATES = [
  { id: '101', name: 'MwSt. 19 %', label: 'MwSt.', percentageRate: 19, active: true }, { id: '102', name: 'MwSt. 7 %', label: 'MwSt.', percentageRate: 7, active: true },
  { id: '103', name: 'Sales tax CA', label: 'Sales tax', percentageRate: 8.875, active: true }, { id: '104', name: 'MwSt. 16 %', label: 'MwSt.', percentageRate: 16, active: false },
] as const

interface Fraction { over: bigint; under: bigint }
const fraction = (value: string): Fraction => { const [whole = '0', part = ''] = value.split('.'); return { over: BigInt(whole + part), under: 10n ** BigInt(part.length) } }
const times = (a: Fraction, b: Fraction): Fraction => ({ over: a.over * b.over, under: a.under * b.under })
const minus = (a: Fraction, b: Fraction): Fraction => ({ over: a.over * b.under - b.over * a.under, under: a.under * b.under })
/** Not documented: how HubSpot rounds. Here each amount of a line is rounded by itself, and a half goes up. */
const rounded = ({ over, under }: Fraction, places: number): bigint => (over * 10n ** BigInt(places) * 2n + under) / (under * 2n)
const PLACES: Readonly<Record<string, number>> = { JPY: 0, EUR: 2, USD: 2 }
const written = (cents: bigint, currency: string): string => { const places = PLACES[currency] ?? 2; const digits = cents.toString().padStart(places + 1, '0'); return places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}` }

export interface Sum { net: bigint; tax: bigint; total: bigint; full: bigint; currency: string }
export function sumOf({ values }: Pick<Item, 'values'>): Sum {
  const [quantity, price, percent, each] = ['quantity', 'price', 'hs_discount_percentage', 'discount'].map(name => fraction(values.get(name) ?? (name === 'quantity' ? '1' : '0')))
  const currency = values.get('hs_line_item_currency_code') ?? 'EUR'
  const places = PLACES[currency] ?? 2
  const one = each!.over > 0n ? minus(price!, each!) : times(price!, minus(fraction('1'), times(percent!, fraction('0.01'))))
  const net = rounded(times(quantity!, one), places)
  const rate = TAX_RATES.find(({ id }) => id === values.get('hs_tax_rate_group_id'))
  const tax = rate ? rounded(times({ over: net, under: 10n ** BigInt(places) }, times(fraction(String(rate.percentageRate)), fraction('0.01'))), places) : 0n
  return { net, tax, total: net + tax, full: rounded(times(quantity!, price!), places), currency }
}
/** The three amounts that HubSpot counts for a line by itself. */
export function countedIn(line: Item): Record<string, string> {
  const { net, tax, total, currency } = sumOf(line)
  return { amount: written(net, currency), hs_tax_amount: written(tax, currency), hs_post_tax_amount: written(total, currency) }
}
const SHARED = ['APPROVAL_NOT_NEEDED', 'APPROVED', 'ACCEPTED']
export const isShared = ({ values }: Item): boolean => SHARED.includes(values.get('hs_status') ?? '')

export class Offers {
  /** An account in which a colleague has to say yes before a quote goes out. */
  hasApprovals = false
  /** So often a quote is still read without its link: Not documented, how long HubSpot takes for it. */
  private late = new Map<string, number>()
  constructor(private readonly here: Here) {}
  reset(): void {
    this.hasApprovals = false
    this.late.clear()
  }

  linesOf(quote: Item): Item[] {
    return this.here.linked(quote, 'line_items').sort((a, b) => Number(a.values.get('hs_position_on_quote') ?? 0) - Number(b.values.get('hs_position_on_quote') ?? 0))
  }
  amountOf(quote: Item): string | null {
    const lines = this.linesOf(quote).map(sumOf)
    return lines.length === 0 ? null : written(lines.reduce((all, { total }) => all + total, 0n), quote.values.get('hs_currency') ?? 'EUR')
  }
  /** "a quote created via the API will automatically be set to DRAFT" */
  begin(quote: Item): void {
    const [deal] = this.here.linked(quote, 'deals')
    this.here.write(quote, { hs_status: 'DRAFT', hs_currency: deal?.values.get('deal_currency_code') ?? 'EUR', hs_locked: 'false' })
  }
  /** Before a change of a quote: what stands in one that is out stays, until it is a draft again. */
  mayChange(quote: Item, changes: ReadonlyMap<string, string | null>): void {
    const next = changes.get('hs_status')
    if (isShared(quote) && [...changes.keys()].some(name => name !== 'hs_status')) throw invalid('This quote is locked. Set hs_status to DRAFT to change it.', 'QUOTE_LOCKED')
    if (!next || next === quote.values.get('hs_status')) return
    if (next === 'ACCEPTED' || (next === 'APPROVED' && this.hasApprovals)) throw invalid(`hs_status cannot be set to ${next}`, 'INVALID_QUOTE_STATUS', 'hs_status')
    if (!SHARED.includes(next)) return
    // "To publish a quote, it must have at least one line item, … contact, … deal"
    for (const kind of ['line_items', 'contacts', 'deals']) if (this.here.linked(quote, kind).length === 0) throw invalid(`A quote needs at least one of ${kind} to be published`, 'MISSING_ASSOCIATION')
    // "This option requires at least one buyer contact to be associated with the quote as a signer"
    if ((quote.values.get('hs_acceptance_method') ?? 'print_and_sign') !== 'clickwrap' && this.here.signers(quote).length === 0) throw invalid('This acceptance method needs a signer', 'MISSING_SIGNER')
  }
  /** Behind a change of it. */
  changed(quote: Item, before: string | undefined): void {
    const state = quote.values.get('hs_status')
    if (state === before) return
    if (state === 'APPROVAL_NOT_NEEDED' && this.hasApprovals) return this.here.write(quote, { hs_status: 'PENDING_APPROVAL' })
    if (!isShared(quote)) return this.here.write(quote, { hs_locked: 'false', hs_quote_link: null, hs_pdf_download_link: null })
    const page = `https://app.hubspot.com/made-up-quotes/${quote.id}-${this.here.next()}`
    this.here.write(quote, { hs_locked: 'true', hs_quote_number: quote.values.get('hs_quote_number') ?? `20270331-${quote.id.slice(-6)}`, hs_quote_link: page, hs_pdf_download_link: `${page}.pdf` })
    this.late.set(quote.id, 1)
  }
  /** What HubSpot counts, and what is not there yet. */
  countedIn(quote: Item): Record<string, string | null> {
    const left = this.late.get(quote.id) ?? 0
    if (left > 0) this.late.set(quote.id, left - 1)
    return { hs_quote_amount: this.amountOf(quote), ...(left > 0 && { hs_quote_link: null, hs_pdf_download_link: null }) }
  }

  /** What the customer reads. Nobody signs in for it: the link is enough. */
  page(call: Pick<AppCall, 'path'>, quotes: readonly Item[]): Answer {
    const link = `https://app.hubspot.com${call.path.replace(/\.pdf$/, '')}`
    const quote = quotes.find(one => !one.archived && isShared(one) && one.values.get('hs_quote_link') === link)
    if (!quote) return html(404, 'Not here', '<h1>This quote is not available</h1>')
    const safe = (value: string | undefined): string => (value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    const currency = quote.values.get('hs_currency') ?? 'EUR'
    const lines = this.linesOf(quote)
    const all = lines.map(sumOf).reduce((sum, { net, tax, total, full }) => ({ net: sum.net + net, tax: sum.tax + tax, total: sum.total + total, full: sum.full + full }), { net: 0n, tax: 0n, total: 0n, full: 0n })
    const say = (cents: bigint): string => `${written(cents, currency)} ${currency}`
    const rows = lines.map((line) => {
      const { net, tax, total, full } = sumOf(line)
      return `<tr><td>${safe(line.values.get('name'))}</td><td>${line.values.get('quantity') ?? '1'}</td><td>${line.values.get('price') ?? ''}</td><td>${say(full - net)}</td><td>${say(net)}</td><td>${say(tax)}</td><td>${say(total)}</td></tr>`
    })
    const people = this.here.linked(quote, 'contacts').map(({ values }) => `${safe(values.get('firstname'))} ${safe(values.get('lastname'))} (${safe(values.get('email'))})`)
    return html(200, safe(quote.values.get('hs_title')), `<h1>${safe(quote.values.get('hs_title'))}</h1><p>For ${people.join(', ')}. Good until ${(quote.values.get('hs_expiration_date') ?? '').slice(0, 10)}.</p>
<table><tr><th>What</th><th>How many</th><th>Price</th><th>Discount</th><th>Net</th><th>Tax</th><th>Total</th></tr>${rows.join('')}</table>
<p>Discount ${say(all.full - all.net)}. Net ${say(all.net)}. Tax ${say(all.tax)}. Total ${say(all.total)}.</p>`)
  }
}
