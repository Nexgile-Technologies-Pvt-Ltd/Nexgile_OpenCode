import type { Product } from './product.ts'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const before = (month: number): number => (month === 1 ? 12 : month - 1)
const after = (month: number): number => (month === 12 ? 1 : month + 1)

/** "March to May, October", or nothing for what is not planted. Goes over the turn of the year: "November to January". */
export function plantingWords(product: Pick<Product, 'plantingMonths'>): string {
  const months = product.plantingMonths
  if (months.length === 12) return 'All year'
  return months.filter(m => !months.includes(before(m))).map(first => {
    let last = first
    while (months.includes(after(last))) last = after(last)
    return first === last ? MONTHS[first - 1]! : `${MONTHS[first - 1]} to ${MONTHS[last - 1]}`
  }).join(', ')
}
