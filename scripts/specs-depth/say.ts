/** The numbers in the words of a page or a terminal. The page of numbers reads this in the browser. */
import type { DepthNumber } from './count.ts'

/** A value as a person reads it: `9.4`, `96 %`, `$7.80`, `52 min`. */
export function sayValue({ unit, value }: Pick<DepthNumber, 'unit' | 'value'>): string {
  if (value === null) return '-'
  if (unit === 'share') return `${(value * 100).toFixed(1).replace(/\.0$/, '')} %`
  if (unit === 'usd') return `$${value.toFixed(2)}`
  if (unit === 'minutes') return `${value.toFixed(0)} min`
  return unit === 'average' ? value.toFixed(1) : String(value)
}
