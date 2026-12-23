import { subtotalCents } from './cart'
import type { Cart, Quote } from './types'

export type { Cart, CartItem, DiscountCode, Quote, Refusal } from './types'

/** What the storefront shows at checkout. Codes are not supported yet: every price is the full one. */
export function quote(cart: Cart, _code: string | null, _now: Date): Quote {
  const subtotal = subtotalCents(cart)
  return { subtotalCents: subtotal, discountCents: 0, totalCents: subtotal, code: null, refused: null }
}
