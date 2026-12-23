import type { Order } from '../orders.ts'

/** The table on the orders page. Staff sort it by a click on a column's name. */
export const COLUMNS: Array<{ name: string; value: (o: Order) => string }> = [
  { name: 'Total', value: (o) => (o.total / 100).toFixed(2) },
  { name: 'Number', value: (o) => o.number },
  { name: 'Customer', value: (o) => o.name },
  { name: 'Placed on', value: (o) => o.placedOn },
]
