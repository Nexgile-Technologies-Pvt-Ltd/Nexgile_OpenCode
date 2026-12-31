import { need, Refused } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { checkedAddress, checkWhereTo } from './address.ts'
import type { Address, Order } from './order.ts'

/** The label is printed when the order goes on, so the address can be changed only before. */
export async function changeAddress(orders: Table<Order>, orderId: string, given: Partial<Address>): Promise<Order> {
  const address = checkedAddress(given)
  return need(await orders.change(orderId, order => {
    if (order.status !== 'submitted') throw new Refused('label_printed', 'The label is printed already. The address can no longer be changed.')
    checkWhereTo(address, order.lines)
    return { ...order, address }
  }), 'order')
}
