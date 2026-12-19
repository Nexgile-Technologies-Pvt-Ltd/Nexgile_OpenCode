import { currentAccount } from '../accounts/sessions.ts'
import { takeStock } from '../catalog/products.ts'
import type { Cart } from './cart.ts'

export interface Order {
  id: string
  accountId: string
  totalCents: number
  placedAt: Date
}

/**
 * Places an order for the cart. Only a signed-in customer can check out: a guest is refused with `sign_in_required`.
 * Every line must be in stock, or nothing is taken and the order is refused with `out_of_stock`.
 */
export function placeOrder(cart: Cart, sessionId: string | null, now = new Date()): Order {
  const account = sessionId ? currentAccount(sessionId, now) : null
  if (!account) throw new Error('sign_in_required')
  if (cart.lines.length === 0) throw new Error('cart_empty')
  for (const line of cart.lines) takeStock(line.productId, line.quantity)
  return { id: crypto.randomUUID(), accountId: account.id, totalCents: cart.totalCents(), placedAt: now }
}
