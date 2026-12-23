import type { Order } from '../orders.ts'

/** The feed the carriers read: one element for each order that changed today. */
export function statusFeed(orders: Order[]): string {
  const status = (o: Order) => (o.packedOn ? 'PACKED' : o.paidOn ? 'PAYED' : 'RECEIVED')
  return `<orders>${orders.map((o) => `<order no="${o.number}" status="${status(o)}"/>`).join('')}</orders>`
}
