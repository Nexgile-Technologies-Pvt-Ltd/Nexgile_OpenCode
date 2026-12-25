/** Steps that wait for an event from outside (RTM-3). An event is for the steps that wait for its id with the same key. */
import { all, sqlOf, type AreaTx } from './internal.ts'

export interface EventWaitRow {
  runId: string
  /** The key of the step. */
  step: string
  event: string
  key: string
  until: Date
}

/** A step waits. Again for the same step: only the time is another one. */
export async function putEventWait(tx: AreaTx, wait: EventWaitRow & { at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into event_waits (area_id, run_id, step, event, key, until, created_at) values (${tx.area}, ${wait.runId}, ${wait.step}, ${wait.event}, ${wait.key}, ${wait.until}, ${wait.at})
    on conflict (area_id, run_id, step) do update set event = excluded.event, key = excluded.key, until = excluded.until`
}

/** Who waits for this event, with one of these spellings of its key. */
export async function listEventWaits(tx: AreaTx, event: string, keys: readonly string[]): Promise<EventWaitRow[]> {
  return all(await sqlOf(tx)<EventWaitRow>`select run_id as "runId", step, event, key, until from event_waits where area_id = ${tx.area} and event = ${event} and key in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) order by created_at, run_id, step`)
}

/** Nobody waits any more: one step of a run, or all of them. */
export async function deleteEventWaits(tx: AreaTx, runId: string, step?: string): Promise<void> {
  await sqlOf(tx)`delete from event_waits where area_id = ${tx.area} and run_id = ${runId} and (${step ?? null}::text is null or step = ${step ?? null})`
}
