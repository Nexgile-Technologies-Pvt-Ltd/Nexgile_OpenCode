/** Agreed with the storefront team: change nothing here without them. */

export interface CartItem {
  sku: string
  priceCents: number
  quantity: number
}

export interface Cart {
  items: CartItem[]
}

/** A row of data/codes.json. */
export interface DiscountCode {
  code: string
  kind: 'percent' | 'amount'
  /** Percent: 1 to 100. Amount: cents. */
  value: number
  /** ISO 8601. */
  endsAt?: string
  minSubtotalCents?: number
}

export type Refusal = 'unknown_code' | 'expired' | 'below_minimum'

export interface Quote {
  subtotalCents: number
  discountCents: number
  totalCents: number
  /** The code that was applied, as data/codes.json spells it; null when none was. */
  code: string | null
  /** Why the typed code was not applied; null when it was, or when none was typed. */
  refused: Refusal | null
}
