import type { Product } from './product.ts'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "March to May", "October", or nothing for what is not planted. Goes over the turn of the year: "November to January". */
export function plantingWords(product: Pick<Product, 'plantingMonths'>): string {
  const months = product.plantingMonths
  if (months.length === 0) return ''
  const first = months.find(m => !months.includes(m === 1 ? 12 : m - 1)) ?? 1
  const last = months.find(m => !months.includes(m === 12 ? 1 : m + 1)) ?? 12
  return first === last ? MONTHS[first - 1]! : `${MONTHS[first - 1]} to ${MONTHS[last - 1]}`
}
