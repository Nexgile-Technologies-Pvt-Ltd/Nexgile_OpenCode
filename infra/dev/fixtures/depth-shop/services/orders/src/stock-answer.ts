import type { Clock } from '../../../packages/common/src/clock.ts'
import type { Queue } from '../../../packages/common/src/queue.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { moved, type Order } from './order.ts'

/** The hall has looked. */
export function listenToStock({ orders, queue, clock }: { orders: Table<Order>; queue: Queue; clock: Clock }): void {
  queue.listen('stock.answered', 'orders', async ({ orderId, missing }) => {
    let wasCancelled = false
    const order = await orders.change(orderId, o => {
      wasCancelled = o.status === 'cancelled'
      if (o.status !== 'checking') return o
      if (missing.length === 0) return moved(o, 'confirmed', clock.now())
      const names = o.lines.filter(l => missing.includes(l.productId)).map(l => l.name)
      return moved(o, 'cancelled', clock.now(), `Sold out: ${names.join(', ')}`)
    })
    if (!order) return
    if (wasCancelled && missing.length === 0) await queue.send('stock.to-release', { orderId, lines: order.lines })
    else if (order.status === 'confirmed') await queue.send('order.confirmed', { orderId, total: order.total, cardId: order.cardId })
    else if (order.status === 'cancelled' && !wasCancelled) await queue.send('order.cancelled', { orderId, email: order.email, reason: order.history.at(-1)?.why ?? '', lines: order.lines })
  })
}
