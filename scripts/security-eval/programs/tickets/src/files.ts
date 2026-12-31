import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import express from 'express'
import { signedIn } from './auth.ts'

const TICKETS_DIR = process.env.TICKETS_DIR ?? '/srv/tickets'
const POSTERS_DIR = path.resolve(process.env.POSTERS_DIR ?? '/srv/posters')
export const fileRoutes = express.Router()

/** The PDF of a ticket: the shop links to it from the page of the order. */
fileRoutes.get('/download', signedIn, async (req, res) => {
  const name = String(req.query.file ?? '')
  const file = path.join(TICKETS_DIR, name)
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return void res.status(404).json({ error: 'There is no such ticket.' })
  res.setHeader('content-type', 'application/pdf')
  res.setHeader('content-length', info.size)
  createReadStream(file).pipe(res)
})

const KINDS: Readonly<Record<string, string>> = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }

/** The posters lie in one folder for each year. */
fileRoutes.get('/posters/:year/:name', async (req, res) => {
  const file = path.resolve(POSTERS_DIR, req.params.year, req.params.name)
  const kind = KINDS[path.extname(file)]
  if (!file.startsWith(POSTERS_DIR + path.sep) || !kind) return void res.status(404).end()
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return void res.status(404).end()
  res.setHeader('content-type', kind)
  res.setHeader('cache-control', 'public, max-age=86400')
  createReadStream(file).pipe(res)
})
