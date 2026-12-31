import type { Queue } from '../../../../packages/common/src/queue.ts'
import type { Outbox } from './outbox.ts'
import { cancelledMessage, placedMessage, refundedMessage, refusedMessage, shippedMessage } from './texts.ts'

/** What happens to an order is written to its customer. */
export function writeToCustomers(queue: Queue, outbox: Outbox): void {
  queue.listen('order.placed', 'messages', ({ email, orderId }) => outbox.send(email, placedMessage(orderId)))
  queue.listen('order.cancelled', 'messages', ({ email, orderId, reason }) => outbox.send(email, cancelledMessage(orderId, reason)))
  queue.listen('order.refused', 'messages', ({ email, orderId, reason }) => outbox.send(email, refusedMessage(orderId, reason)))
  queue.listen('order.shipped', 'messages', ({ email, orderId }) => outbox.send(email, shippedMessage(orderId)))
  queue.listen('return.refunded', 'messages', ({ email, orderId, amount }) => outbox.send(email, refundedMessage(orderId, amount)))
}
