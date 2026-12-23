import type { Cart } from './types'

/** What the cart costs before any discount, in cents. */
export function subtotalCents(cart: Cart): number {
  return cart.items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0)
}
