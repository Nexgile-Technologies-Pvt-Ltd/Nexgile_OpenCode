/** The stop switches (RTM-10). A stop of the whole Runtime is set in `admin.ts` and seen in every area. */
import type { Stop } from '../contracts/stops.ts'
import { all, sqlOf, type AreaTx } from './internal.ts'

export interface StopRow {
  id: string
  covers: Stop['covers']
  /** The id of the run, agent, workflow, tool, connection or model; empty for the area and the whole Runtime. */
  target: string
  form: Stop['form']
  reason: string
  setBy: string
  setAt: Date
  remindedAt: Date | null
  endedBy: string | null
  endedAt: Date | null
  endReason: string | null
}

export type NewStop = { id: string; form: Stop['form']; reason: string; by: string; at: Date } & ({ covers: Exclude<Stop['covers'], 'area' | 'runtime'>; target: string } | { covers: 'area' })

export async function addStop(tx: AreaTx, stop: NewStop): Promise<void> {
  await sqlOf(tx)`
    insert into stops (id, area_id, covers, target, form, reason, set_by, set_at)
    values (${stop.id}, ${tx.area}, ${stop.covers}, ${stop.covers === 'area' ? '' : stop.target}, ${stop.form}, ${stop.reason}, ${stop.by}, ${stop.at})`
}

/** Every stop that holds now for this area, those of the whole Runtime too, the oldest first. The question before each action: one read of an index. */
export async function listOpenStops(tx: AreaTx): Promise<StopRow[]> {
  return all(await sqlOf(tx)<StopRow>`
    select id, covers, target, form, reason, set_by as "setBy", set_at as "setAt", reminded_at as "remindedAt", ended_by as "endedBy", ended_at as "endedAt", end_reason as "endReason"
    from stops where ended_at is null and (area_id = ${tx.area} or area_id is null) order by set_at, id`)
}

/** Ends one stop of the area. Another one that covers the same stays. */
export async function endStop(tx: AreaTx, stopId: string, end: { by: string; reason: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update stops set ended_by = ${end.by}, end_reason = ${end.reason}, ended_at = ${end.at} where area_id = ${tx.area} and id = ${stopId} and ended_at is null returning id`).length > 0
}

export async function remindStop(tx: AreaTx, stopId: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update stops set reminded_at = ${at} where area_id = ${tx.area} and id = ${stopId} and ended_at is null and reminded_at is null returning id`).length > 0
}
