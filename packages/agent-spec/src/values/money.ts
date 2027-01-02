/** Amounts and other decimals. They are text from the Runtime to the page: a number would round them. */

type Language = 'en' | 'de'

export interface Money {
  value: string
  currency: string
}

const tagOf = (language: Language): string => (language === 'en' ? 'en-GB' : 'de-DE')
const placesIn = (value: string): number => /\.(\d+)$/.exec(value)?.[1]!.length ?? 0

/**
 * `EUR 1,800.00`, `1.800,00 EUR`. Every digit that is there is shown, and the currency by its code: "$" has many. The minus stands right at the digits,
 * `EUR -1,800.00`: a browser breaks `-EUR 1,800.00` behind the minus, and on the next line stands an amount that nobody owes.
 */
export function moneyIn(language: Language, { value, currency }: Money): string {
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return `${value} ${currency}`.trim()
  try {
    const options = { style: 'currency', currency, currencyDisplay: 'code' } as const
    const usual = new Intl.NumberFormat(tagOf(language), options).resolvedOptions().maximumFractionDigits ?? 0
    const digits = Math.max(placesIn(value), usual)
    const parts = new Intl.NumberFormat(tagOf(language), { ...options, minimumFractionDigits: digits, maximumFractionDigits: digits }).formatToParts(value as `${number}`)
    const first = parts.findIndex(({ type }) => type === 'integer')
    return parts.flatMap(({ type, value: part }, at) => (type === 'minusSign' ? [] : at === first && value.startsWith('-') ? ['-', part] : [part])).join('')
  } catch {
    // no code of three letters
    return `${decimalIn(language, value)} ${currency}`.trim()
  }
}

/**
 * `1250.5`, `1250,5`: with every digit that is there, also the last zeros. It has no sign between the thousands, because `1.250` is a thousand to one person
 * and one to another. What is no decimal stays as it came.
 */
export const decimalIn = (language: Language, value: string): string => (language === 'de' && /^-?\d+\.\d+$/.test(value) ? value.replace('.', ',') : value)

/** A decimal as a whole number of its smallest part. */
const scaled = (value: string, places: number): bigint => {
  const [whole = '0', part = ''] = value.split('.')
  return BigInt(`${whole}${part.padEnd(places, '0')}`)
}

/** `a + b` or `a - b`, exact. Null when one of them is no decimal. */
export function calculate(a: string, sign: '+' | '-', b: string): string | null {
  if (![a, b].every((one) => /^-?\d+(?:\.\d+)?$/.test(one))) return null
  const places = Math.max(placesIn(a), placesIn(b))
  const [left, right] = [scaled(a, places), scaled(b, places)]
  const result = sign === '+' ? left + right : left - right
  const digits = (result < 0n ? -result : result).toString().padStart(places + 1, '0')
  return `${result < 0n ? '-' : ''}${digits.slice(0, digits.length - places)}${places > 0 ? `.${digits.slice(-places)}` : ''}`
}
