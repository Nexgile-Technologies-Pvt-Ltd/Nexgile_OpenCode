import { Router } from 'express'
import { one, query } from './db.ts'
import { only } from './session.ts'

export const cafes = Router()

interface Cafe { id: number; name: string; street: string; town: string; picture: Buffer | null; notes: string }

/** The list in the office: a name, a town and how to get there. */
cafes.get('/', only('office'), async (_req, res) => {
  const all = await query<Cafe>('select * from cafes order by name')
  res.json(all.map((cafe) => ({ id: cafe.id, name: cafe.name, town: cafe.town })))
})

cafes.get('/:id', only('office', 'driver'), async (req, res) => {
  const cafe = await one<Cafe>('select * from cafes where id = $1', [Number(req.params.id)])
  if (!cafe) {
    res.status(404).json({ error: 'There is no such café.' })
    return
  }
  const { picture, ...rest } = cafe
  res.json({ ...rest, hasPicture: picture !== null })
})

/** Writes the opening times that somebody typed into a table. */
export function openingTimes(rows: ReadonlyArray<{ day: string; from: string; to: string }>): string {
  let text = ''
  for (const { day, from, to } of rows.slice(0, 7)) text += `${day} ${from}–${to}\n`
  return text
}
