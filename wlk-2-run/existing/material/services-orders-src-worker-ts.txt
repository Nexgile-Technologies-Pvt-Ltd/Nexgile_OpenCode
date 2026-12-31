import { isPast, type Clock } from '../../../packages/common/src/clock.ts'
import type { Queue } from '../../../packages/common/src/queue.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { cancelOrder } from './cancel-order.ts'
import { moved, type Order } from './order.ts'

export const NOT_PAID = 'It was not paid within 24 hours'

/** One round: orders whose time to change one's mind is over go on, and orders that nobody paid end. */
export async function oneRound(deps: { orders: Table<Order>; queue: Queue; clock: Clock }): Promise<void> {
  const { orders, queue, clock } = deps
  for (const { id } of (await orders.all({ status: 'submitted' })).filter(o => isPast(o.graceUntil, clock))) {
    let goesOn = false
    const order = await orders.change(id, o => {
      goesOn = o.status === 'submitted'
      return goesOn ? moved(o, 'checking', clock.now()) : o
    })
    if (order && goesOn) await queue.send('order.to-check', { orderId: id, lines: order.lines })
  }
  for (const { id } of (await orders.all({ status: 'refused' })).filter(o => o.waitsUntil !== null && isPast(o.waitsUntil, clock))) await cancelOrder(deps, id, NOT_PAID)
}
