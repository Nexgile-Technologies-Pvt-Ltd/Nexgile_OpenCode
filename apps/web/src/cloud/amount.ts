/** Amounts of US dollars on the pages of Cowork: what a wiki, a search or a repair costs, and how much it may. */
import { activeLanguage, numberFormat } from '../format'

/** "4.10", and "20" for a whole amount that somebody set. */
export const amount = (usd: number, isWhole = false): string => {
  const digits = isWhole && Number.isInteger(usd) ? 0 : 2
  // what cost something never reads as nothing
  const shown = usd > 0 && usd < 0.01 ? 0.01 : usd
  return numberFormat(activeLanguage(), { minimumFractionDigits: digits, maximumFractionDigits: 2 }).format(shown)
}

/** What somebody typed as an amount of dollars: "20", "4.50", "4,50"; null when it is none, or none between the two. */
export function dollarsIn(typed: string, { min, max }: { min: number; max: number }): number | null {
  const plain = typed.trim().replace(/^\$\s*/, '')
  if (!/^\d{1,5}(?:[.,]\d{1,2})?$/.test(plain)) return null
  const usd = Number(plain.replace(',', '.'))
  return usd >= min && usd <= max ? usd : null
}
