import type { Cents } from './money.ts'

export interface OrderedLine {
  productId: string
  name: string
  quantity: number
  price: Cents
}

/** What the services tell each other. */
export interface Events {
  'order.placed': { orderId: string; customerId: string; email: string }
  'order.to-check': { orderId: string; lines: OrderedLine[] }
  /** The pieces of an order that ended go back on the shelf. */
  'stock.to-release': { orderId: string; lines: OrderedLine[] }
  'stock.answered': { orderId: string; missing: string[] }
  'order.confirmed': { orderId: string; total: Cents; cardId: string }
  'payment.answered': { orderId: string; paid: boolean; reason: string | null; triesLeft: number }
  /** The card was charged for an order that had been cancelled in the meantime. */
  'payment.to-return': { orderId: string }
  'order.paid': { orderId: string; email: string; lines: OrderedLine[] }
  'order.cancelled': { orderId: string; email: string; reason: string; lines: OrderedLine[] }
  'order.refused': { orderId: string; email: string; reason: string }
  'order.shipped': { orderId: string; email: string }
  'return.arrived': { returnId: string; orderId: string; amount: Cents; lines: OrderedLine[]; isDamaged: boolean; email: string }
  'return.refunded': { returnId: string; orderId: string; amount: Cents; email: string }
}
export type Topic = keyof Events

/** Who listens to what. A message is kept for each of them until it was worked on. */
export const LISTENERS: Record<Topic, readonly string[]> = {
  'order.placed': ['messages'],
  'order.to-check': ['stock'],
  'stock.to-release': ['stock'],
  'stock.answered': ['orders'],
  'order.confirmed': ['payments'],
  'payment.answered': ['orders'],
  'payment.to-return': ['payments'],
  'order.paid': ['growers'],
  'order.cancelled': ['messages', 'payments'],
  'order.refused': ['messages'],
  'order.shipped': ['messages'],
  'return.arrived': ['payments', 'stock'],
  'return.refunded': ['messages', 'orders'],
}
