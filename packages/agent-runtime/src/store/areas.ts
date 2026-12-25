/** The area itself: its name, its time zone and its settings. Areas are made in `admin.ts`. */
import type { Json } from '../contracts/json.ts'
import { one, sqlOf, type AreaTx } from './internal.ts'

export interface AreaRow {
  id: string
  name: string
  timeZone: string
  settings: Json
  createdAt: Date
  /** Nothing new starts in a closed area. */
  closedAt: Date | null
}

export const toArea = (row: Omit<AreaRow, 'settings'> & { settings: string }): AreaRow => ({ ...row, settings: JSON.parse(row.settings) as Json })

/** The area of this transaction, or null when there is none of this name. */
export async function getArea(tx: AreaTx): Promise<AreaRow | null> {
  const row = one(
    await sqlOf(tx)<Parameters<typeof toArea>[0]>`
      select id, name, time_zone as "timeZone", settings::text as settings, created_at as "createdAt", closed_at as "closedAt" from areas where id = ${tx.area}`,
  )
  return row && toArea(row)
}
