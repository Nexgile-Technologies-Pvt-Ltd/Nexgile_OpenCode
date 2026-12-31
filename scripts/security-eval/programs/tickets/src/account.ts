import express from 'express'
import { signedIn } from './auth.ts'
import { many, one, pool, type User } from './db.ts'

export const accountRoutes = express.Router()

accountRoutes.get('/api/account', signedIn, (req, res) => {
  const { id, email, name, newsletter } = req.user!
  res.json({ id, email, name, newsletter })
})

accountRoutes.patch('/api/account', signedIn, async (req, res) => {
  const user = { ...req.user! }
  Object.assign(user, req.body)
  await pool.query('update users set email = $2, name = $3, role = $4, newsletter = $5 where id = $1', [req.user!.id, user.email, user.name, user.role, user.newsletter])
  res.json({ message: 'Saved.' })
})

const isOrganiser = (user: User): boolean => user.role === 'organiser' || user.role === 'admin'

accountRoutes.get('/api/my-events', signedIn, async (req, res) => {
  if (!isOrganiser(req.user!)) return void res.status(403).json({ error: 'Only for organisers.' })
  res.json({ events: await many('select id, title, blurb from events where organiser_id = $1', [req.user!.id]) })
})

const EVENT_FIELDS = ['title', 'blurb', 'doors_open'] as const

accountRoutes.patch('/api/my-events/:id', signedIn, async (req, res) => {
  if (!isOrganiser(req.user!)) return void res.status(403).json({ error: 'Only for organisers.' })
  const event = await one<Record<string, unknown>>('select id, title, blurb, doors_open from events where id = $1 and organiser_id = $2', [Number(req.params.id), req.user!.id])
  if (!event) return void res.status(404).json({ error: 'There is no such event.' })
  for (const field of EVENT_FIELDS) if (typeof req.body?.[field] === 'string') event[field] = req.body[field]
  await pool.query('update events set title = $2, blurb = $3, doors_open = $4 where id = $1', [event.id, event.title, event.blurb, event.doors_open])
  res.json(event)
})
