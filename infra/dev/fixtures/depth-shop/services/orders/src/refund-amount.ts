import { sum, type Cents } from '../../../packages/common/src/money.ts'
import type { Order, OrderLine } from './order.ts'

/** What the goods cost, less their share of the voucher, rounded down. The delivery is not paid back. */
export function refundFor(order: Pick<Order, 'goods' | 'voucher'>, lines: readonly Pick<OrderLine, 'price' | 'quantity'>[]): Cents {
  const goods = sum(lines.map(l => l.price * l.quantity))
  if (!order.voucher || order.goods === 0) return goods
  return Math.floor((goods * (order.goods - order.voucher.worth)) / order.goods)
}
