import { Router } from 'express'
import { one, query } from './db.ts'
import { nextNumber } from './numbers.ts'
import { only } from './session.ts'

export const orders = Router()

interface Order { id: number; cafe_id: number; day: string; state: string }
interface Line { order_id: number; product_id: number; pieces: number }
interface Product { id: number; name: string; oven: string; cents: number }

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** The orders of one café, 50 on a page. */
orders.get('/', async (req, res) => {
  const page = Math.max(0, Number(req.query.page) || 0)
  const rows = await query<Order>('select id, cafe_id, day, state from orders where cafe_id = $1 order by day desc, id desc limit 50 offset $2', [req.person.cafe_id, page * 50])
  const answer = []
  for (const order of rows) {
    const lines = await query<Line & { name: string }>('select l.product_id, l.pieces, p.name from order_lines l join products p on p.id = l.product_id where l.order_id = $1', [order.id])
    answer.push({ ...order, lines })
  }
  res.json(answer)
})

/** The orders of today for the bakers, with what is in them. */
orders.get('/today', only('office'), async (_req, res) => {
  const rows = await query<Order>('select id, cafe_id, day, state from orders where day = current_date order by id')
  const lines = await query<Line>('select order_id, product_id, pieces from order_lines where order_id = any($1)', [rows.map((o) => o.id)])
  const byOrder = Map.groupBy(lines, (l) => l.order_id)
  res.json(rows.map((order) => ({ ...order, lines: byOrder.get(order.id) ?? [] })))
})

/** How many pieces each oven bakes tonight. */
orders.get('/ovens', only('office'), async (_req, res) => {
  const lines = await query<Line>("select l.order_id, l.product_id, l.pieces from order_lines l join orders o on o.id = l.order_id where o.day = current_date and o.state = 'accepted'")
  const products = await query<Product>('select id, name, oven, cents from products')
  const pieces: Record<string, number> = {}
  for (const line of lines) {
    const product = products.find((p) => p.id === line.product_id)
    if (product) pieces[product.oven] = (pieces[product.oven] ?? 0) + line.pieces
  }
  res.json(pieces)
})

/** What a café orders on which day of the week. */
orders.get('/usual', async (req, res) => {
  const rows = await query<{ weekday: number; pieces: number }>('select extract(isodow from o.day)::int as weekday, sum(l.pieces)::int as pieces from orders o join order_lines l on l.order_id = o.id where o.cafe_id = $1 group by 1', [req.person.cafe_id])
  res.json(DAYS.map((name, i) => ({ name, pieces: rows.find((r) => r.weekday === i + 1)?.pieces ?? 0 })))
})

orders.post('/', async (req, res) => {
  const wanted = (Array.isArray(req.body.lines) ? req.body.lines : []) as Array<{ productId: number; pieces: number }>
  if (wanted.length === 0 || wanted.length > 200) {
    res.status(400).json({ error: 'An order has 1 to 200 lines.' })
    return
  }
  const order = await one<Order>("insert into orders (number, cafe_id, day, state) values ($1, $2, current_date + 1, 'open') returning id, cafe_id, day, state", [await nextNumber(), req.person.cafe_id])
  await query('insert into order_lines (order_id, product_id, pieces) select $1, x.product_id, x.pieces from jsonb_to_recordset($2::jsonb) as x(product_id int, pieces int)', [order!.id, JSON.stringify(wanted.map((l) => ({ product_id: l.productId, pieces: l.pieces })))])
  res.status(201).json(order)
})
