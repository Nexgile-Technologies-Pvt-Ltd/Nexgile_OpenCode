/**
 * Runs that are over only for a new one to go on with their work (`GOES_ON_AS_NEW`), such as with the release of today after a stop. Whoever waits for the work has to
 * hear of the new one, and not that it was canceled: docs/agents/programs.md#when-the-work-goes-on-as-a-new-run.
 */
import { GOES_ON_AS_NEW } from '../contracts/index.ts'
import { all, partOf, sqlOf, type AreaTx } from './internal.ts'

/** Of a run `r`: it has ended for a new one, which is not there yet. It comes in a moment, or in a while, such as when there is budget again, or when somebody says something else. */
export const isBetween = (tx: AreaTx) => partOf(tx)`(r.state = 'canceled' and r.error ->> 'code' = ${GOES_ON_AS_NEW} and not exists (select 1 from runs n where n.area_id = r.area_id and n.repeats_run_id = r.id)
  and exists (select 1 from held_runs h where h.area_id = r.area_id and h.run_id = r.id and h.done_at is null))`

/** Of a run `r`: its work goes on elsewhere. A message is answered by the new run of its turn, and a run that a step had started is started anew by this step. */
export const goesOnElsewhere = (tx: AreaTx) => partOf(tx)`(r.state = 'canceled' and r.error ->> 'code' = ${GOES_ON_AS_NEW} and (
  r.parent_run_id is not null or r.workflow like 'chat:%' or exists (select 1 from runs n where n.area_id = r.area_id and n.repeats_run_id = r.id) or ${isBetween(tx)}))`

export interface StageOfWork {
  id: string
  /** The number of the event with which it ended for the next one to go on. Null: it is the last one, or its record is gone. */
  endsAt: number | null
  /** It has ended, and the next one is not there yet. */
  isBetween: boolean
}

/** A run and those that went on with its work, one after the other. The last one does the work now. */
export async function listStagesOfWork(tx: AreaTx, runId: string): Promise<StageOfWork[]> {
  return all(await sqlOf(tx)<StageOfWork>`
    with recursive work as (
      select ${runId}::text as id, 1 as place
      union all
      select n.id, w.place + 1 from work w join runs r on r.area_id = ${tx.area} and r.id = w.id
        cross join lateral (select n.id from runs n where n.area_id = r.area_id and n.repeats_run_id = r.id order by n.created_at, n.id limit 1) n
      where r.state = 'canceled' and r.error ->> 'code' = ${GOES_ON_AS_NEW} and w.place < 100
    )
    select w.id, x.number as "endsAt", ${isBetween(tx)} as "isBetween"
    from work w join runs r on r.area_id = ${tx.area} and r.id = w.id left join lateral (
      select e.number from run_events e where e.area_id = r.area_id and e.run_id = r.id and e.type = 'run.finished' and exists (select 1 from work l where l.place = w.place + 1) order by e.number desc limit 1
    ) x on true
    order by w.place`)
}

/** For whoever counts work and not runs: of these, those whose work goes on as another run (`goesOn`), and those that go on with the work of one before (`isNext`). A message counts with each run that it had. */
export async function listMovedWork(tx: AreaTx, runIds: readonly string[]): Promise<Array<{ runId: string; goesOn: boolean; isNext: boolean }>> {
  if (runIds.length === 0) return []
  return all(await sqlOf(tx)<{ runId: string; goesOn: boolean; isNext: boolean }>`
    select r.id as "runId", (${goesOnElsewhere(tx)}) is true as "goesOn", exists (select 1 from runs b where b.area_id = r.area_id and b.id = r.repeats_run_id and b.state = 'canceled' and b.error ->> 'code' = ${GOES_ON_AS_NEW}) as "isNext"
    from runs r where r.area_id = ${tx.area} and r.id = any(${[...runIds]}) and r.workflow not like 'chat:%' and (r.repeats_run_id is not null or r.error ->> 'code' = ${GOES_ON_AS_NEW})`)
}

/**
 * Nothing goes on with its work after all: somebody has done it by hand, or its data is gone. So those who wait for it hear now that it was canceled, as they would have when it
 * ended. False: another program was faster, or a new run is there.
 */
export async function endWorkOf(tx: AreaTx, runId: string, at: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  const closed = await sql`update held_runs set done_at = ${at}, next_at = null, as_run_id = null where area_id = ${tx.area} and run_id = ${runId} and done_at is null returning run_id`
  if (closed.length === 0) return false
  await sql`
    insert into run_news_unnumbered (area_id, run_id, number, type, at, digest, result)
    select e.area_id, e.run_id, e.number, e.type, e.at, e.digest, e.details ->> 'result' from run_events e join run_news_areas a on a.area_id = e.area_id
    where e.area_id = ${tx.area} and e.run_id = ${runId} and e.type = 'run.finished' order by e.number desc limit 1`
  return true
}
