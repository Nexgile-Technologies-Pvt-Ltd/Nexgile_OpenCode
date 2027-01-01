import express from 'express'
import { signedIn } from './auth.ts'
import { one, pool } from './db.ts'

const PAYMENTS = 'https://api.payments.example/v2'
export const partnerRoutes = express.Router()

/** Organisers are told of each sale at an address of theirs. The page shows them what it answers. */
partnerRoutes.post('/api/hooks/try', signedIn, async (req, res) => {
  if (req.user!.role === 'buyer') return void res.status(403).json({ error: 'Only for organisers.' })
  const address = String(req.body?.url ?? '')
  if (!address.startsWith('http')) return void res.status(400).json({ error: 'Write a whole address.' })
  const answer = await fetch(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'try' }), signal: AbortSignal.timeout(5_000) })
  res.json({ status: answer.status, body: (await answer.text()).slice(0, 2_000) })
})

partnerRoutes.put('/api/hooks', signedIn, async (req, res) => {
  if (req.user!.role === 'buyer') return void res.status(403).json({ error: 'Only for organisers.' })
  await pool.query('insert into hooks (organiser_id, url) values ($1, $2) on conflict (organiser_id) do update set url = excluded.url', [req.user!.id, String(req.body?.url ?? '')])
  res.json({ message: 'Saved.' })
})

/** Asks the payment service whether the money of an order came in. */
partnerRoutes.get('/api/orders/:id/payment', signedIn, async (req, res) => {
  const order = await one<{ payment_ref: string }>('select payment_ref from orders where id = $1 and buyer_id = $2', [Number(req.params.id), req.user!.id])
  if (!order) return void res.status(404).json({ error: 'There is no such order.' })
  const answer = await fetch(`${PAYMENTS}/payments/${encodeURIComponent(order.payment_ref)}`, { headers: { authorization: `Bearer ${process.env.PAYMENTS_KEY}` }, signal: AbortSignal.timeout(5_000) })
  if (!answer.ok) return void res.status(502).json({ error: 'The payment service does not answer.' })
  const { state } = (await answer.json()) as { state: string }
  res.json({ state })
})
