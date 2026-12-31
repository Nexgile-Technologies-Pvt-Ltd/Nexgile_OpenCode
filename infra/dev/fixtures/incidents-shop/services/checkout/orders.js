/** Orders as the checkout reads and writes them. */
export const makeOrders = (pool) => ({
  async load(id) {
    const [order] = await pool.query('select id, customer_id, state from orders where id = $1', [id])
    if (!order) return null
    order.lines = await pool.query('select part, pieces, price from order_lines where order_id = $1', [id])
    return order
  },
  async take(order) {
    await pool.query('insert into orders (id, customer_id, state) values ($1, $2, $3)', [order.id, order.customerId, 'taken'])
    for (const line of order.lines) await pool.query('insert into order_lines (order_id, part, pieces, price) values ($1, $2, $3, $4)', [order.id, line.part, line.pieces, line.price])
  },
})
