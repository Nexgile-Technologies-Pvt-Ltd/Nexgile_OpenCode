/** How far the Runtime has asked the ready connections for what begins work, one row for each start of the kind `app` (CNX-3). */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import type { JsonObject } from '../contracts/index.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export interface AppStartRow {
  triggerId: string
  /** What happened before starts nothing. */
  since: Date
  /** Everything that happened before is known. */
  askedUntil: Date
  nextAt: Date
  /** The last answer of the system. */
  askedAt: Date | null
  /** The last event that the system sent for it by itself. */
  eventAt: Date | null
  /** How often nobody could ask, one after the other. */
  failed: number
  problem: { code: string; message: string } | null
}
/** `remembered`: what the look before has kept, for a system that does not say when something came. It can be long, so no list has it. */
export interface TakenAppStart extends AppStartRow {
  remembered: JsonObject | null
}

type Raw<Row extends AppStartRow = AppStartRow> = Omit<Row, 'problem'> & { code: string | null; message: string | null }
const toRow = <Row extends AppStartRow>({ code, message, ...row }: Raw<Row>): Row => ({ ...row, problem: code === null ? null : { code, message: message! } }) as unknown as Row

/** Begins with a start: nothing that happened before `since` starts a run. One that is there begins anew. */
export async function putAppStart(tx: AreaTx, { triggerId, since }: Pick<AppStartRow, 'triggerId' | 'since'>): Promise<void> {
  await sqlOf(tx)`
    insert into app_starts (area_id, trigger_id, since, asked_until, next_at) values (${tx.area}, ${triggerId}, ${since}, ${since}, ${since})
    on conflict (area_id, trigger_id) do update set since = excluded.since, asked_until = excluded.asked_until, next_at = excluded.next_at, failed = 0, problem_code = null, problem = null, remembered = null`
}

/**
 * A new release has the same start: it goes on where it stood, and is asked for at once, because the release may have repaired what stood in its
 * way. Another version may give its entries other names, so what is known already does not come again.
 */
export async function goOnWithAppStart(tx: AreaTx, { triggerId, isNewVersion, at }: { triggerId: string; isNewVersion: boolean; at: Date }): Promise<void> {
  const rows = await sqlOf(tx)`
    update app_starts set since = case when ${isNewVersion}::boolean then asked_until else since end, next_at = ${at}, failed = 0, problem_code = null, problem = null
    where area_id = ${tx.area} and trigger_id = ${triggerId} returning trigger_id`
  // made by a program that did not know this kind of start yet
  if (rows.length === 0) await putAppStart(tx, { triggerId, since: at })
}

/** The starts of a package that its active release does not have any more are asked for no longer. */
export async function endAppStarts(tx: AreaTx, packageName: string, stay: readonly string[]): Promise<number> {
  const rows = await sqlOf(tx)`
    delete from app_starts a using triggers t
    where a.area_id = ${tx.area} and t.area_id = a.area_id and t.id = a.trigger_id and t.package = ${packageName} and a.trigger_id not in (select jsonb_array_elements_text(${JSON.stringify(stay)}::text::jsonb)) returning a.trigger_id`
  return rows.length
}

export async function listAppStarts(tx: AreaTx): Promise<AppStartRow[]> {
  const rows = await sqlOf(tx)<Raw>`
    select trigger_id as "triggerId", since, asked_until as "askedUntil", next_at as "nextAt", asked_at as "askedAt", event_at as "eventAt", failed, problem_code as code, problem as message
    from app_starts where area_id = ${tx.area} order by trigger_id`
  return all(rows).map((row) => toRow(row))
}

/** Takes the work of asking until `until`. Null: another program has it, or its time has not come. When whoever took it stops, its time comes again. */
export async function takeAppStart(tx: AreaTx, triggerId: string, { now, until }: { now: Date; until: Date }): Promise<TakenAppStart | null> {
  const row = one(await sqlOf(tx)<Raw<TakenAppStart>>`
    update app_starts set next_at = ${until} where area_id = ${tx.area} and trigger_id = ${triggerId} and next_at <= ${now}
    returning trigger_id as "triggerId", since, asked_until as "askedUntil", next_at as "nextAt", asked_at as "askedAt", event_at as "eventAt", failed, problem_code as code, problem as message, remembered`)
  return row && toRow(row)
}

/** Keeps the work for longer. Null: somebody else has it by now, or wants it to be done at once, or the start is another one. */
export async function holdAppStart(tx: AreaTx, { triggerId, since, nextAt }: Pick<AppStartRow, 'triggerId' | 'since' | 'nextAt'>, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update app_starts set next_at = ${until} where area_id = ${tx.area} and trigger_id = ${triggerId} and since = ${since} and next_at = ${nextAt} returning trigger_id`).length > 0
}

/**
 * Ends the work of asking. `taken`: the row as it was taken, with the time until which it was held last. A start that began anew meanwhile keeps
 * its own times, and one that somebody wants to be asked at once is asked at once. Without `remember`, what was kept stays.
 */
export async function endAppAsk(tx: AreaTx, taken: Pick<AppStartRow, 'triggerId' | 'since' | 'nextAt'>, done: { nextAt: Date; askedUntil?: Date | undefined; askedAt?: Date | undefined; remember?: JsonObject | undefined; failed: number; problem: AppStartRow['problem'] }): Promise<boolean> {
  const { askedUntil = null, askedAt = null, remember, problem } = done
  const rows = await sqlOf(tx)`
    update app_starts set
      asked_until = greatest(asked_until, ${askedUntil}::timestamptz), asked_at = greatest(asked_at, ${askedAt}::timestamptz), failed = ${done.failed}, problem_code = ${problem?.code ?? null}, problem = ${startOfMaybe(problem?.message, 2000) ?? null},
      remembered = coalesce(${remember === undefined ? null : JSON.stringify(remember)}::text::jsonb, remembered),
      next_at = case when next_at = ${taken.nextAt} then ${done.nextAt}::timestamptz else next_at end
    where area_id = ${tx.area} and trigger_id = ${taken.triggerId} and since = ${taken.since} returning trigger_id`
  return rows.length > 0
}

/** They are asked for at once: the system said that something is new, or somebody has connected its account. */
export async function hurryAppStarts(tx: AreaTx, triggerIds: readonly string[], now: Date): Promise<void> {
  if (triggerIds.length === 0) return
  await sqlOf(tx)`update app_starts set next_at = ${now} where area_id = ${tx.area} and next_at > ${now} and trigger_id in (select jsonb_array_elements_text(${JSON.stringify(triggerIds)}::text::jsonb))`
}

/** The system has sent an event for these starts. */
export async function noteAppEvent(tx: AreaTx, triggerIds: readonly string[], at: Date): Promise<void> {
  if (triggerIds.length === 0) return
  await sqlOf(tx)`update app_starts set event_at = greatest(event_at, ${at}) where area_id = ${tx.area} and trigger_id in (select jsonb_array_elements_text(${JSON.stringify(triggerIds)}::text::jsonb))`
}
