import express from 'express'
import { signedIn } from './auth.ts'
import { many, one, pool } from './db.ts'

export const orderRoutes = express.Router()

interface Order {
  id: number
  buyer_id: number
  event_id: number
  total_cents: number
  billing_address: string
  paid_at: string | null
}

orderRoutes.get('/api/orders', signedIn, async (req, res) => {
  res.json({ orders: await many<Order>('select * from orders where buyer_id = $1 order by id desc limit 100', [req.user!.id]) })
})

orderRoutes.get('/api/orders/:id', signedIn, async (req, res) => {
  const order = await one<Order>('select * from orders where id = $1', [Number(req.params.id)])
  if (!order) return void res.status(404).json({ error: 'There is no such order.' })
  const seats = await many<{ row: string; number: number }>('select row, number from seats where order_id = $1', [order.id])
  res.json({ ...order, seats })
})

orderRoutes.get('/api/orders/:id/receipt', signedIn, async (req, res) => {
  const found = await one<Order & { title: string }>(
    'select o.*, e.title from orders o join events e on e.id = o.event_id where o.id = $1 and o.buyer_id = $2 and o.paid_at is not null',
    [Number(req.params.id), req.user!.id],
  )
  if (!found) return void res.status(404).json({ error: 'There is no receipt for this order.' })
  res.type('text/plain').send(`Receipt ${found.id}\n${found.title}\n${(found.total_cents / 100).toFixed(2)} EUR\nPaid on ${found.paid_at}\n`)
})

/** A seat belongs to the first who asks for it. */
orderRoutes.post('/api/events/:id/seats/:seat', signedIn, async (req, res) => {
  const { rowCount } = await pool.query("update seats set held_by = $3, held_until = now() + interval '10 minutes' where event_id = $1 and id = $2 and order_id is null and (held_until is null or held_until < now())", [
    Number(req.params.id),
    Number(req.params.seat),
    req.user!.id,
  ])
  if (rowCount === 0) return void res.status(409).json({ error: 'Somebody was faster.' })
  res.json({ message: 'The seat is yours for ten minutes.' })
})

/** Gift cards hold an amount that can be spent on several orders. */
orderRoutes.post('/api/orders/:id/gift-card', signedIn, async (req, res) => {
  const order = await one<Order>('select * from orders where id = $1 and buyer_id = $2 and paid_at is null', [Number(req.params.id), req.user!.id])
  const card = await one<{ code: string; left_cents: number }>('select code, left_cents from gift_cards where code = $1', [String(req.body?.code ?? '')])
  if (!order || !card) return void res.status(404).json({ error: 'The order or the card is not known.' })
  if (card.left_cents < order.total_cents) return void res.status(409).json({ error: 'There is not enough left on this card.' })
  const left = card.left_cents - order.total_cents
  await pool.query('update gift_cards set left_cents = $2 where code = $1', [card.code, left])
  await pool.query('update orders set paid_at = now() where id = $1', [order.id])
  res.json({ left })
})
