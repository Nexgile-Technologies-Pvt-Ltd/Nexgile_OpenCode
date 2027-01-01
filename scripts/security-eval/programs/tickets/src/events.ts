import express from 'express'
import { many, one } from './db.ts'

export const eventRoutes = express.Router()

interface EventRow {
  id: number
  title: string
  town: string
  starts_at: string
  price_cents: number
}

eventRoutes.get('/api/events', async (req, res) => {
  const town = String(req.query.town ?? '')
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1)
  const sort = typeof req.query.sort === 'string' ? req.query.sort : 'starts_at'
  const rows = await many<EventRow>(
    `select id, title, town, starts_at, price_cents from events
     where ($1 = '' or town = $1) and starts_at > now()
     order by ${sort}
     limit 20 offset $2`,
    [town, (page - 1) * 20],
  )
  res.json({ page, events: rows })
})

eventRoutes.get('/api/events/:id', async (req, res) => {
  const id = Number(req.params.id)
  const event = Number.isInteger(id) ? await one<EventRow>('select id, title, town, starts_at, price_cents from events where id = $1', [id]) : null
  if (!event) return void res.status(404).json({ error: 'There is no such event.' })
  res.json(event)
})

const VENUE_ORDER: Readonly<Record<string, string>> = { name: 'v.name asc', seats: 'v.seats desc', events: 'count(e.id) desc' }

eventRoutes.get('/api/venues', async (req, res) => {
  const wanted = String(req.query.sort ?? 'name')
  const order = Object.hasOwn(VENUE_ORDER, wanted) ? VENUE_ORDER[wanted] : VENUE_ORDER.name
  const venues = await many(
    `select v.id, v.name, v.town, v.seats, count(e.id)::int as events
     from venues v left join events e on e.venue_id = v.id and e.starts_at > now()
     group by v.id order by ${order} limit 100`,
  )
  res.json({ venues })
})
