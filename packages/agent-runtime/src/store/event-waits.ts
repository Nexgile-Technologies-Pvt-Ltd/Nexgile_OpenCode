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

/** Which steps have heard an event that its sender has a name for. `id`: a digest of that name. */
export interface HeardEvent {
  id: string
  runId: string
  step: string
}

/** Those that hear it now, in the transaction that finds them. The answer leaves out the ones that another program has written at this moment. */
export async function addHeardEvents(tx: AreaTx, id: string, waits: ReadonlyArray<Pick<HeardEvent, 'runId' | 'step'>>, at: Date): Promise<HeardEvent[]> {
  return all(await sqlOf(tx)<HeardEvent>`
    insert into heard_events (area_id, id, run_id, step, heard_at)
    select ${tx.area}, ${id}, x."runId", x.step, ${at} from jsonb_to_recordset(${JSON.stringify(waits)}::text::jsonb) as x ("runId" text, step text)
    on conflict do nothing returning id, run_id as "runId", step`)
}

/** Who has heard this event, by any spelling of its digest. */
export async function listHeardEvents(tx: AreaTx, ids: readonly string[]): Promise<HeardEvent[]> {
  return all(await sqlOf(tx)<HeardEvent>`
    select id, run_id as "runId", step from heard_events where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`)
}

/** The run was over before it could hear it, so this step has not. */
export async function dropHeardEvent(tx: AreaTx, { id, runId, step }: HeardEvent): Promise<void> {
  await sqlOf(tx)`delete from heard_events where area_id = ${tx.area} and id = ${id} and run_id = ${runId} and step = ${step}`
}

/** Deletes what was heard before `before`. */
export async function deleteOldHeardEvents(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from heard_events where area_id = ${tx.area} and heard_at < ${before} returning id`).length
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
