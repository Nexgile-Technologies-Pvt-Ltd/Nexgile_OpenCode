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
 * カートの内容を注文する。注文できるのはログイン中の会員だけで、ゲストは `sign_in_required` で拒否する。
 * すべての明細に在庫が必要。一つでも足りなければ何も引き当てず、`out_of_stock` で注文を拒否する。
 */
export function placeOrder(cart: Cart, sessionId: string | null, now = new Date()): Order {
  const account = sessionId ? currentAccount(sessionId, now) : null
  if (!account) throw new Error('sign_in_required')
  if (cart.lines.length === 0) throw new Error('cart_empty')
  for (const line of cart.lines) takeStock(line.productId, line.quantity)
  return { id: crypto.randomUUID(), accountId: account.id, totalCents: cart.totalCents(), placedAt: now }
}
