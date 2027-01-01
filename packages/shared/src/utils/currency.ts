/**
 * Amounts of money in tables and sheets: which currency an amount is in, and how it is shown. A table or a sheet names
 * its currency by the ISO 4217 code (`EUR`); without one it means US dollars, as it always did.
 */

export const DEFAULT_CURRENCY = 'USD'

/** The currencies a person picks from. Any other ISO code shows too. */
export const COMMON_CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF', 'JPY', 'INR'] as const

const CODE_OF_SIGN: Readonly<Record<string, string>> = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR' }

/** A currency written as its code or its sign, as its code; `USD` for anything else. */
export function currencyCode(value: unknown): string {
  return currencyCodeOf(value) ?? DEFAULT_CURRENCY
}

/** A currency written as its code or its sign, as its code; undefined for anything else. */
export function currencyCodeOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return CODE_OF_SIGN[text] ?? (/^[a-z]{3}$/i.test(text) ? text.toUpperCase() : undefined)
}

const formats = new Map<string, Intl.NumberFormat>()

/** One formatter per locale and currency: a grid formats thousands of cells per frame. */
function moneyFormat(currency: unknown, locale: string | undefined, whole: boolean): Intl.NumberFormat {
  const code = currencyCode(currency)
  const key = `${locale ?? ''}|${code}|${whole}`
  let format = formats.get(key)
  if (!format) {
    format = new Intl.NumberFormat(locale, { style: 'currency', currency: code, ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) })
    formats.set(key, format)
  }
  return format
}

export interface MoneyOptions {
  locale?: string
  /** Without cents. */
  whole?: boolean
}

export function formatMoney(value: number, currency: unknown, { locale, whole = false }: MoneyOptions = {}): string {
  return moneyFormat(currency, locale, whole).format(value)
}

/** What stands before an amount in this currency: `€`, or `CHF ` for one without a sign. */
export function currencyPrefix(currency: unknown): string {
  const sign = moneyFormat(currency, 'en-US', false).formatToParts(1).find(part => part.type === 'currency')?.value ?? ''
  return /[a-z]$/i.test(sign) ? `${sign} ` : sign
}

/** The number format of a spreadsheet file for amounts in this currency. */
export function currencyFormatCode(currency: unknown, { whole = false }: { whole?: boolean } = {}): string {
  const digits = whole ? 0 : moneyFormat(currency, 'en-US', false).resolvedOptions().maximumFractionDigits ?? 2
  return `"${currencyPrefix(currency)}"#,##0${digits > 0 ? `.${'0'.repeat(digits)}` : ''}`
}

/** As people write them where the currency is at home, beside what stands in our own files (`currencyPrefix`). */
const CODE_OF_WORD: ReadonlyMap<string, string> = new Map(Object.entries({ ...CODE_OF_SIGN, US$: 'USD', C$: 'CAD', AU$: 'AUD', S$: 'SGD', zł: 'PLN', Kč: 'CZK', Ft: 'HUF', '₺': 'TRY' }))
/** Several countries write `$`, `¥` or `kr`. Then the country says which one it is: `[$$-1009]` are Canadian dollars. */
const CODE_IN_COUNTRY: ReadonlyMap<string, string> = new Map(Object.entries({
  '$ 1009': 'CAD', '$ C0C': 'CAD', '$ C09': 'AUD', '$ 1409': 'NZD', '$ 80A': 'MXN', '$ C04': 'HKD', '$ 404': 'TWD', '$ 1004': 'SGD',
  '¥ 804': 'CNY', 'kr 41D': 'SEK', 'kr 406': 'DKK', 'kr 414': 'NOK', 'kr 814': 'NOK',
}))
let prefixes: ReadonlyMap<string, string> | undefined
/** What `currencyPrefix` writes before an amount, such as `R$` and `CN¥`, by what it is. No two currencies have the same. */
const codeOfPrefix = (sign: string): string | undefined =>
  (prefixes ??= new Map(Intl.supportedValuesOf('currency').map((code) => [currencyPrefix(code).trim(), code]))).get(sign)

/**
 * The currency that a spreadsheet file's number format shows (`"€"#,##0.00`, `"R$"#,##0.00`, `[$€-407]`, `[$CHF]`), undefined when
 * it shows none. `[$-409]` names only a language.
 */
export function currencyOfFormatCode(formatCode: string): string | undefined {
  const code = formatCode.replace(/\[\$-[^\]]*\]/g, '')
  const named = /\[\$([A-Z]{3})\b/.exec(code) ?? /"\s?([A-Z]{3})\s?"/.exec(code)
  if (named) return named[1]
  for (const [, ofCountry, country = '', quoted] of code.matchAll(/\[\$([^\]-]+)(?:-0*([1-9A-Fa-f][0-9A-Fa-f]*|(?<=0)))?\]|"([^"]*)"/g)) {
    const sign = (ofCountry ?? quoted ?? '').trim()
    const known = CODE_IN_COUNTRY.get(`${sign} ${country.toUpperCase()}`) ?? CODE_OF_WORD.get(sign) ?? codeOfPrefix(sign)
    if (known !== undefined) return known
  }
  // one behind letters belongs to a currency that is not known here, and is no dollar of the United States
  const sign = /(?<!\p{L})[$€£¥₹]/u.exec(code.replace(/\[\$(?=[^\]])/g, '['))
  return sign ? CODE_OF_SIGN[sign[0]] : undefined
}

const SIGN_OR_CODE = `[$€£¥₹]|${COMMON_CURRENCIES.join('|')}`
const MONEY_BEFORE = new RegExp(`^(-?)\\s?(${SIGN_OR_CODE})\\s?(-?)([\\d.,]+)$`)
const MONEY_AFTER = new RegExp(`^(-?)([\\d.,]+)\\s?(${SIGN_OR_CODE})$`)

/** An amount of money as a person types it (`€12.50`, `12,50 €`, `CHF 1,200`); undefined for any other text. */
export function parseMoney(text: string): { value: number; currency: string } | undefined {
  const trimmed = text.trim()
  const before = MONEY_BEFORE.exec(trimmed)
  const after = before ? null : MONEY_AFTER.exec(trimmed)
  const [minus, sign, digits] = before
    ? [Boolean(before[1]) !== Boolean(before[3]), before[2]!, before[4]!]
    : after ? [Boolean(after[1]), after[3]!, after[2]!] : [false, '', '']
  const value = parseTypedNumber(digits)
  return value === undefined ? undefined : { value: minus ? -value : value, currency: currencyCode(sign) }
}

/**
 * The digits of a typed amount as a number: `1,234.50` and `1.234,50` alike. A comma before one or two last digits is a
 * decimal comma, never a mark between thousands. Undefined when the marks fit neither way.
 */
export function parseTypedNumber(digits: string): number | undefined {
  if (/^(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?$/.test(digits) && /\d/.test(digits)) return Number(digits.replace(/,/g, ''))
  if (/^(\d{1,3}(\.\d{3})+|\d+),\d{1,2}$/.test(digits)) return Number(digits.replace(/\./g, '').replace(',', '.'))
  return undefined
}
