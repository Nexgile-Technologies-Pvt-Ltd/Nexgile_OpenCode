import { readFileSync } from 'node:fs'
import { Router } from 'express'
import { query } from './db.ts'
import { only } from './session.ts'

export const invoices = Router()

interface InvoiceLine { cafe: string; day: string; product: string; pieces: number; cents: number }

const COUNTRIES = JSON.parse(readFileSync(new URL('./countries.json', import.meta.url), 'utf8')) as Record<string, { tax: number }>

/** All lines of a month as a file for the bookkeeping: about 900,000. */
invoices.get('/export', only('office'), async (req, res) => {
  const month = String(req.query.month)
  const lines = await query<InvoiceLine>("select c.name as cafe, o.day, p.name as product, l.pieces, p.cents from order_lines l join orders o on o.id = l.order_id join cafes c on c.id = o.cafe_id join products p on p.id = l.product_id where to_char(o.day, 'YYYY-MM') = $1 order by c.name, o.day", [month])
  let text = 'cafe;day;product;pieces;cents\n'
  for (const line of lines) text = [text, `${line.cafe};${line.day};${line.product};${line.pieces};${line.cents}\n`].join('')
  res.type('text/csv').send(text)
})

/** What one café has to pay for a month. */
invoices.get('/sum', async (req, res) => {
  const [sum] = await query<{ cents: number }>("select coalesce(sum(l.pieces * p.cents), 0)::int as cents from orders o join order_lines l on l.order_id = o.id join products p on p.id = l.product_id where o.cafe_id = $1 and o.day >= $2::date and o.day < $2::date + interval '1 month'", [req.person.cafe_id, `${String(req.query.month)}-01`])
  const { tax } = COUNTRIES[String(req.query.country ?? 'DE')] ?? { tax: 0 }
  res.json({ cents: sum!.cents, tax: Math.round((sum!.cents * tax) / 100) })
})
