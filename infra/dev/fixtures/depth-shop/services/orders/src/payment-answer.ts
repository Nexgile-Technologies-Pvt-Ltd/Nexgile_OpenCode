import { after, HOUR, type Clock } from '../../../packages/common/src/clock.ts'
import type { Queue } from '../../../packages/common/src/queue.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { cancelOrder } from './cancel-order.ts'
import { moved, type Order } from './order.ts'

/** So long a refused order waits for another card. */
export const WAIT_FOR_CARD_MS = 24 * HOUR

export function listenToPayments({ orders, queue, clock }: { orders: Table<Order>; queue: Queue; clock: Clock }): void {
  queue.listen('payment.answered', 'orders', async ({ orderId, paid, reason, triesLeft }) => {
    const order = await orders.change(orderId, o => {
      if (o.status !== 'confirmed' && o.status !== 'refused') return o
      return paid
        ? { ...moved(o, 'paid', clock.now()), waitsUntil: null }
        : { ...moved(o, 'refused', clock.now(), reason), waitsUntil: o.waitsUntil ?? after(clock, WAIT_FOR_CARD_MS) }
    })
    if (paid && order?.status === 'cancelled') await queue.send('payment.to-return', { orderId })
    if (order?.status === 'paid') await queue.send('order.paid', { orderId, email: order.email, lines: order.lines })
    if (order?.status === 'refused' && triesLeft === 0) await cancelOrder({ orders, queue, clock }, orderId, 'The card was refused three times')
    else if (order?.status === 'refused') await queue.send('order.refused', { orderId, email: order.email, reason: reason ?? '' })
  })
}
