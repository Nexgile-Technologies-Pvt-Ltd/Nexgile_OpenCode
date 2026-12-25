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

/** Between which times the traces of the area may hold what goes in and out of the steps (CNS-5). */
export interface TraceContent {
  from: Date
  until: Date
}

export async function getTraceContent(tx: AreaTx): Promise<TraceContent | null> {
  const row = one(await sqlOf(tx)<{ from: Date | null; until: Date | null }>`select trace_content_from as "from", trace_content_until as until from areas where id = ${tx.area}`)
  return row?.from && row.until ? { from: row.from, until: row.until } : null
}

export async function setTraceContent(tx: AreaTx, content: TraceContent | null): Promise<void> {
  await sqlOf(tx)`update areas set trace_content_from = ${content?.from ?? null}, trace_content_until = ${content?.until ?? null} where id = ${tx.area}`
}
