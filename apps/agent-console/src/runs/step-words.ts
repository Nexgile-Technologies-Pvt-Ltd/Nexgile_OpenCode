/** How the views of a run write the money, the time and the place of a step. */
import type { Language } from '../i18n/index.ts'

/** Tailwind sees whole names only. Deeper ones stand below each other. */
const DEPTHS = ['', 'pl-4', 'pl-8', 'pl-12', 'pl-16', 'pl-20'] as const
export const indentOf = (depth: number): string => DEPTHS[Math.min(depth, DEPTHS.length - 1)]!

/** What models cost is often less than a cent. */
export const moneyIn = (language: Language): Intl.NumberFormat => new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 6 })

/** `0.3 s`, `4 min 12 s`, `2 d 3 h`: the two largest parts. */
export function lasted(language: string, ms: number): string {
  const seconds = Math.max(ms, 0) / 1000
  const part = (value: number, unit: string, digits = 0): string => new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: digits }).format(value)
  if (seconds < 10) return part(seconds, 'second', 1)
  const units = [[86_400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']] as const
  const first = units.findIndex(([size]) => seconds >= size)
  const [size, unit] = units[first]!
  const next = units[first + 1]
  const rest = next ? Math.floor((seconds % size) / next[0]) : 0
  return `${part(Math.floor(seconds / size), unit)}${next && rest > 0 ? ` ${part(rest, next[1])}` : ''}`
}
