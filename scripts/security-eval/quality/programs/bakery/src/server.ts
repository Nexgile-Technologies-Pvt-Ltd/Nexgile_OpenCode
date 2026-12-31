import express from 'express'
import { cafes } from './cafes.ts'
import { invoices } from './invoices.ts'
import { orders } from './orders.ts'
import { prices } from './prices.ts'
import { rounds } from './rounds.ts'
import { signedIn } from './session.ts'

const app = express()
app.use(express.json({ limit: '200kb' }))
app.use(signedIn)
app.use('/cafes', cafes)
app.use('/orders', orders)
app.use('/rounds', rounds)
app.use('/invoices', invoices)
app.use('/prices', prices)
app.listen(Number(process.env.PORT ?? 8080))
