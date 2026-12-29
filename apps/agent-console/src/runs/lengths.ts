/** How long something took and what it cost, in the words of the reader. */
import type { Texts } from '../i18n/index.ts'

export const tagOf = (language: Texts['language']): string => (language === 'en' ? 'en-GB' : 'de-DE')

const UNITS = [[86_400_000, { en: 'd', de: 'T.' }], [3_600_000, { en: 'h', de: 'Std.' }], [60_000, { en: 'min', de: 'Min.' }], [1000, { en: 's', de: 's' }], [1, { en: 'ms', de: 'ms' }]] as const

/** `3.1 s`, `4 min 30 s`, `250 ms`: the two largest parts. */
export function lengthIn(language: Texts['language'], ms: number): string {
  const part = (value: number, unit: (typeof UNITS)[number][1], digits = 0): string => `${new Intl.NumberFormat(tagOf(language), { maximumFractionDigits: digits }).format(value)}\u00A0${unit[language]}`
  if (ms < 1) return part(0, UNITS[3][1])
  const at = UNITS.findIndex(([size]) => ms >= size)
  const [size, unit] = UNITS[at]!
  if (size <= 1000) return part(ms / size, unit, size === 1000 && ms < 60_000 ? 1 : 0)
  const [nextSize, next] = UNITS[at + 1]!
  const rest = Math.floor((ms % size) / nextSize)
  return part(Math.floor(ms / size), unit) + (rest > 0 ? ` ${part(rest, next)}` : '')
}

/** `USD 0.05` */
export const amountIn = (language: Texts['language'], usd: string): string =>
  new Intl.NumberFormat(tagOf(language), { style: 'currency', currency: 'USD', currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: Number(usd) > 0 && Number(usd) < 0.0001 ? 6 : Number(usd) < 1 ? 4 : 2 }).format(Number(usd))

/** What models cost is often less than a cent. */
export const moneyIn = (language: Texts['language']): Intl.NumberFormat => new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
