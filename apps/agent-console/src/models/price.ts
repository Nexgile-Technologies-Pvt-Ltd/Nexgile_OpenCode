/** What a model costs for one million tokens, as somebody types it: `3`, `2.50` and `2,50`. */
import { clearOf, isUnclear } from '@nexgile/agent-spec/answers'

export interface Prices {
  input: string
  output: string
}
type Name = keyof Prices
const NAMES = ['input', 'output'] as const satisfies Name[]
const PRICE = /^\d{1,9}(?:\.\d{1,9})?$/

/** As the settings take it. */
const plainOf = (text: string): string => text.trim().replace(',', '.')
/** Those that are saved, as they stand in their fields. */
export const writtenPrices = (saved: Partial<Prices> | null | undefined): Prices => ({ input: clearOf(saved?.input ?? ''), output: clearOf(saved?.output ?? '') })
/** `2.50` is 2.5, and nothing is null. NaN: that is no amount, or one that can be read in two ways. */
export function amountIn(text: string): number | null {
  const plain = plainOf(text)
  return plain === '' ? null : PRICE.test(plain) && !isUnclear(plain) ? Number(plain) : NaN
}

/** `why`: no price, or one that can be read in two ways. `at`: the fields of it. The first page of the models reads this file too, and its words come with the form. */
export interface WrongPrices {
  why: 'wrong' | 'unclear'
  at: readonly Name[]
}
/** Both prices, or null when nobody has written one. `saved`: what nobody has changed stays as it is there, `2.50` and not `2.5`. */
export function pricesIn(written: Prices, saved?: Partial<Prices> | null): { prices: Prices | null } | { wrong: WrongPrices } {
  if (NAMES.every((name) => written[name].trim() === '')) return { prices: null }
  const unclear = NAMES.filter((name) => isUnclear(plainOf(written[name])))
  if (unclear.length > 0) return { wrong: { why: 'unclear', at: unclear } }
  const wrong = NAMES.filter((name) => !PRICE.test(plainOf(written[name])))
  if (wrong.length > 0) return { wrong: { why: 'wrong', at: wrong } }
  const priceOf = (name: Name): string => { const before = saved?.[name]; return before !== undefined && before !== '' && Number(before) === Number(plainOf(written[name])) ? before : plainOf(written[name]) }
  return { prices: { input: priceOf('input'), output: priceOf('output') } }
}
