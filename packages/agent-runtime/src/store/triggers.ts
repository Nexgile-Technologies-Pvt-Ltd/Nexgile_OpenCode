/** Schedules, and events from outside that were taken (RTM-7). */
import type { JsonObject } from '../contracts/json.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'
import type { RunError } from './runs.ts'
import { fromColumns, toColumns, type Kept } from './values.ts'

export interface TriggerRow {
  id: string
  package: string
  workflow: string
  kind: 'schedule' | 'event'
  settings: JsonObject
  /** A name among the secrets of the area, for the signature of events. */
  secret: string | null
  /** When a schedule starts next. */
  nextAt: Date | null
  lastAt: Date | null
  pausedAt: Date | null
}

type RawTrigger = Omit<TriggerRow, 'settings'> & { settings: string }
const toTrigger = (row: RawTrigger): TriggerRow => ({ ...row, settings: JSON.parse(row.settings) as JsonObject })

/** Makes a trigger, or changes it: a new release may bring other times. When it last started stays. */
export async function putTrigger(tx: AreaTx, trigger: Omit<TriggerRow, 'lastAt' | 'pausedAt'> & { at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into triggers (area_id, id, package, workflow, kind, settings, secret, next_at, created_at)
    values (${tx.area}, ${trigger.id}, ${trigger.package}, ${trigger.workflow}, ${trigger.kind}, ${JSON.stringify(trigger.settings)}::text::jsonb, ${trigger.secret}, ${trigger.nextAt}, ${trigger.at})
    on conflict (area_id, id) do update set package = excluded.package, workflow = excluded.workflow, kind = excluded.kind, settings = excluded.settings, secret = excluded.secret, next_at = excluded.next_at`
}

export async function getTrigger(tx: AreaTx, triggerId: string): Promise<TriggerRow | null> {
  const row = one(
    await sqlOf(tx)<RawTrigger>`
      select id, package, workflow, kind, settings::text as settings, secret, next_at as "nextAt", last_at as "lastAt", paused_at as "pausedAt" from triggers where area_id = ${tx.area} and id = ${triggerId}`,
  )
  return row && toTrigger(row)
}

export async function listTriggers(tx: AreaTx): Promise<TriggerRow[]> {
  const rows = await sqlOf(tx)<RawTrigger>`
    select id, package, workflow, kind, settings::text as settings, secret, next_at as "nextAt", last_at as "lastAt", paused_at as "pausedAt" from triggers where area_id = ${tx.area} order by id`
  return rows.map(toTrigger)
}

export async function pauseTrigger(tx: AreaTx, triggerId: string, pausedAt: Date | null): Promise<boolean> {
  return (await sqlOf(tx)`update triggers set paused_at = ${pausedAt} where area_id = ${tx.area} and id = ${triggerId} returning id`).length > 0
}

/**
 * Takes the schedule that is due the longest and holds it until the end of the transaction: another program passes over it. The caller
 * starts the run and calls `moveSchedule` in the same transaction, so that each time starts one run. Null: none is due.
 */
export async function takeDueSchedule(tx: AreaTx, now: Date): Promise<TriggerRow | null> {
  const row = one(
    await sqlOf(tx)<RawTrigger>`
      select id, package, workflow, kind, settings::text as settings, secret, next_at as "nextAt", last_at as "lastAt", paused_at as "pausedAt" from triggers
      where area_id = ${tx.area} and kind = 'schedule' and next_at <= ${now} and paused_at is null order by next_at, id limit 1 for no key update skip locked`,
  )
  return row && toTrigger(row)
}

export async function moveSchedule(tx: AreaTx, triggerId: string, times: { lastAt: Date; nextAt: Date | null }): Promise<boolean> {
  return (await sqlOf(tx)`update triggers set last_at = ${times.lastAt}, next_at = ${times.nextAt} where area_id = ${tx.area} and id = ${triggerId} returning id`).length > 0
}

export type TriggerEventState = 'kept' | 'waiting' | 'started' | 'refused'

export interface TriggerEventRow {
  id: string
  triggerId: string
  key: string
  state: TriggerEventState
  body: Kept
  runId: string | null
  error: RunError | null
  receivedAt: Date
  handledAt: Date | null
}

interface RawTriggerEvent extends Omit<TriggerEventRow, 'body' | 'error'> {
  body: string | null
  body_digest: string | null
  body_size: string | null
  error: string | null
}

const toTriggerEvent = ({ body, body_digest: digest, body_size: size, error, ...row }: RawTriggerEvent): TriggerEventRow => ({
  ...row,
  body: fromColumns(`inputs/${row.id}`, body, digest, size)!,
  error: error === null ? null : (JSON.parse(error) as RunError),
})

/** Keeps an event before anybody is told that it arrived. The same key again gives the event that is there. A large body lies under `inputs/<id>`. */
export async function keepTriggerEvent(tx: AreaTx, event: { id: string; triggerId: string; key: string; body: Kept; at: Date }): Promise<{ event: TriggerEventRow; isNew: boolean }> {
  const sql = sqlOf(tx)
  const body = toColumns(event.body, `inputs/${event.id}`)
  const made = await sql`
    insert into trigger_events (area_id, id, trigger_id, key, body, body_digest, body_size, received_at)
    values (${tx.area}, ${event.id}, ${event.triggerId}, ${event.key}, ${body.json}::text::jsonb, ${body.digest}, ${body.size}, ${event.at})
    on conflict (area_id, trigger_id, key) do nothing returning id`
  const [row] = await sql<RawTriggerEvent>`
    select id, trigger_id as "triggerId", key, state, body::text as body, body_digest, body_size, run_id as "runId", error::text as error, received_at as "receivedAt", handled_at as "handledAt"
    from trigger_events where area_id = ${tx.area} and trigger_id = ${event.triggerId} and key = ${event.key}`
  return { event: toTriggerEvent(row!), isNew: made.length > 0 }
}

/** Takes the oldest event that waits for its start, as `takeDueSchedule` takes a schedule. */
export async function takeTriggerEvent(tx: AreaTx, triggerId?: string): Promise<TriggerEventRow | null> {
  const row = one(
    await sqlOf(tx)<RawTriggerEvent>`
      select id, trigger_id as "triggerId", key, state, body::text as body, body_digest, body_size, run_id as "runId", error::text as error, received_at as "receivedAt", handled_at as "handledAt"
      from trigger_events where area_id = ${tx.area} and state in ('kept', 'waiting') and (${triggerId ?? null}::text is null or trigger_id = ${triggerId ?? null})
      order by received_at, id limit 1 for no key update skip locked`,
  )
  return row && toTriggerEvent(row)
}

export async function endTriggerEvent(tx: AreaTx, eventId: string, end: { state: 'waiting' } | { state: 'started'; runId: string; at: Date } | { state: 'refused'; error: RunError; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update trigger_events set state = ${end.state}, run_id = ${end.state === 'started' ? end.runId : null}, error = ${end.state === 'refused' ? JSON.stringify(end.error) : null}::text::jsonb,
      handled_at = ${end.state === 'waiting' ? null : end.at}
    where area_id = ${tx.area} and id = ${eventId} and state in ('kept', 'waiting') returning id`
  return rows.length > 0
}

/** The events that started a run. */
export async function listTriggerEventsOf(tx: AreaTx, runId: string): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`select id from trigger_events where area_id = ${tx.area} and run_id = ${runId}`).map((row) => row.id)
}

/** Deletes events that were handled before `before`: their runs stay. */
export async function deleteOldTriggerEvents(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from trigger_events where area_id = ${tx.area} and handled_at < ${before} returning id`).length
}
