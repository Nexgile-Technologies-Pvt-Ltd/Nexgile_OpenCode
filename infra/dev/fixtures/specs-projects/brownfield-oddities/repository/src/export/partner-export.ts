import type { Order } from '../orders.ts'

// One line for each order, without a line of names. In use since 2014.
export function partnerExport(orders: Order[]): string {
  return orders.map((o) => [o.total, o.placedOn, o.number, o.customerNo, o.name].join(';')).join('\r\n')
}
