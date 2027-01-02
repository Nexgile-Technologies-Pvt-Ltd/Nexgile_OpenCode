/**
 * "You get 84.03 euros back", and the customer has paid 100 (#2215, docs/agents/right-amounts.md). The number was really read, in `net_amount`, and beside it
 * stood `gross_amount: 100.00`. For a model both are the price. What is known here is the field in which a number stood: one that is without the tax, one that
 * counts cents, and one in another currency. It asks no model, and it says nothing where the same number also stands somewhere as the letter means it.
 */
import { isKeptInCents } from '../asked/cents.ts'
import { CURRENCIES, DISCOUNT, GROSS, isCurrency as isCurrencyField, isQuantity, isTaxItself, namesMoney, nameWords, NET, taxSaid } from '../names/index.ts'
import type { Json } from '../schema/index.ts'
import { type Fact, factsIn, isCurrency } from './facts.ts'
import { withUnit } from './hold.ts'
import { opened } from './one-of-several.ts'
import { sentencesOf } from './sentences.ts'

export interface AmountsSeen {
  /** What systems and rules have answered. */
  answers: readonly Json[]
  /** With what the case began, such as a form, or an event of a shop. What stands in it as a text, somebody outside has written. */
  began?: readonly Json[]
  /** What was read with the access of one person. Nobody else reads in which field it stood. */
  theirs?: readonly Json[]
  /** What the company has told the agent, and what colleagues have written. */
  told: readonly string[]
  /** What whoever writes to us has written. An amount that they name themselves is no news for them, but its currency can be a mistake of theirs. */
  said: readonly string[]
}
export type WrongAmountIs = 'without_tax' | 'in_cents' | 'other_currency'
export interface WrongAmount {
  path: string
  /** As it stands in the letter: "84.03 euros". */
  written: string
  is: WrongAmountIs
  /** The name of the field in which it was read. Null: it was read with the access of one person. */
  field: string | null
  /** What it is: "100.00 EUR" with the tax, "84.03 EUR" out of 8403 cents, "120.00 CHF". Null: nothing says how much it is with the tax. */
  right: string | null
}

const isObject = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)

// ── What was read ───────────────────────────────────────────────────────────────────────────────────

/** A number in a field. */
interface Seen {
  field: string
  number: number
  currency: string | null
  /** The source writes no hundredth. */
  isWhole: boolean
  isMoney: boolean
  isCents: boolean
  isTheirs: boolean
  tax: 'excluded' | 'included' | null
  /** With the tax: what stands beside it. */
  withTax: string | null
}
interface Field {
  name: string
  words: string[]
  raw: string
  number: number
  currency: string | null
  /** In which object it stands. */
  of: number
}

