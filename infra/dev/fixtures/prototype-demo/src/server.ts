import { Hono } from 'hono'
import { customers } from './data/customers.ts'
import { moveRepair } from './repairs/move.ts'
import { STATUSES } from './repairs/statuses.ts'
import { addRepair, allRepairs, repairByCode } from './repairs/store.ts'

const app = new Hono()

// every route's error ends here: the page shows the sentence
app.onError((error, c) => c.json({ error: error.message }, 400))

app.get('/api/customers', (c) => c.json(customers))
app.get('/api/repairs', (c) => c.json({ columns: STATUSES, repairs: allRepairs() }))

app.post('/api/repairs', async (c) => {
  const { customerId, bike, what } = await c.req.json()
  if (!customers.some((x) => x.id === customerId)) throw new Error('Choose a customer.')
  if (!bike?.trim() || !what?.trim()) throw new Error('Say which bike it is and what is to be done.')
  return c.json(addRepair(customerId, bike, what))
})

app.post('/api/repairs/:id/move', async (c) => {
  const { to } = await c.req.json()
  return c.json(await moveRepair(Number(c.req.param('id')), to))
})

app.delete('/api/customers/:id', (c) => {
  const at = customers.findIndex((x) => x.id === Number(c.req.param('id')))
  if (at < 0) throw new Error('There is no such customer.')
  customers.splice(at, 1)
  return c.json({ deleted: true })
})

// for everybody who has the link: the code cannot be guessed, and the page names no person
app.get('/api/status/:code', (c) => {
  const repair = repairByCode(c.req.param('code'))
  return repair ? c.json({ bike: repair.bike, status: repair.status, steps: STATUSES }) : c.json({ error: 'We know no repair with this link.' }, 404)
})

export default { port: Number(process.env.PORT ?? 3000), fetch: app.fetch }
