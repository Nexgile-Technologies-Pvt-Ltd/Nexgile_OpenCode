import { partOf, type AreaTx } from './internal.ts'

/**
 * For a query that begins with `with recursive`: `family` has the ids of the runs that belong together with this one, and its own. A run belongs
 * together with those that it has started and with the one that has started it, and a turn of a conversation with all the others of it: what one
 * has read or changed counts for the next one.
 */
export function runFamily(tx: AreaTx, runId: string) {
  return partOf(tx)`
    up as (
      select id, parent_run_id, case_id, workflow from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.parent_run_id, r.case_id, r.workflow from runs r join up on r.id = up.parent_run_id where r.area_id = ${tx.area}
    ), first as (
      select id from up where parent_run_id is null
      union select r.id from up join runs r on r.area_id = ${tx.area} and r.case_id = up.case_id where up.parent_run_id is null and up.workflow like 'chat:%' and r.parent_run_id is null
    ), family as (
      select id from first
      union all select r.id from runs r join family f on r.parent_run_id = f.id where r.area_id = ${tx.area}
    )`
}