const NUMBER = /^[-+]?\d{1,15}(?:[.,'’ \u00a0\u202f]\d+)*$/u
/** "120.00 CHF", "€ 84,03" */
const WITH_CURRENCY = /^(?:(?:\p{Sc}|[A-Za-z]{3})\s?)?[-+]?\d[\d.,'’ \u00a0\u202f]*(?:\s?(?:\p{Sc}|[A-Za-z]{3}))?$/u
const SIGNS: Readonly<Record<string, string>> = { '€': 'EUR', $: 'USD', '£': 'GBP', '¥': 'JPY', zł: 'PLN', kč: 'CZK' }
const codeOf = (value: unknown): string | null => {
  const text = typeof value === 'string' ? value.trim() : ''
  return CURRENCIES.has(text.toLowerCase()) ? text.toUpperCase() : (SIGNS[text.toLowerCase()] ?? null)
}
/** The same number has one key, whoever writes it: "100", "100.00" and "1e2". */
const keyOf = (number: number): string => String(Math.round(Math.abs(number) * 1e6) / 1e6)

function numberOf(value: Json): { raw: string; number: number; currency: string | null } | null {
  if (typeof value === 'number') return Number.isFinite(value) ? { raw: String(value), number: Math.abs(value), currency: null } : null
  if (typeof value !== 'string' || value.length > 40) return null
  const raw = value.trim()
  if (!NUMBER.test(raw) && !WITH_CURRENCY.test(raw)) return null
  const digits = /\d[\d.,'’ \u00a0\u202f]*/u.exec(raw)![0].trim()
  // a program writes 1290.5 with a point, also where three digits stand behind it
  const number = /^\d+(?:\.\d+)?$/u.test(digits) ? Number(digits) : Number(factsIn(digits, { hasNames: false }).find(({ kind }) => kind === 'number')?.readings[0])
  const currency = codeOf(raw.replace(/[-+\d.,'’\s\u00a0\u202f]/gu, ''))
  return Number.isFinite(number) ? { raw: digits, number, currency } : null
}

const OF_AN_AMOUNT = new Set('amount value betrag wert montant valeur importe valor importo valore bedrag waarde kwota wartosc units'.split(' '))
/** `{ amount: "84.03", currency: "EUR" }` is one amount, and its name is the one of the field around it. */
function wrapped(value: Json): { raw: string; number: number; currency: string } | null {
  if (!isObject(value)) return null
  const fields = Object.entries(value)
  const currency = fields.flatMap(([name, one]) => (isCurrencyField(name) ? [codeOf(one)] : [])).find((one) => one !== null)
  const amounts = fields.filter(([name]) => nameWords(name).every((word) => OF_AN_AMOUNT.has(word)))
  const number = amounts.length === 1 ? numberOf(amounts[0]![1]) : null
  return currency != null && number ? { ...number, currency } : null
}
/** `total_eur`, `price_usd` */
const currencyIn = (words: readonly string[]): string | null => codeOf(words.find((word) => CURRENCIES.has(word) && word !== 'all' && word !== 'try'))

const MORE_MONEY = new Set('subtotal subtotals zwischensumme sous soustotal paid due refunded refund balance deposit discount shipping tax bezahlt offen saldo rabatt versand solde reste descuento envio sconto spedizione korting verzending desconto'.split(' '))
const isMoneyField = (name: string): boolean => namesMoney(name) || (!isQuantity(name) && nameWords(name).some((word) => MORE_MONEY.has(word)))
const CENTS = (name: string): boolean => isKeptInCents(name, { type: 'integer' } as never) || /(?:^| )(?:minor|smallest)(?: |$)|(?:^| )(?:pence|grosze|groszy|cents)$/u.test(nameWords(name).join(' '))
const NET_MORE = new Set('imponibile imponible liquido nettowert nettobetrag netta'.split(' '))
const RATE = /(?:^| )(?:rate|percent|percentage|pct|satz|prozent|prozentsatz|taux|tasa|tipo|aliquota|aliquote|percentuale|percentual|taxa|tarief|stawka)(?: |$)/u
const TAX_WORD = /(?:^| )(?:tax|taxes|vat|gst|hst|mwst|mw st|ust|steuer|steuersatz|mwstsatz|ustsatz|umsatzsteuer|mehrwertsteuer|tva|iva|igv|impuesto|imposta|imposto|btw|moms|podatek|podatku)(?: |$)/u
/** Rates of the tax on what is sold, as they are in most countries of these languages. */
const RATES = [4, 5, 5.5, 6, 7, 7.7, 8, 8.1, 9, 10, 12, 13, 13.5, 15, 16, 18, 19, 20, 21, 22, 23, 24, 25, 25.5, 27]
const isSame = (one: number, other: number): boolean => Math.abs(one - other) < 0.0151
/** `price` and `price_incl_vat`, `Amount` and `Amount_Including_VAT`. */
const isRestOf = (words: readonly string[], more: readonly string[]): boolean => words.length > 0 && words.length < more.length && words.every((word, at) => more[at] === word)

/** A record with more numbers is a table of something, and no order. */
const MOST_FIELDS = 300
/** What the names and the numbers of one record say of the tax in its amounts. A record can have objects in it, such as `totals` and `tax`. */
function taxesIn(fields: readonly Field[]): Map<Field, Pick<Seen, 'tax' | 'withTax'>> {
  const all = new Map<Field, Pick<Seen, 'tax' | 'withTax'>>()
  if (fields.length > MOST_FIELDS) return all
  const taxes = fields.filter(({ name, words }) => isTaxItself(name) && !RATE.test(words.join(' ')))
  const amounts = fields.filter((one) => !taxes.includes(one) && one.number > 0 && !isQuantity(one.name) && !RATE.test(one.words.join(' ')))
  const hasDiscount = fields.some(({ name, number }) => DISCOUNT.test(name) && number > 0)
  const said = (one: Field): 'excluded' | 'included' | null => taxSaid(one.words.join(' ')) ?? taxSaid(one.name)
  const isNet = ({ words }: Field): boolean => words.some((word) => NET.has(word) || NET_MORE.has(word))
  const isGross = ({ words }: Field): boolean => words.some((word) => GROSS.has(word))
  for (const one of amounts) {
    const own = said(one)
    if (own === 'included') { all.set(one, { tax: 'included', withTax: null }); continue }
    const beside = fields.filter(({ of }) => of === one.of)
    const rates = beside.filter(({ words }) => RATE.test(words.join(' ')) && TAX_WORD.test(words.join(' '))).map(({ number }) => (number > 0 && number < 1 ? number * 100 : number))
    const besideIt = taxes.filter(({ of }) => of === one.of)
    // on what is sold abroad there is often none, and then both are the same
    if ([...besideIt.map(({ number }) => number), ...rates].some((rate) => rate === 0) && !besideIt.some(({ number }) => number > 0)) continue
    const larger = amounts.filter((other) => other !== one && other.number > one.number && said(other) !== 'excluded' && !isNet(other))
    // 84.03 and 15.97 are 100.00, whatever they are called
    const added = larger.find((other) => taxes.some(({ number }) => number > 0 && number < one.number && isSame(one.number + number, other.number)))
    const byRate = (other: Field): boolean => (rates.length > 0 ? rates : RATES).some((rate) => rate > 0 && isSame(one.number * (1 + rate / 100), other.number))
    const named = larger.find((other) => other.of === one.of && byRate(other) && (own === 'excluded' || (!hasDiscount && (said(other) === 'included' ? isNet(one) || isRestOf(one.words, other.words) : isNet(one) && isGross(other)))))
    const other = added ?? named
    if (other) all.set(one, { tax: 'excluded', withTax: inFull(other.number, other.currency) })
    else if (own === 'excluded' || (isNet(one) && !hasDiscount && besideIt.some(({ number }) => number > 0 && number < one.number))) {
      const tax = besideIt.length === 1 && RATES.some((rate) => isSame((one.number * rate) / 100, besideIt[0]!.number)) ? besideIt[0]! : null
      all.set(one, { tax: 'excluded', withTax: tax && inFull(one.number + tax.number, one.currency) })
    }
  }
  return all
}
/** In these nobody writes a hundredth. */
const WHOLE_ONLY = new Set(['JPY', 'KRW', 'CLP', 'VND'])
/** "100.00 EUR" */
const inFull = (number: number, currency: string | null): string => (currency !== null && WHOLE_ONLY.has(currency) && Number.isInteger(number) ? String(number) : number.toFixed(2)) + (currency === null ? '' : ` ${currency}`)

const MOST_TEXT = 2_000_000
const MOST_DEEP = 30
function lookInto(all: ReadonlyArray<{ value: Json; isTheirs?: boolean; isBegun?: boolean }>): { seen: Map<string, Seen[]>; texts: string[]; written: string[] } {
  const seen = new Map<string, Seen[]>()
  const [texts, written] = [[] as string[], [] as string[]]
  let left = MOST_TEXT
  let objects = 0
  const looks = ({ value: whole, isTheirs = false, isBegun = false }: (typeof all)[number]): void => {
    /** `record`: the fields of the record that it is a part of. Each of several in a list is a record of its own. */
    const walk = (given: Json, around: string | null, record: Field[] | null, deep: number): void => {
      const value = opened(given)
      if (deep > MOST_DEEP || left < 0) return
      if (Array.isArray(value)) return value.forEach((one) => walk(one, around, value.length === 1 ? record : null, deep + 1))
      if (typeof value === 'string') {
        left -= value.length
        if (/\d/u.test(value)) (isBegun ? written : texts).push(value)
        return
      }
      if (!isObject(value)) return
      const of = objects++
      const fields = record ?? []
      const currency = Object.entries(value).flatMap(([name, one]) => (isCurrencyField(name) ? [codeOf(one)] : [])).find((one) => one !== null) ?? around
      for (const [name, one] of Object.entries(value)) {
        const amount = wrapped(one) ?? numberOf(one)
        const words = nameWords(name)
        if (amount === null) walk(one, currency, fields, deep + 1)
        else fields.push({ name, words, raw: amount.raw, number: amount.number, currency: amount.currency ?? currencyIn(words) ?? currency, of })
      }
      if (record === null) keep(fields)
    }
    const keep = (fields: readonly Field[]): void => {
      const taxes = taxesIn(fields)
      for (const field of fields) {
        const { name, words, raw, number, currency } = field
        const isWhole = /^\d+$/u.test(raw)
        const isCents = CENTS(name) && Number.isInteger(number)
        const isMoney = !isQuantity(name) && (isMoneyField(name) || /\d[.,]\d{2}$/u.test(raw) || (currency !== null && words.every((word) => OF_AN_AMOUNT.has(word))))
        const one: Seen = { field: name, number, currency, isWhole, isMoney, isCents, isTheirs, ...(taxes.get(field) ?? { tax: null, withTax: null }) }
        add(seen, keyOf(number), one)
        // whoever writes 84.03 out of 8403 cents is right
        if (isCents) add(seen, keyOf(number / 100), inHundredths(one))
      }
    }
    walk(whole, null, null, 0)
  }
  all.forEach(looks)
  return { seen, texts, written }
}
const inHundredths = (one: Seen): Seen => ({ ...one, number: one.number / 100, isCents: false, isWhole: false, withTax: one.withTax === null ? null : one.withTax.replace(/^\d+(?:\.\d+)?/u, (digits) => (Number(digits) / 100).toFixed(2)) })
function add<T>(to: Map<string, T[]>, key: string, one: T): void {
  const known = to.get(key)
  if (known) known.push(one)
  else to.set(key, [one])
}

// ── What the letter says ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** "84.03 euros net", "plus 19 % VAT", "zzgl. MwSt.", "hors taxes", "sin IVA", "bez VAT": it says that the tax is not in it, or has the tax beside it. */
const OF_TAX = /(?<![\p{L}\p{N}])(?:vat|tax(?:es)?|gst|hst|mw\.?\s?st|ust|umsatzsteuer|mehrwertsteuer|steuern?|tva|taxes?|ht|h\.t|iva|i\.v\.a|igv|impuestos?|impost[aeoi]s?|btw|moms|podat\p{L}+|net|nett|netto\p{L}*|netta|nette|neto|neta|netos|netas|nets|nettes|opodatkowan\p{L}+|suma cz[ęe][śs]ciowa|imponibile|imponible|l[íi]quid[oa]|sub-?\s?totals?|zwischensumme|sous-total|subtotale|subtotaal|tussentotaal)(?![\p{L}\p{N}])/iu
const WITH_TAX = /(?<![\p{L}\p{N}])(?:with|incl(?:uding|usive of|\.)?|inkl(?:usive|\.)?|mit|einschlie(?:ß|ss)lich|avec|y compris|incluyendo|con|compres[aoei]|inclus[aoei]?|com|incluindo|met|inclusief|z|ze|w tym|zawiera)\s+(?:(?:the|all|der|die|das|la|le|les|el|l['’]|los|dell['’]|de|di|\d+(?:[.,]\d+)?\s?%)\s*)*(?:vat|tax(?:es)?|gst|mw\.?\s?st|ust|umsatzsteuer|mehrwertsteuer|steuern?|tva|iva|impuestos?|impost[aeoi]s?|btw|podat\p{L}+)|(?<![\p{L}\p{N}])(?:vat|tax|mw\.?\s?st|ust|tva|iva|btw)\s+(?:is\s+)?(?:incl\p{L}*|inkl\p{L}*|inclus\p{L}*|incluid\p{L}*|compres\p{L}*|comprise?s?|inbegrepen|enthalten)|(?<![\p{L}\p{N}])t\.?t\.?c(?![\p{L}\p{N}])/giu
const speaksOfTax = (text: string): boolean => OF_TAX.test(text.replace(WITH_TAX, ' '))
/** "84.03 euros, so 100.00 euros with VAT": what comes behind the amount says how much it is with the tax. */
const SO_MUCH = /^\P{L}{0,12}(?:[(=/]|(?<!\p{L})(?:so|or|that is|that makes|i\.e\.|also|oder|das sind|d\.\s?h\.|bzw\.|ou|soit|c['’]est-à-dire|o|es decir|o sea|cioè|ovvero|ossia|dus|of|ofwel|oftewel|ou seja|czyli|lub)(?!\p{L}))\P{L}{0,8}\d/iu
const saysBoth = (behind: string): boolean => SO_MUCH.test(behind) && new RegExp(WITH_TAX.source, 'iu').test(behind)

const DOLLARS = new Set(['USD', 'CAD', 'AUD', 'NZD', 'HKD', 'SGD', 'TWD', 'MXN', 'ARS', 'CLP', 'COP'])
const CROWNS = new Set(['SEK', 'NOK', 'DKK', 'CZK'])
const OF_A_COUNTRY: Readonly<Record<string, string>> = { us: 'USD', u: 'USD', ca: 'CAD', c: 'CAD', a: 'AUD', au: 'AUD', nz: 'NZD', hk: 'HKD', s: 'SGD', sg: 'SGD', r: 'BRL', mx: 'MXN', nt: 'TWD' }
/** The currencies that the writer can mean. Null: the text names none. */
function currenciesOf(text: string, { unit, start, end }: Fact): ReadonlySet<string> | null {
  const before = /(\p{L}{0,2})([$¥])[\s\u00a0]?$/u.exec(text.slice(Math.max(0, start - 6), start))
  if (before?.[2] === '¥') return new Set(['JPY', 'CNY'])
  if (before) { const own = OF_A_COUNTRY[before[1]!.toLowerCase()]; return own === undefined ? DOLLARS : new Set([own]) }
  const code = /(?<!\p{L})([A-Z]{3})[\s\u00a0]?$/u.exec(text.slice(Math.max(0, start - 5), start))?.[1]
  const behind = /^(?:,--?|,[-–]|\.[-–]+)?[\s\u00a0]?(\p{Sc}|\p{L}+)/u.exec(text.slice(end, end + 24))?.[1]
  for (const one of [code, behind]) if (one !== undefined && one === one.toUpperCase() && CURRENCIES.has(one.toLowerCase())) return new Set([one])
  const word = behind?.toLowerCase() ?? ''
  if (/^(?:\$|d[oó]lar(?:es|s)?|dollars?|dollari|dolar\p{L}*)$/u.test(word)) return DOLLARS
  if (/^(?:kr|kronor|kroner|kronen|crowns?|couronnes?|coronas?|corone|koron\p{L}*)$/u.test(word)) return CROWNS
  return isCurrency(unit) ? new Set([unit!]) : null
}

/** One amount of the letter. */
interface Written {
  written: string
  keys: string[]
  currencies: ReadonlySet<string> | null
  /** What comes right behind it. */
  behind: string
  start: number
}
/** "84.03 euros", "EUR 100", "84.03". A number without a currency and without cents counts something else. */
function amountsOf(text: string): Written[] {
  return factsIn(text, { hasNames: false }).flatMap((fact) => {
    if (fact.kind !== 'number' || fact.unit === 'cent' || fact.unit === '%') return []
    const currencies = currenciesOf(text, fact)
    if (currencies === null && (fact.unit !== null || !/\d[.,]\d{2}$/u.test(fact.text))) return []
    const keys = fact.readings.map((one) => keyOf(Number(one))).filter((one) => one !== '0' && one !== 'NaN')
    return keys.length === 0 ? [] : [{ written: inOne(writtenAs(text, fact)), keys, currencies, start: fact.start, behind: text.slice(fact.end, fact.end + BESIDE).replace(/^[\s\u00a0]?(?:\p{Sc}|\p{L}+)/u, '') }]
  })
}
/** "How much is it net?": whoever asks so wants the amount without the tax. */
export const asksForNet = (text: string): boolean => speaksOfTax(text)
/** Whether a text speaks of money at all, for whoever would have to read a lot first. */
export const hasAmounts = (text: string): boolean => /\d/u.test(text) && amountsOf(text).length > 0
/** With a sign or a word of a currency that `withUnit` does not know: "120 kr", "120 dólares". */
function writtenAs(text: string, fact: Fact): string {
  const written = withUnit(text, fact)
  const country = written.startsWith('$') ? /\p{L}{1,2}(?=\$[\s\u00a0]?$)/u.exec(text.slice(Math.max(0, fact.start - 5), fact.start))?.[0] : undefined
  if (written !== fact.text) return `${country ?? ''}${written}`
  const behind = /^[\s\u00a0]?(?:\p{Sc}|kr|d[oó]lares|dollari|francs|franchi|francos|zł|kronor|kroner)(?!\p{L})/iu.exec(text.slice(fact.end))?.[0]
  return behind === undefined ? written : `${fact.text}${behind}`
}
const inOne = (text: string): string => text.replace(/\s+/gu, ' ').trim()

/** The number, in each way in which a text has it: "1,290.00", "1.290", "1290.-". */
function inTexts(key: string): RegExp {
  const [whole, part] = key.split('.') as [string, string?]
  const groups = whole.replace(/\B(?=(\d{3})+(?!\d))/gu, "[.,'’ \\u00a0\\u202f]?")
  return new RegExp(`(?<![\\d.,])${groups}${part === undefined ? '(?:[.,](?:0+|[-–]+))?' : `[.,]${part}0*`}(?![\\d]|[.,]\\d)`, 'gu')
}

/** Up to the next empty line. */
const PARAGRAPH = /(?:[^\n]|\n(?![^\S\n]*\n))+/gu
const MOST_TOLD = 10
/** So many amounts of a letter are looked at, the first ones, and so many places of the same number in what was read. */
const MOST_LOOKED = 300
const MOST_PLACES = 300
const once = <T>(work: () => T): (() => T) => { let done: { is: T } | undefined; return () => (done ??= { is: work() }).is }
/** So much of a text beside a number says what it is. */
const BESIDE = 60

/** What was read, by its numbers. A chat asks it for each sentence again, and what was read stays the same. */
export class AmountsRead {
  private readonly seen: ReadonlyMap<string, readonly Seen[]>
  /** What systems have answered as a text, and what the company has told the agent. */
  private readonly ours: readonly string[]
  /** What somebody outside has written. */
  private readonly written: readonly string[]
  private readonly known = new Map<string, Known>()

  constructor({ answers, theirs = [], began = [], told, said }: AmountsSeen) {
    const { seen, texts, written } = lookInto([...answers.map((value) => ({ value })), ...theirs.map((value) => ({ value, isTheirs: true })), ...began.map((value) => ({ value, isBegun: true }))])
    this.seen = seen
    this.ours = [...texts, ...told]
    this.written = [...written, ...said]
  }

  /** Nothing with a number in it was read. */
  get isEmpty(): boolean {
    return this.seen.size === 0 && this.ours.length === 0 && this.written.length === 0
  }

  /** The amounts of a letter that are something else than it says. */
  in(texts: ReadonlyArray<{ path: string; text: string }>): WrongAmount[] {
    const all = new Map<string, WrongAmount>()
    for (const { path, text } of texts) {
      for (const { found } of this.each(text)) {
        if (!all.has(`${path} ${found.written}`)) all.set(`${path} ${found.written}`, { path, ...found })
        if (all.size >= MOST_TOLD) return [...all.values()]
      }
    }
    return [...all.values()]
  }

  /** The first of them in a text that is still being written. `isForGood`: nothing behind it can say any more that the tax is not in it, because its paragraph is over. */
  firstIn(begun: string, counts: (found: Pick<WrongAmount, 'is'>) => boolean = () => true): { at: number; isForGood: boolean } | null {
    for (const { found, start, isOver } of this.each(begun)) if (counts(found)) return { at: start, isForGood: isOver }
    return null
  }

  private *each(text: string): Generator<{ found: Omit<WrongAmount, 'path'>; start: number; isOver: boolean }> {
    const isAllNet = once(() => sentencesOf(text).some(({ start, end }) => { const one = text.slice(start, end); return !/\d[.,]\d{2}/u.test(one) && taxSaid(one) === 'excluded' }))
    let left = MOST_LOOKED
    for (const { 0: block, index } of text.matchAll(PARAGRAPH)) {
      const isOfTax = once(() => speaksOfTax(block))
      for (const amount of amountsOf(block)) {
        if (left-- <= 0) return
        const found = this.look(amount, () => isOfTax() || saysBoth(amount.behind) || isAllNet())
        if (found) yield { found: { written: amount.written, ...found }, start: index + amount.start, isOver: index + block.length < text.length }
      }
    }
  }

  /** An amount that an action moves, such as a refund. `saysTax`: its field says by its name or its description that the tax is not in it. */
  ofAction({ value, currency, saysTax }: { value: string; currency: string | null; saysTax: boolean }): Omit<WrongAmount, 'path'> | null {
    const number = numberOf(value)
    if (number === null || number.number === 0) return null
    const code = codeOf(currency)
    const found = this.look({ keys: [keyOf(number.number)], currencies: code === null ? null : new Set([code]) }, () => saysTax)
    return found && { written: currency === null ? value : `${value} ${currency}`, ...found }
  }

  private look({ keys, currencies }: Pick<Written, 'keys' | 'currencies'>, saysTax: () => boolean): Is | null {
    // "1.290" can be two numbers, and it is right when one of them is
    const all = keys.map((key) => this.about(key)).filter(({ seen }) => seen.length > 0)
    const each = all.map((one) => this.cents(one, currencies) ?? currencyOf(one, currencies) ?? taxOf(one, saysTax))
    return each.length > 0 && each.every((one) => one !== null) ? each[0]! : null
  }

  /** `amount_cents: 8403`, and the letter says "8,403 euros". */
  private cents({ key, seen, known }: About, currencies: Written['currencies']): Is | null {
    const money = seen.filter(({ isMoney, isCents }) => isMoney || isCents)
    if (currencies === null || known.isPlain || money.length === 0 || key.includes('.') || Number(key) < 100) return null
    const isOne = money.every(({ isCents }) => isCents) || (money.every(({ isWhole }) => isWhole) && this.saysInFull(keyOf(Number(key) / 100)))
    return isOne ? { is: 'in_cents', field: fieldOf(money), right: inFull(Number(key) / 100, money.find(({ currency }) => currency !== null)?.currency ?? null) } : null
  }
  /** 84.03 stands somewhere else as it is, in a field or in a text. */
  private saysInFull(key: string): boolean {
    return (this.seen.get(key) ?? []).some(({ isWhole, isMoney }) => !isWhole && isMoney) || this.knownOf(key).isPlain
  }

  private about(key: string): About {
    const seen = this.seen.get(key) ?? []
    const known = this.knownOf(key)
    // a shop that keeps whole cents without saying so: 8403 and the letter has made 84.03 out of it
    const inCents = seen.length > 0 || Number(key) < 1 ? [] : (this.seen.get(keyOf(Number(key) * 100)) ?? []).filter(({ isWhole, isMoney, currency }) => isWhole && isMoney && currency !== null).map(inHundredths)
    return { key, seen: seen.length > 0 || inCents.length > 0 ? [...seen, ...inCents] : this.labelled(key), known }
  }
  /** "Net 84.03, VAT 15.97, total 100.00" in an invoice that was read as a text. */
  private labelled(key: string): Seen[] {
    return [...this.ours, ...this.written].flatMap((text) => netInText(text, key))
  }
  private knownOf(key: string): Known {
    let known = this.known.get(key)
    if (!known) {
      const ours = saidWith(this.ours, key)
      known = { currencies: ours.currencies, isPlain: ours.isPlain || saidWith(this.written, key).isPlain }
      this.known.set(key, known)
    }
    return known
  }
}
type Is = Pick<WrongAmount, 'is' | 'field' | 'right'>
interface About { key: string; seen: readonly Seen[]; known: Known }
interface Known {
  /** With which a text of ours has this number. */
  currencies: ReadonlySet<string>
  /** A text has it as an amount, and says nothing of a tax beside it. */
  isPlain: boolean
}

/** `total: 120.00, currency: CHF`, and the letter says "120 euros". */
function currencyOf({ seen, known }: About, currencies: Written['currencies']): Is | null {
  const named = seen.filter(({ currency, isMoney }) => currency !== null && isMoney)
  if (currencies === null || named.length === 0 || named.some((one) => currencies.has(one.currency!)) || [...known.currencies].some((one) => currencies.has(one))) return null
  return { is: 'other_currency', field: fieldOf(named), right: inFull(named[0]!.number, named[0]!.currency) }
}
/** `net_amount: 84.03, gross_amount: 100.00`, and the letter says nothing of a tax. */
function taxOf({ seen, known }: About, saysTax: () => boolean): Is | null {
  const money = seen.filter(({ field, isCents }) => !isQuantity(field) && !isCents)
  if (money.length === 0 || known.isPlain || !money.every(({ tax }) => tax === 'excluded') || saysTax()) return null
  const best = money.find(({ withTax, isTheirs }) => withTax !== null && !isTheirs) ?? money[0]!
  return { is: 'without_tax', field: fieldOf([best]), right: best.isTheirs ? null : best.withTax }
}

/** Each place at which a text has this number as an amount, with a little of the text around it. */
function* placesOf(text: string, wanted: RegExp): Generator<{ around: string; fact: Fact; from: number }> {
  for (const { 0: one, index } of text.matchAll(wanted)) {
    const from = Math.max(0, index - BESIDE)
    const around = text.slice(from, index + one.length + BESIDE)
    const fact = factsIn(around, { hasNames: false }).find(({ kind, start, end }) => kind === 'number' && start <= index - from && end > index - from)
    if (fact && (currenciesOf(around, fact) !== null || /\d[.,]\d{2}$/u.test(fact.text))) yield { around, fact, from }
  }
}
function saidWith(texts: readonly string[], key: string): Known {
  const wanted = inTexts(key)
  const currencies = new Set<string>()
  let isPlain = false
  let left = MOST_PLACES
  for (const text of texts) {
    for (const { around, fact } of placesOf(text, wanted)) {
      if (left-- <= 0) return { currencies, isPlain }
      for (const code of currenciesOf(around, fact) ?? []) currencies.add(code)
      isPlain ||= !speaksOfTax(lineAround(around, fact.start, fact.end))
    }
  }
  return { currencies, isPlain }
}
function lineAround(text: string, start: number, end: number): string {
  const until = text.indexOf('\n', end)
  return text.slice(text.lastIndexOf('\n', start) + 1, until === -1 ? text.length : until)
}
/** So far from a net amount stand the tax and the whole one. */
const NEAR = 400
function netInText(text: string, key: string): Seen[] {
  const net = Number(key)
  let left = MOST_PLACES
  for (const { around, fact, from } of placesOf(text, inTexts(key))) {
    if (left-- <= 0) break
    // what stands between the number before it and this one is what it is called
    const label = inOne(lineAround(around, fact.start, fact.start).slice(0, fact.start - around.lastIndexOf('\n', fact.start - 1) - 1).replace(/^.*\d\S*(?:\s?(?:\p{Sc}|%|[A-Z]{3})(?!\p{L}))?/su, '').replace(/(?:\p{Sc}|(?<!\p{L})[A-Z]{3})\s*$/u, '').replace(/[\s:.|–-]+$/u, ''))
    if (label === '' || label.length > 40 || !(taxSaid(label) === 'excluded' || SUBTOTAL.test(label) || nameWords(label).some((word) => NET.has(word) || NET_MORE.has(word)))) continue
    const at = from + fact.start
    const near = text.slice(Math.max(0, at - NEAR), at + NEAR)
    const others = factsIn(near, { hasNames: false }).filter(({ kind, text: one }) => kind === 'number' && /\d[.,]\d{2}$/u.test(one)).map(({ readings }) => Number(readings[0]))
    const whole = others.find((one) => one > net && others.some((tax) => tax > 0 && tax < net && isSame(net + tax, one)) && RATES.some((rate) => isSame(net * (1 + rate / 100), one)))
    if (whole === undefined) continue
    const [currency = null] = [...(currenciesOf(around, fact) ?? [])]
    return [{ field: label, number: net, currency: null, isWhole: false, isMoney: true, isCents: false, isTheirs: false, tax: 'excluded', withTax: inFull(whole, currency) }]
  }
  return []
}
const SUBTOTAL = /(?<!\p{L})(?:sub-?\s?total|zwischensumme|sous-total|subtotale|subtotaal|tussentotaal|base imponible|imponibile|total ht)(?!\p{L})/iu
/** The first name that somebody else may read. */
const fieldOf = (seen: readonly Seen[]): string | null => seen.find(({ isTheirs }) => !isTheirs)?.field ?? null
