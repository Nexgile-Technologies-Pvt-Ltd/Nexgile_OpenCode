import { isFull } from './limits.ts'

export interface Refusal {
  status: number
  code: string
}

/** Adds an item, or says why not. */
export function addItem(basket: string[], item: string, stock: ReadonlyMap<string, number>): Refusal | null {
  if ((stock.get(item) ?? 0) === 0) return { status: 409, code: 'sold_out' }
  if (isFull(basket)) return { status: 422, code: 'basket_full' }
  basket.push(item)
  return null
}
