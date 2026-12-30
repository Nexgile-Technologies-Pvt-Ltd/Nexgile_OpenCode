import type { Table } from '../../../packages/common/src/table.ts'
import type { Order } from './order.ts'

export const ORDERS_ON_A_PAGE = 10

export interface OrderPage {
  orders: Order[]
  page: number
  pages: number
}

/** The orders of one customer, the newest first. */
export async function ordersOf(orders: Table<Order>, having: { customerId: string } | { email: string }, wanted: number): Promise<OrderPage> {
  const all = (await orders.all(having)).toSorted((a, b) => (a.placedAt < b.placedAt ? 1 : -1))
  const pages = Math.max(1, Math.ceil(all.length / ORDERS_ON_A_PAGE))
  const page = Math.min(Math.max(1, Math.trunc(wanted) || 1), pages)
  return { orders: all.slice((page - 1) * ORDERS_ON_A_PAGE, page * ORDERS_ON_A_PAGE), page, pages }
}
