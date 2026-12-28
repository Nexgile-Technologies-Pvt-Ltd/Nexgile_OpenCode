/** In cents. */
const FREE_FROM = 50_00
const SHIPPING = 4_90

export function shippingOf(total: number): number {
  return total >= FREE_FROM ? 0 : SHIPPING
}
