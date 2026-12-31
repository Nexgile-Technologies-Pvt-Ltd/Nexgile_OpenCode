/**
 * The calls of models that are on their way (SEE-7, #2217), each with the most that it can cost. The event that tells a call takes its row away, in the
 * transaction that writes it (`0201_calls_at_work.sql`), so what is still here when a run ends is in no record.
 */
import type { Actor, JsonObject } from '../contracts/index.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export interface CallAtWorkRow {
  /** The durable step in which the model is asked. */
  key: string
  /** The name of the event that tells the call. */
  eventKey: string
  actor: Actor
  /** That event, with the most that the call can have cost. */
  most: JsonObject
  /** What came of it, as the events with their names. Null: nobody has said it yet. */
  said: Array<{ key: string; event: JsonObject }> | null
}

/** The model is asked now. After a stop of the program the same call takes its place again. False: the run is over, so nothing may begin any more. */
export async function beginCallAtWork(tx: AreaTx, { runId, key, eventKey, actor, most, at }: Omit<CallAtWorkRow, 'said'> & { runId: string; at: Date }): Promise<boolean> {
  // whoever ends the run holds its row, and this waits for them
  const rows = await sqlOf(tx)`
    with run as (select id from runs where area_id = ${tx.area} and id = ${runId} and ended_at is null for share)
    insert into calls_at_work (area_id, run_id, key, event_key, actor, most, begun_at)
    select ${tx.area}, id, ${key}, ${eventKey}, ${JSON.stringify(actor)}::text::jsonb, ${JSON.stringify(most)}::text::jsonb, ${at} from run
    on conflict (area_id, run_id, key) do update set event_key = excluded.event_key, actor = excluded.actor, most = excluded.most, said = null, begun_at = excluded.begun_at
    returning 1`
  return rows.length > 0
}

/** The call is over, and says what came of it. False: the end of the run has told it already. */
export async function sayCallAtWork(tx: AreaTx, runId: string, key: string, said: NonNullable<CallAtWorkRow['said']>): Promise<boolean> {
  const sql = sqlOf(tx)
  // nothing went out, so there is nothing to tell
  if (said.length === 0) return (await sql`delete from calls_at_work where area_id = ${tx.area} and run_id = ${runId} and key = ${key} returning 1`).length > 0
  return (await sql`update calls_at_work set said = ${JSON.stringify(said)}::text::jsonb where area_id = ${tx.area} and run_id = ${runId} and key = ${key} returning 1`).length > 0
}

/** How many calls of a run are on their way, and how many of them nobody has said anything about. */
export async function countCallsAtWork(tx: AreaTx, runId: string): Promise<{ calls: number; unsaid: number }> {
  const rows = await sqlOf(tx)<{ calls: number; unsaid: number }>`select count(*)::int as calls, (count(*) filter (where said is null))::int as unsaid from calls_at_work where area_id = ${tx.area} and run_id = ${runId}`
  return one(rows)!
}

/** Takes them away, those that began first first. Whoever calls this writes their events in the same transaction. */
export async function takeCallsAtWork(tx: AreaTx, runId: string): Promise<CallAtWorkRow[]> {
  const rows = await sqlOf(tx)<Pick<CallAtWorkRow, 'key' | 'eventKey'> & { actor: string; most: string; said: string | null }>`
    with gone as (delete from calls_at_work where area_id = ${tx.area} and run_id = ${runId} returning key, event_key, actor, most, said, begun_at)
    select key, event_key as "eventKey", actor::text as actor, most::text as most, said::text as said from gone order by begun_at, key collate "C"`
  return all(rows).map(({ actor, most, said, ...row }) => ({ ...row, actor: JSON.parse(actor) as Actor, most: JSON.parse(most) as JsonObject, said: said === null ? null : (JSON.parse(said) as CallAtWorkRow['said']) }))
}
