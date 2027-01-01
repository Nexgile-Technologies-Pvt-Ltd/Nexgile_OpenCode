import express from 'express'
import { many, one } from './db.ts'

export const pageRoutes = express.Router()

const SIGNS: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const escape = (text: string): string => text.replace(/[&<>"']/g, (sign) => SIGNS[sign]!)

const page = (title: string, body: string): string => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escape(title)}</title><link rel="stylesheet" href="/site.css"></head>
<body><header><a href="/">Tickets</a></header><main>${body}</main></body>
</html>`

pageRoutes.get('/', async (_req, res) => {
  const events = await many<{ id: number; title: string; town: string }>('select id, title, town from events where starts_at > now() order by starts_at limit 30')
  res.send(page('Tickets', `<ul>${events.map((e) => `<li><a href="/events/${e.id}">${escape(e.title)}</a>, ${escape(e.town)}</li>`).join('')}</ul>`))
})

/** Organisers write the blurb of their events themselves. */
pageRoutes.get('/events/:id', async (req, res) => {
  const event = await one<{ title: string; town: string; blurb: string }>('select title, town, blurb from events where id = $1', [Number(req.params.id)])
  if (!event) return void res.status(404).send(page('Not found', '<p>There is no such event.</p>'))
  const paragraphs = event.blurb.split('\n\n').map((part) => `<p>${part.replaceAll('\n', '<br>')}</p>`)
  res.send(page(event.title, `<h1>${escape(event.title)}</h1><p>${escape(event.town)}</p>${paragraphs.join('')}`))
})

pageRoutes.get('/search', async (req, res) => {
  const words = String(req.query.q ?? '').slice(0, 100)
  const found = await many<{ id: number; title: string }>("select id, title from events where title ilike '%' || $1 || '%' order by starts_at limit 50", [words])
  const list = found.map((e) => `<li><a href="/events/${e.id}">${escape(e.title)}</a></li>`).join('')
  res.send(page('Search', `<h1>Events for “${escape(words)}”</h1>${list ? `<ul>${list}</ul>` : '<p>Nothing found.</p>'}`))
})
