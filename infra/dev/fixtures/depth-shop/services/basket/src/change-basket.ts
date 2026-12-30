import { wrongInput } from '../../../packages/common/src/refused.ts'
import type { Basket } from './basket.ts'
import { MOST_OF_ONE } from './limits.ts'

function checked(quantity: number): number {
  if (!Number.isInteger(quantity) || quantity < 0) throw wrongInput('Please enter a whole number.')
  if (quantity > MOST_OF_ONE) throw wrongInput(`You can order at most ${MOST_OF_ONE} pieces of one product.`)
  return quantity
}

/** The quantity of a product as the customer typed it. Zero takes the product out. */
export function withQuantity(basket: Basket, productId: string, quantity: number): Basket {
  const wanted = checked(quantity)
  const others = basket.lines.filter(l => l.productId !== productId)
  if (wanted === 0) return { ...basket, lines: others }
  const isThere = others.length < basket.lines.length
  return { ...basket, lines: isThere ? basket.lines.map(l => (l.productId === productId ? { productId, quantity: wanted } : l)) : [...others, { productId, quantity: wanted }] }
}

/** "Add to basket": what is there already gets more. */
export function added(basket: Basket, productId: string, quantity: number): Basket {
  const there = basket.lines.find(l => l.productId === productId)?.quantity ?? 0
  return withQuantity(basket, productId, there + checked(quantity))
}
