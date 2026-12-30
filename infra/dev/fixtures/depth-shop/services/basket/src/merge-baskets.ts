import type { Basket } from './basket.ts'

/** A visitor signs in: both baskets become one. Where a product is in both, the larger quantity stays. */
export function mergedBaskets(mine: Basket, ofVisitor: Basket): Basket {
  const lines = mine.lines.map(line => {
    const other = ofVisitor.lines.find(l => l.productId === line.productId)
    return other ? { ...line, quantity: Math.max(line.quantity, other.quantity) } : line
  })
  const more = ofVisitor.lines.filter(l => !mine.lines.some(m => m.productId === l.productId))
  return { ...mine, lines: [...lines, ...more], voucher: mine.voucher ?? ofVisitor.voucher }
}
