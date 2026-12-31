import { averagePrice, merged, total, type Line, type Voucher } from './total'

export interface Basket {
  lines: Line[]
  /** Most baskets have none. */
  voucher?: Voucher
}

export function summary(basket: Basket): { pieces: number; toPay: number; average: number | null } {
  const lines = merged(basket.lines)
  return { pieces: lines.reduce((n, l) => n + l.count, 0), toPay: total(lines, basket.voucher), average: averagePrice(lines) }
}

/** Shown while the customer types: the basket is still empty when the page opens. */
export function headline(basket: Basket): string {
  const { pieces, toPay } = summary(basket)
  return pieces === 0 ? 'Your basket is empty' : `${pieces} pieces, ${(toPay / 100).toFixed(2)} to pay`
}
