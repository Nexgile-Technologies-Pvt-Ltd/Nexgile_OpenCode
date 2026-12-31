import type { Clock } from '../../../packages/common/src/clock.ts'
import type { Queue } from '../../../packages/common/src/queue.ts'
import { need, Refused } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { moved, type Order } from './order.ts'

const CHARGED = ['confirmed', 'paid', 'shipped']

/** A customer changed their mind. Cancelling twice is the same as cancelling once. */
export async function cancelOrder(deps: { orders: Table<Order>; queue: Queue; clock: Clock }, orderId: string, why: string): Promise<Order> {
  let before: Order['status'] = 'cancelled'
  const order = need(await deps.orders.change(orderId, o => {
    before = o.status
    if (CHARGED.includes(o.status)) throw new Refused('already_paid', 'This order is paid and can no longer be cancelled. When it has arrived, you can send back everything but live plants.')
    return o.status === 'cancelled' ? o : { ...moved(o, 'cancelled', deps.clock.now(), why), waitsUntil: null }
  }), 'order')
  if (before === 'cancelled') return order
  // While the hall still counts, the pieces come back with its answer (stock-answer.ts)
  if (before === 'refused') await deps.queue.send('stock.to-release', { orderId, lines: order.lines })
  await deps.queue.send('order.cancelled', { orderId, email: order.email, reason: why, lines: order.lines })
  return order
}
