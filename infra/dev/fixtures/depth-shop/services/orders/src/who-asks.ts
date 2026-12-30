import { need, notFound } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import type { Order } from './order.ts'

/** The web app of the shop names the customer, the desk names the colleague. */
export const customerOf = (request: Request): string | null => request.headers.get('x-customer-id')
export const colleagueOf = (request: Request): string | null => request.headers.get('x-colleague')

/** An order of somebody else is answered as if it did not exist. */
export async function orderFor(orders: Table<Order>, request: Request, orderId: string): Promise<Order> {
  const order = need(await orders.get(orderId), 'order')
  if ((customerOf(request) || !colleagueOf(request)) && order.customerId !== customerOf(request)) throw notFound('order')
  return order
}

/** What only the customer may do. The desk helps them on the phone, but does not do it for them. */
export async function ownOrder(orders: Table<Order>, request: Request, orderId: string): Promise<Order> {
  if (!customerOf(request)) throw notFound('order')
  return orderFor(orders, request, orderId)
}

export function onlyColleagues(request: Request): string {
  const colleague = colleagueOf(request)
  if (!colleague) throw notFound('page')
  return colleague
}
