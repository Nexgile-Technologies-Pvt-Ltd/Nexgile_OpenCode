/** What starts runs, and the names of the starts that were made: by these, a second one is known (RTM-7). */
import type { JsonObject } from '../contracts/json.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { ReleaseState } from './releases.ts'

export type TriggerKind = 'manual' | 'api' | 'event' | 'app' | 'schedule'

export interface TriggerRow {
  /** `refunds.refund.daily`: the package, the workflow and the name of the start in it. */
  id: string
  package: string
  workflow: string
  kind: TriggerKind
  /** Its limits, and what the clock needs of a schedule. The rest is in the release. */
  settings: JsonObject
  /** Of a schedule: what the area says about it (`schedules/setting.ts`). Null: it is as its package says. */
  byArea: JsonObject | null
  /** When a schedule starts next. */
  nextAt: Date | null
  lastAt: Date | null
  pausedAt: Date | null
  /** Whoever paused it: a person, or `key:<id>`. */
  pausedBy: string | null
  /** Since when the active release has it no more. */
  goneAt: Date | null
  /** Of one that calls a web address: the release that its next run takes. Null: the active one of its package. */
  callRelease: string | null
}

export type RawTrigger = Omit<TriggerRow, 'settings' | 'byArea'> & { settings: string; byArea: string | null }
export const toTrigger = <Row extends RawTrigger>(row: Row): Omit<Row, 'settings' | 'byArea'> & TriggerRow => ({ ...row, settings: JSON.parse(row.settings) as JsonObject, byArea: row.byArea === null ? null : (JSON.parse(row.byArea) as JsonObject) })
export const triggerColumns = (tx: AreaTx) =>
  partOf(tx)`t.id, t.package, t.workflow, t.kind, t.settings::text as settings, t.by_area::text as "byArea", t.next_at as "nextAt", t.last_at as "lastAt", t.paused_at as "pausedAt", t.paused_by as "pausedBy", t.gone_at as "goneAt", t.release_id as "callRelease"`

