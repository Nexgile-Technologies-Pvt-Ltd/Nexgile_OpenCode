import cookieParser from 'cookie-parser'
import express from 'express'
import { accountRoutes } from './account.ts'
import { authRoutes, readSession } from './auth.ts'
import { eventRoutes } from './events.ts'
import { fileRoutes } from './files.ts'
import { orderRoutes } from './orders.ts'
import { pageRoutes } from './pages.ts'
import { partnerRoutes } from './partners.ts'

const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '100kb' }))
app.use(cookieParser())
app.use(readSession)

app.use(authRoutes)
app.use(eventRoutes)
app.use(orderRoutes)
app.use(accountRoutes)
app.use(fileRoutes)
app.use(partnerRoutes)
app.use(pageRoutes)

app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(error)
  res.status(500).json({ error: 'Something went wrong.' })
})

app.listen(Number(process.env.PORT ?? 8080))
