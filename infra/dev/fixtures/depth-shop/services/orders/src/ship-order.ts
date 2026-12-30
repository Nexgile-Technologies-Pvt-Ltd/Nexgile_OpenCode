import type { Clock } from '../../../packages/common/src/clock.ts'
import type { Queue } from '../../../packages/common/src/queue.ts'
import { need, Refused } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { isFrostTime } from './frost.ts'
import { moved, type Order } from './order.ts'

/** The parcel was handed to the carrier. */
export async function shipOrder({ orders, queue, clock }: { orders: Table<Order>; queue: Queue; clock: Clock }, orderId: string): Promise<Order> {
  let isNew = false
  const order = need(await orders.change(orderId, o => {
    if (o.status === 'shipped') return o
    if (o.status !== 'paid') throw new Refused('not_paid', 'Only a paid order can be shipped.')
    if (isFrostTime(clock.now()) && o.lines.some(l => l.category === 'plants')) throw new Refused('frost', 'Plants are not shipped before 16 February.')
    isNew = true
    return { ...moved(o, 'shipped', clock.now()), shippedAt: clock.now().toISOString() }
  }), 'order')
  if (isNew) await queue.send('order.shipped', { orderId, email: order.email })
  return order
}
