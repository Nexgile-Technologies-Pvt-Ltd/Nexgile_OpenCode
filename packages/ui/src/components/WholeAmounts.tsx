/**
 * Words with amounts in them. A browser breaks `-€4,000.00` behind the minus: one line ends with a dash, the next one begins with an amount that nobody owes.
 * Behind the digits, as in `-4.000,00 €`, it does not, so only an amount with something between its minus and its digits is held together.
 */
import type { ReactNode } from 'react'

const BREAKS = /((?<![\p{L}\p{N}])[-−‑](?:\p{Sc}|[A-Z]{1,3}\p{Sc}?)[ \u00a0\u202f]?\p{Nd}(?:[.,'’\u00a0\u202f٫٬]?\p{Nd})*)/gu

export function WholeAmounts({ children: words }: { children: string }): ReactNode {
  const parts = words.split(BREAKS)
  if (parts.length === 1) return words
  // what the pattern found stands at every second place
  return parts.map((part, at) => (at % 2 === 0 ? part : <span key={at} className="whitespace-nowrap">{part}</span>))
}
