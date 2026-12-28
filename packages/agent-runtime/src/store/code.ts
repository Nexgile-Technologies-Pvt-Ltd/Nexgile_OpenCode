/** Whether code may run in the sealed boxes for an area, and how its calls end (SBX-1). */
import type { BoxLimit } from '../contracts/index.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export interface CodeSwitchRow {
  isOn: boolean
  reason: string
  /** The id of a person. */
  by: string
  at: Date
}

/** Null: nobody ever turned it on, so it is off. */
export async function getCodeSwitch(tx: AreaTx): Promise<CodeSwitchRow | null> {
  return one(await sqlOf(tx)<CodeSwitchRow>`select is_on as "isOn", reason, set_by as "by", set_at as "at" from code_switches where area_id = ${tx.area}`)
}

/** False: it stood so already, and nothing was changed. Two people at the same moment change it once. */
export async function setCodeSwitch(tx: AreaTx, { isOn, reason, by, at }: CodeSwitchRow): Promise<boolean> {
  const rows = isOn
    ? await sqlOf(tx)`
        insert into code_switches (area_id, is_on, reason, set_by, set_at) values (${tx.area}, true, ${reason}, ${by}, ${at})
        on conflict (area_id) do update set is_on = true, reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at where not code_switches.is_on returning 1`
    : await sqlOf(tx)`update code_switches set is_on = false, reason = ${reason}, set_by = ${by}, set_at = ${at} where area_id = ${tx.area} and is_on returning 1`
  return rows.length > 0
}

/** How many programs came to which limit since midnight in the time zone of the area, the most first. */
export async function brokenOffToday(tx: AreaTx, now: Date): Promise<Array<{ limit: BoxLimit; times: number }>> {
  return all(await sqlOf(tx)<{ limit: BoxLimit; times: number }>`
    select e.details->>'limit' as "limit", count(*)::int as times
    from areas a join run_events e on e.area_id = a.id and e.type = 'code.ended' and e.at >= date_trunc('day', ${now}::timestamptz at time zone a.time_zone) at time zone a.time_zone
    where a.id = ${tx.area} and e.details->>'result' = 'broke_off' group by 1 order by 2 desc, 1`)
}
