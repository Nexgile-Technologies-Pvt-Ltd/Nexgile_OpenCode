import { readFileSync } from 'node:fs'
import { Router } from 'express'
import { query } from './db.ts'
import { only } from './session.ts'

export const prices = Router()

/** The prices that the office changes by hand, and the rules for large orders. */
const rulesFile = (): Array<{ from: number; percent: number }> => JSON.parse(readFileSync('/etc/bakery/rules.json', 'utf8'))

/** What a number of pieces costs. */
function priceOf(cents: number, pieces: number): number {
  const rule = rulesFile().filter((r) => pieces >= r.from).sort((a, b) => b.from - a.from)[0]
  return Math.round(cents * pieces * (1 - (rule?.percent ?? 0) / 100))
}

/** The price list for 1, 10, 100 and 1,000 pieces of every product. */
prices.get('/', async (_req, res) => {
  const products = await query<{ id: number; name: string; cents: number }>('select id, name, cents from products where is_sold order by name')
  res.json(products.map((p) => ({ name: p.name, prices: [1, 10, 100, 1_000].map((pieces) => priceOf(p.cents, pieces)) })))
})

/** New prices, at most 200 at once. */
prices.put('/', only('office'), async (req, res) => {
  const wanted = (Array.isArray(req.body) ? req.body.slice(0, 200) : []) as Array<{ id: number; cents: number }>
  await query('update products p set cents = x.cents from jsonb_to_recordset($1::jsonb) as x(id int, cents int) where x.id = p.id', [JSON.stringify(wanted)])
  res.status(204).end()
})
