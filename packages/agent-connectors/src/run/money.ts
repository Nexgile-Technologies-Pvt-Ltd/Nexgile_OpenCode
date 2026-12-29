/**
 * Amounts as texts with the places of their currency, for systems of the accounts. An amount is never a number of ours, and nothing here rounds: one
 * with more places than its currency has is a mistake of whoever wrote it, and is refused before anything leaves.
 *
 * The places are those of ISO 4217: https://www.six-group.com/en/products-services/financial-information/data-standards.html
 */
import { BadInput } from '../calls/fill.ts'
import type { Json } from '../json.ts'

const PLACES: Readonly<Record<string, number>> = Object.fromEntries([
  ...['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'].map((one) => [one, 0]),
  ...['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'].map((one) => [one, 3]),
  ...['CLF', 'UYW'].map((one) => [one, 4]),
])
export const placesOf = (currency: string): number => PLACES[currency.trim().toUpperCase()] ?? 2

/** `EUR` */
export function currencyOf(value: Json | undefined, name = 'currency'): string {
  const text = typeof value === 'string' ? value.trim().toUpperCase() : ''
  if (!/^[A-Z]{3}$/.test(text)) throw new BadInput(`"${name}" has to be a currency in three letters, such as "EUR".`)
  return text
}

const AMOUNT = /^(-?)0*(\d{1,20})(?:\.(\d{1,10}))?$/
/** The parts of an amount without zeros that say nothing. Null: this is none. */
function partsOf(value: Json | undefined): { sign: string; whole: string; part: string } | null {
  const [, sign, whole, part = ''] = AMOUNT.exec(typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '') ?? []
  return whole === undefined ? null : { sign: sign!, whole, part: part.replace(/0+$/, '') }
}
const withPlaces = ({ sign, whole, part }: { sign: string; whole: string; part: string }, places: number): string => `${/[1-9]/.test(whole + part) ? sign : ''}${whole}${places === 0 && part === '' ? '' : `.${part.padEnd(places, '0')}`}`

/** An amount of an input, with exactly the places of its currency: "1190" in euros is "1190.00", and in yen "1190". */
export function amountOf(value: Json | undefined, currency: string, name: string): string {
  const parts = partsOf(value)
  if (!parts) throw new BadInput(`"${name}" has to be an amount such as "119.50".`)
  const places = placesOf(currency)
  if (parts.part.length > places) throw new BadInput(`"${name}" has ${parts.part.length} places behind the point, and ${currency} has ${places === 0 ? 'none' : `only ${places}`}. Nothing is rounded here.`)
  return withPlaces(parts, places)
}
/** An amount of a system, with the places of its currency. A price can have more of them, and keeps them. */
export function amountFrom(value: Json | undefined, currency: Json | undefined): string | null {
  const parts = partsOf(value)
  return parts && withPlaces(parts, typeof currency === 'string' ? placesOf(currency) : 2)
}
/** A quantity in its shortest form: "10.000" is "10". */
export function quantityFrom(value: Json | undefined): string | null {
  const parts = partsOf(value)
  return parts && withPlaces(parts, 0)
}
export function quantityOf(value: Json | undefined, name: string): string {
  const quantity = quantityFrom(value)
  if (quantity === null || quantity.startsWith('-') || quantity === '0') throw new BadInput(`"${name}" has to be a quantity above zero, such as "2.5".`)
  return quantity
}

/** An amount as a whole number of its smallest coin, for a system that counts so. */
export const inCoins = (amount: string, places: number): bigint => {
  const { sign, whole, part } = partsOf(amount)!
  return BigInt(`${sign}${whole}${part.padEnd(places, '0')}`)
}
export function fromCoins(coins: Json | bigint | undefined, places: number): string | null {
  if (!/^-?\d{1,30}$/.test(String(coins))) return null
  const text = String(coins).replace('-', '').padStart(places + 1, '0')
  return `${String(coins).startsWith('-') ? '-' : ''}${text.slice(0, text.length - places)}${places === 0 ? '' : `.${text.slice(-places)}`}`
}
/** Below zero when `one` is less, and 0 when both are the same, however they are written. */
export function compared(one: string, other: string): number {
  const [a, b] = [inCoins(one, 10), inCoins(other, 10)]
  return a < b ? -1 : a > b ? 1 : 0
}
