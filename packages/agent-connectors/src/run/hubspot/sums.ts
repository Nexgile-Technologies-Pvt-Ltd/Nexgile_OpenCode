/**
 * What the lines of a quote come to, to the cent: whole numbers of the smallest coin, and nothing is ever a number with a point in it.
 *
 * A line is quantity × price, less a discount in percent or for each piece, and then its tax. Not documented is where HubSpot rounds. It is done here
 * for each line, first the net and then the tax, half a coin up, as an invoice does it. Where HubSpot says another amount, its amount counts, because
 * the customer reads that one, and whoever shares the quote is told so.
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json } from '../../json.ts'
import { fromCoins, inCoins, placesOf, quantityFrom } from '../money.ts'

export interface Line { quantity: string; price: string; /** In percent. */ discountPercent?: string | null; /** For each piece. */ discountEach?: string | null; taxPercent?: string | null }
export interface Sum { gross: string; discount: string; net: string; tax: string; total: string }

const PLACES = 10
const ONE = 10n ** BigInt(PLACES)
const HUNDRED = 100n * ONE
/** Half a coin goes up, away from zero. */
function rounded(value: bigint, by: bigint): bigint {
  const [size, sign] = value < 0n ? [-value, -1n] : [value, 1n]
  return sign * ((size * 2n + by) / (by * 2n))
}
const exact = (value: string | null | undefined): bigint => (value === null || value === undefined || value === '' ? 0n : inCoins(value, PLACES))

export function sumOf({ quantity, price, discountPercent, discountEach, taxPercent }: Line, currency: string): Sum {
  const places = placesOf(currency)
  const [count, each, percent, less, tax] = [exact(quantity), exact(price), exact(discountPercent), exact(discountEach), exact(taxPercent)]
  // in units of 1 / (10^10 × 10^10 × 100 × 10^10), so that nothing is lost before the one time that it is rounded
  const coin = (ONE * ONE * HUNDRED) / 10n ** BigInt(places)
  const gross = rounded(count * each * HUNDRED, coin)
  const net = rounded(count * (percent === 0n ? (each - less) * HUNDRED : each * (HUNDRED - percent)), coin)
  const taxed = rounded(net * tax, HUNDRED)
  const say = (coins: bigint): string => fromCoins(coins, places)!
  return { gross: say(gross), discount: say(gross - net), net: say(net), tax: say(taxed), total: say(net + taxed) }
}
export function sumsOf(all: readonly Sum[], currency: string): Sum {
  const places = placesOf(currency)
  const of = (name: keyof Sum): string => fromCoins(all.reduce((sum, one) => sum + inCoins(one[name], places), 0n), places)!
  return { gross: of('gross'), discount: of('discount'), net: of('net'), tax: of('tax'), total: of('total') }
}

/** A price or a discount of an input: a number that is not below zero, with a point and no currency. */
export function priceOf(value: Json | undefined, what: string): string {
  const price = quantityFrom(value)
  if (price === null || price.startsWith('-')) throw new BadInput(`"${what}" has to be an amount that is not below zero, such as "119.50".`)
  return price
}
export function percentOf(value: Json | undefined, what: string): string {
  const percent = priceOf(value, what)
  if (exact(percent) > HUNDRED) throw new BadInput(`"${what}" is a part of a hundred, such as "10" for ten percent.`)
  return percent
}
