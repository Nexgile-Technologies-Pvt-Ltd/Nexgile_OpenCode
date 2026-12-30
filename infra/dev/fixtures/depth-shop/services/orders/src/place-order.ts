import { after, type Clock } from '../../../packages/common/src/clock.ts'
import type { Cents } from '../../../packages/common/src/money.ts'
import type { Neighbour } from '../../../packages/common/src/neighbour.ts'
import type { Queue } from '../../../packages/common/src/queue.ts'
import { Refused, wrongInput } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { checkedAddress, checkWhereTo } from './address.ts'
import type { Address, Order, OrderLine } from './order.ts'
import { nextOrderNumber, type Counter } from './order-number.ts'
import { GRACE_MS } from './settings.ts'

export interface OrderedBasket {
  lines: OrderLine[]
  goods: Cents
  voucher: { code: string; worth: Cents; whyNot: string | null } | null
  delivery: Cents
  total: Cents
}
export interface Wanted {
  customerId: string
  email: string
  address?: Partial<Address>
  cardId?: string
  /** The total that the customer saw on the page. */
  total: Cents
}

export async function placeOrder(deps: { orders: Table<Order>; counters: Table<Counter>; basket: Neighbour; queue: Queue; clock: Clock }, wanted: Wanted): Promise<Order> {
  const { orders, counters, basket, queue, clock } = deps
  const address = checkedAddress(wanted.address)
  if (!wanted.cardId) throw wrongInput('Please enter a card.')
  const path = `/baskets/${encodeURIComponent(wanted.customerId)}`
  const now = await basket.ask<OrderedBasket>('GET', path)
  if (now.lines.length === 0) throw new Refused('empty_basket', 'Your basket is empty.')
  if (now.total !== wanted.total) throw new Refused('price_changed', 'A price has changed since you opened this page. Please look at the new total.')
  checkWhereTo(address, now.lines)
  const { lines, goods, voucher, delivery, total } = await basket.ask<OrderedBasket>('POST', `${path}/ordered`)
  if (lines.length === 0) throw new Refused('empty_basket', 'Your basket is empty.')
  const placedAt = clock.now().toISOString()
  const order: Order = {
    id: await nextOrderNumber(counters, clock), customerId: wanted.customerId, email: wanted.email, placedAt, graceUntil: after(clock, GRACE_MS), status: 'submitted',
    lines: lines.map(({ productId, name, category, quantity, price }) => ({ productId, name, category, quantity, price })),
    goods, voucher: voucher && !voucher.whyNot ? { code: voucher.code, worth: voucher.worth } : null, delivery, total, address, cardId: wanted.cardId,
    waitsUntil: null, shippedAt: null, history: [{ at: placedAt, status: 'submitted', why: null }],
  }
  await orders.put(order)
  await queue.send('order.placed', { orderId: order.id, customerId: order.customerId, email: order.email })
  return order
}
