/** Steps that wait for an event from outside (RTM-3). An event is for the steps that wait for its id with the same key. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { all, sqlOf, type AreaTx } from './internal.ts'

export interface EventWaitRow {
  runId: string
  /** The key of the step. */
  step: string
  event: string
  key: string
  until: Date
  /** What the step takes from the event, as its schema. Null: it waits since before this was kept. */
  takes: DataSchema | null
}

/** A step waits. Again for the same step: only the time is another one. */
export async function putEventWait(tx: AreaTx, wait: EventWaitRow & { at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into event_waits (area_id, run_id, step, event, key, until, takes, created_at)
    values (${tx.area}, ${wait.runId}, ${wait.step}, ${wait.event}, ${wait.key}, ${wait.until}, ${JSON.stringify(wait.takes)}::text::jsonb, ${wait.at})
    on conflict (area_id, run_id, step) do update set event = excluded.event, key = excluded.key, until = excluded.until, takes = excluded.takes`
}

/** Who waits for this event, with one of these spellings of its key. */
export async function listEventWaits(tx: AreaTx, event: string, keys: readonly string[]): Promise<Array<EventWaitRow & { caseId: string }>> {
  return all(await sqlOf(tx)<EventWaitRow & { caseId: string }>`
    select w.run_id as "runId", r.case_id as "caseId", w.step, w.event, w.key, w.until, w.takes from event_waits w join runs r on r.area_id = w.area_id and r.id = w.run_id
    where w.area_id = ${tx.area} and w.event = ${event} and w.key in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) order by w.created_at, w.run_id, w.step`)
}

/** The events for which the steps of these runs wait, the first one first. */
export async function listEventWaitsOf(tx: AreaTx, runs: readonly string[]): Promise<Array<EventWaitRow & { since: Date }>> {
  return all(await sqlOf(tx)<EventWaitRow & { since: Date }>`
    select run_id as "runId", step, event, key, until, takes, created_at as since from event_waits
    where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))) order by created_at, run_id, step`)
}

/** Nobody waits any more: one step of a run, or all of them. */
export async function deleteEventWaits(tx: AreaTx, runId: string, step?: string): Promise<void> {
  await sqlOf(tx)`delete from event_waits where area_id = ${tx.area} and run_id = ${runId} and (${step ?? null}::text is null or step = ${step ?? null})`
}
