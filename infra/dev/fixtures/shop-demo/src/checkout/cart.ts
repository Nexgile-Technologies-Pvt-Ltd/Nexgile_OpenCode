import { findProduct } from '../catalog/products.ts'

export interface CartLine {
  productId: string
  quantity: number
}

/** A cart holds at most 10 of one product. */
export const MAX_PER_LINE = 10

export class Cart {
  readonly lines: CartLine[] = []

  add(productId: string, quantity = 1): void {
    if (!findProduct(productId)) throw new Error('unknown_product')
    const line = this.lines.find((l) => l.productId === productId)
    const next = (line?.quantity ?? 0) + quantity
    if (next > MAX_PER_LINE) throw new Error('too_many')
    if (line) line.quantity = next
    else this.lines.push({ productId, quantity })
  }

  remove(productId: string): void {
    const at = this.lines.findIndex((l) => l.productId === productId)
    if (at >= 0) this.lines.splice(at, 1)
  }

  /** The total in cents, at today's prices. */
  totalCents(): number {
    return this.lines.reduce((sum, l) => sum + (findProduct(l.productId)?.priceCents ?? 0) * l.quantity, 0)
  }
}
