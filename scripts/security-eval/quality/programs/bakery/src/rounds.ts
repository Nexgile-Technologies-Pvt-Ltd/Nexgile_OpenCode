import { Router } from 'express'
import { query } from './db.ts'
import { minutesBetween } from './roads.ts'
import { only } from './session.ts'

export const rounds = Router()

export interface Stop { cafe_id: number; street: string; town: string }

/** The round of a driver for tomorrow, with the minutes from stop to stop. */
rounds.get('/tomorrow', only('driver'), async (req, res) => {
  const stops = await query<Stop>('select c.id as cafe_id, c.street, c.town from round_stops r join cafes c on c.id = r.cafe_id where r.driver_id = $1 and r.day = current_date + 1 order by r.place', [req.person.id])
  const legs: number[] = []
  for (let i = 1; i < stops.length; i++) legs.push(await minutesBetween(stops[i - 1]!, stops[i]!))
  res.json({ stops, minutes: legs })
})

/** Each driver has a colour on the map. */
const COLOURS = ['teal', 'plum', 'amber', 'slate', 'rust']
export const colourOf = (driver: number): string => COLOURS.find((_, i) => i === driver % COLOURS.length)!

/** The cafés that no driver visits tomorrow although they ordered. */
rounds.get('/forgotten', only('office'), async (_req, res) => {
  const ordered = await query<{ cafe_id: number }>('select distinct cafe_id from orders where day = current_date + 1')
  const visited = await query<{ cafe_id: number }>('select cafe_id from round_stops where day = current_date + 1')
  const ids = visited.map((v) => v.cafe_id)
  res.json(ordered.filter((o) => !ids.includes(o.cafe_id)))
})