/** Makes a trigger, or changes it: a new release may bring other times. When it last started stays. */
export async function putTrigger(tx: AreaTx, trigger: Pick<TriggerRow, 'id' | 'package' | 'workflow' | 'kind' | 'settings' | 'nextAt'> & { at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into triggers (area_id, id, package, workflow, kind, settings, next_at, created_at)
    values (${tx.area}, ${trigger.id}, ${trigger.package}, ${trigger.workflow}, ${trigger.kind}, ${JSON.stringify(trigger.settings)}::text::jsonb, ${trigger.nextAt}, ${trigger.at})
    on conflict (area_id, id) do update set package = excluded.package, workflow = excluded.workflow, kind = excluded.kind, settings = excluded.settings, next_at = excluded.next_at, gone_at = null`
}

/** The active release of a package has no other triggers than `stay`. The rows of the others stay, because runs name them. */
export async function endTriggers(tx: AreaTx, packageName: string, stay: readonly string[], at: Date): Promise<number> {
  const rows = await sqlOf(tx)`
    update triggers set gone_at = ${at}, next_at = null
    where area_id = ${tx.area} and package = ${packageName} and gone_at is null and id not in (select jsonb_array_elements_text(${JSON.stringify(stay)}::text::jsonb)) returning id`
  return rows.length
}

export async function getTrigger(tx: AreaTx, triggerId: string): Promise<TriggerRow | null> {
  const row = one(
    await sqlOf(tx)<RawTrigger>`
      select ${triggerColumns(tx)} from triggers t where t.area_id = ${tx.area} and t.id = ${triggerId}`,
  )
  return row && toTrigger(row)
}

/** Those of the active releases, or of one package. */
export async function listTriggers(tx: AreaTx, packageName?: string): Promise<TriggerRow[]> {
  const rows = await sqlOf(tx)<RawTrigger>`
    select ${triggerColumns(tx)} from triggers t
    where t.area_id = ${tx.area} and t.gone_at is null and (${packageName ?? null}::text is null or t.package = ${packageName ?? null}) order by t.id`
  return rows.map(toTrigger)
}

/** A trigger with the release that its next run takes. */
export interface ReadyTrigger extends TriggerRow {
  releaseId: string
  releaseDigest: string
  releaseState: ReleaseState
}

/** The triggers of a workflow in the active releases, or one of them by its id. Two packages may have workflows of the same name. */
export async function findTriggers(tx: AreaTx, by: { workflow: string; package?: string } | { id: string }): Promise<ReadyTrigger[]> {
  const { id = null, workflow = null, package: name = null } = by as { id?: string; workflow?: string; package?: string }
  const rows = await sqlOf(tx)<RawTrigger & Pick<ReadyTrigger, 'releaseId' | 'releaseDigest' | 'releaseState'>>`
    select ${triggerColumns(tx)},
      r.id as "releaseId", r.digest as "releaseDigest", r.state as "releaseState"
    from triggers t left join active_releases a on a.area_id = t.area_id and a.package = t.package join releases r on r.area_id = t.area_id and r.id = case when t.release_id is null then a.release_id else t.release_id end
    where t.area_id = ${tx.area} and t.gone_at is null and (${id}::text is null or t.id = ${id}) and (${workflow}::text is null or t.workflow = ${workflow}) and (${name}::text is null or t.package = ${name})
    order by t.id`
  return rows.map(toTrigger)
}

/** The schedules whose time has come, the oldest first, each with its release. */
export async function listDueSchedules(tx: AreaTx, now: Date): Promise<ReadyTrigger[]> {
  const rows = await sqlOf(tx)<RawTrigger & Pick<ReadyTrigger, 'releaseId' | 'releaseDigest' | 'releaseState'>>`
    select ${triggerColumns(tx)},
      r.id as "releaseId", r.digest as "releaseDigest", r.state as "releaseState"
    from triggers t left join active_releases a on a.area_id = t.area_id and a.package = t.package join releases r on r.area_id = t.area_id and r.id = case when t.release_id is null then a.release_id else t.release_id end
    where t.area_id = ${tx.area} and t.kind = 'schedule' and t.next_at <= ${now} and t.paused_at is null order by t.next_at, t.id`
  return rows.map(toTrigger)
}

/** False: another program has moved it from `from` on already, or a new release brought other times. `lastAt`: when it started a run, or null when it started none. */
export async function moveSchedule(tx: AreaTx, triggerId: string, times: { from: Date; lastAt: Date | null; nextAt: Date | null }): Promise<boolean> {
  const sql = sqlOf(tx)
  const rows = await sql`
    update triggers set last_at = coalesce(${times.lastAt}::timestamptz, last_at), next_at = ${times.nextAt} where area_id = ${tx.area} and id = ${triggerId} and next_at = ${times.from} returning id`
  if (rows.length > 0) return true
  // The run is there all the same, and whoever looks at the schedule reads when it started the last one
  if (times.lastAt) await sql`update triggers set last_at = greatest(last_at, ${times.lastAt}) where area_id = ${tx.area} and id = ${triggerId}`
  return false
}

/** A start that its sender gave a name. */
export interface TriggerEventRow {
  id: string
  /** Of what came with it, or null when only its name counts. */
  digest: string | null
  runId: string
}

/**
 * Keeps the name that a sender gave to a start. The same name again gives what is there: when both come at once, the second one waits for
 * the transaction of the first. A new one gets its run with `endTriggerEvent`, in the same transaction.
 */
export async function keepTriggerEvent(tx: AreaTx, event: { id: string; triggerId: string; key: string; digest: string | null; at: Date }): Promise<TriggerEventRow | null> {
  const made = await sqlOf(tx)`
    insert into trigger_events (area_id, id, trigger_id, key, body_digest, received_at) values (${tx.area}, ${event.id}, ${event.triggerId}, ${event.key}, ${event.digest}, ${event.at})
    on conflict (area_id, trigger_id, key) do nothing returning id`
  return made.length > 0 ? null : getTriggerEvent(tx, event.triggerId, [event.key])
}

/** What came with a name, in each way in which it may stand there (`triggers/starts.ts`). The first one when there are several. */
export async function getTriggerEvent(tx: AreaTx, triggerId: string, names: readonly string[]): Promise<TriggerEventRow | null> {
  return one(await sqlOf(tx)<TriggerEventRow>`
    select id, body_digest as digest, run_id as "runId" from trigger_events
      where area_id = ${tx.area} and trigger_id = ${triggerId} and key = any(array(select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb))) and run_id is not null
      order by received_at, id limit 1`)
}

/**
 * What came with a name at the starts of a workflow, also at those that no active release has any more. One for each start: the first, when
 * the name stands there in several ways.
 */
export async function listNamedStarts(tx: AreaTx, by: { workflow: string; package?: string; trigger?: string } | { id: string }, names: readonly string[]): Promise<Array<TriggerEventRow & { triggerId: string }>> {
  const { id = null, workflow = null, package: name = null, trigger = null } = by as { id?: string; workflow?: string; package?: string; trigger?: string }
  // one look for each start: with a join, PostgreSQL may read all names of a table that has just grown
  return all(await sqlOf(tx)<TriggerEventRow & { triggerId: string }>`
    select e.id, e.digest, e."runId", t.id as "triggerId" from triggers t cross join lateral (
      select id, body_digest as digest, run_id as "runId" from trigger_events
      where area_id = t.area_id and trigger_id = t.id and key = any(array(select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb))) and run_id is not null
      order by received_at, id limit 1) e
    where t.area_id = ${tx.area} and (${id}::text is null or t.id = ${id}) and (${workflow}::text is null or t.workflow = ${workflow}) and (${name}::text is null or t.package = ${name})
      and (${trigger}::text is null or t.id = t.package || '.' || t.workflow || '.' || ${trigger})
    order by t.id`)
}

/** Which of these names a start has had already, whether a run came of them or not. */
export async function knownTriggerEvents(tx: AreaTx, triggerId: string, names: readonly string[]): Promise<Set<string>> {
  if (names.length === 0) return new Set()
  const rows = await sqlOf(tx)<{ key: string }>`select key from trigger_events where area_id = ${tx.area} and trigger_id = ${triggerId} and key = any(array(select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb)))`
  return new Set(rows.map(({ key }) => key))
}

/** Something that has happened cannot start a run, now and the next time that somebody hears of it. False: that was known. */
export async function refuseTriggerEvent(tx: AreaTx, event: { id: string; triggerId: string; key: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into trigger_events (area_id, id, trigger_id, key, state, received_at, handled_at) values (${tx.area}, ${event.id}, ${event.triggerId}, ${event.key}, 'refused', ${event.at}, ${event.at})
    on conflict (area_id, trigger_id, key) do nothing returning id`).length > 0
}

export async function endTriggerEvent(tx: AreaTx, eventId: string, { runId, at }: { runId: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update trigger_events set state = 'started', run_id = ${runId}, handled_at = ${at} where area_id = ${tx.area} and id = ${eventId} and state = 'kept' returning id`).length > 0
}

/** Deletes names that came before `before`: their runs stay. */
export async function deleteOldTriggerEvents(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from trigger_events where area_id = ${tx.area} and handled_at < ${before} returning id`).length
}
