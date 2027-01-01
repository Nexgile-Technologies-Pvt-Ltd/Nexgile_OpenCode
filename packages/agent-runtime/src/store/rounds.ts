/** Runs in a row: what the work of a run has touched in other systems, and how many runs came before one, each because of the one before. */
import { all, sqlOf, type AreaTx } from './internal.ts'

/** What a run has worked on in another system. */
export interface DoneThing {
  thing: string
  runId: string
  isMade: boolean
  rounds: number
  levels: number
  letGo: boolean
  sentAt: Date
  doneAt: Date
}

/** How a run stands in such a row. */
export interface StartRounds {
  runId: string
  about: string | null
  rounds: number
  levels: number
  letGo: boolean
  at: Date
}

/** So many of the last ones are enough to see a row. */
const MOST = 200

export async function addStartRounds(tx: AreaTx, { runId, about, rounds, levels, letGo, at }: StartRounds): Promise<void> {
  await sqlOf(tx)`insert into start_rounds (area_id, run_id, about, rounds, levels, let_go, at) values (${tx.area}, ${runId}, ${about}, ${rounds}, ${levels}, ${letGo}, ${at})`
}

/**
 * An action of the run has changed something: these things, and what the start of the run says that it is about. An inner run, a repeat and a new
 * try stand in the row of the run that they belong to.
 */
export async function addDoneThings(tx: AreaTx, { runId, things, sentAt, doneAt }: { runId: string; things: ReadonlyArray<{ thing: string; isMade: boolean }>; sentAt: Date; doneAt: Date }): Promise<void> {
  await sqlOf(tx)`
    with recursive outward as (
      select ${runId}::text as id, 1 as level
      union
      select coalesce(r.parent_run_id, r.origin_run_id, t.series_id), o.level + 1 from outward o join runs r on r.area_id = ${tx.area} and r.id = o.id
        left join run_tries t on t.area_id = r.area_id and t.run_id = r.id and t.series_id <> r.id
      where o.level < 20 and coalesce(r.parent_run_id, r.origin_run_id, t.series_id) is not null
    ), known as (
      select s.about, s.rounds, s.levels, s.let_go from outward o join start_rounds s on s.area_id = ${tx.area} and s.run_id = o.id order by o.level limit 1
    ), done as (
      select thing, is_made from jsonb_to_recordset(${JSON.stringify(things.map(({ thing, isMade }) => ({ thing, is_made: isMade })))}::text::jsonb) as d (thing text, is_made boolean)
      union all
      select about, false from known where about is not null
    )
    insert into things_done (area_id, thing, run_id, is_made, rounds, levels, let_go, sent_at, done_at)
    select ${tx.area}, d.thing, ${runId}, bool_or(d.is_made), coalesce(max(k.rounds), 0), coalesce(max(k.levels), 0), coalesce(bool_or(k.let_go), false), ${sentAt}::timestamptz, ${doneAt}::timestamptz
    from done d left join known k on true group by d.thing
    on conflict (area_id, thing, run_id) do update set is_made = things_done.is_made or excluded.is_made, done_at = excluded.done_at`
}

/** Who has worked on one of these things in this time, the last one first. */
export async function findDoneThings(tx: AreaTx, things: readonly string[], { from, until }: { from: Date; until: Date }): Promise<DoneThing[]> {
  return all(await sqlOf(tx)<DoneThing>`
    select thing, run_id as "runId", is_made as "isMade", rounds, levels, let_go as "letGo", sent_at as "sentAt", done_at as "doneAt" from things_done
    where area_id = ${tx.area} and thing = any(array(select jsonb_array_elements_text(${JSON.stringify(things)}::text::jsonb))) and done_at >= ${from} and sent_at <= ${until}
    order by done_at desc, run_id desc limit ${MOST}`)
}

/** What nobody needs any more: no row goes on after this. */
export async function deleteOldRounds(tx: AreaTx, before: Date): Promise<number> {
  const things = await sqlOf(tx)`delete from things_done where area_id = ${tx.area} and done_at < ${before} returning 1 as one`
  const starts = await sqlOf(tx)`delete from start_rounds where area_id = ${tx.area} and at < ${before} returning 1 as one`
  return things.length + starts.length
}
