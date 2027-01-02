/** What a page of runs and a search among them have in common (#1570). */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { partOf, type AreaTx } from './internal.ts'
import { isSettled } from './run-left.ts'
import type { RunFilter, RunState } from './runs.ts'

const OPEN: readonly RunState[] = ['queued', 'running', 'waiting', 'paused']
const NOT_DONE: readonly RunState[] = ['failed', 'canceled', 'overdue']

/**
 * What a filter asks of the runs `r`. Each condition stands there only when it is asked: PostgreSQL chooses the way to the rows by the
 * conditions that it can read. States that few runs are in stand there once more in the words of the index that has only those. Without
 * that, it would go through all runs that ever were to find the few, or that there are none.
 */
export function runsThatFit(tx: AreaTx, { package: name, workflow, states, endedAfter, forPerson, begunBy, onlyCases, withoutTriedAgainAt, choice, before }: Omit<RunFilter, 'ids' | 'limit'>): SqlFragment {
  const part = partOf(tx)
  const nothing = part``
  const only = (few: readonly RunState[]): boolean => states !== undefined && states.length > 0 && states.every((state) => few.includes(state))
  return part`
    ${name === undefined ? nothing : part`and r.package = ${name}`}
    ${workflow === undefined ? nothing : part`and r.workflow = ${workflow}`}
    ${states === undefined ? nothing : part`and r.state = any(string_to_array(${states.join(',')}, ','))`}
    ${only(OPEN) ? part`and r.ended_at is null` : only(NOT_DONE) ? part`and r.state in ('failed', 'canceled', 'overdue')` : nothing}
    ${endedAfter === undefined ? nothing : part`and r.ended_at > ${endedAfter} and r.record_deleted_by is null`}
    ${forPerson === undefined ? nothing : part`and r.id in (
      with recursive own as (
        select run_id as id from starts where area_id = ${tx.area} and for_person = ${forPerson}
        union all select c.id from runs c join own on c.parent_run_id = own.id where c.area_id = ${tx.area}
      ) select id from own)`}
    ${begunBy === undefined ? nothing : part`and exists (select 1 from starts s where s.area_id = ${tx.area} and s.run_id = r.id and s.access_key = ${begunBy})`}
    ${onlyCases ? part`and r.parent_run_id is null and r.workflow not like 'chat:%'` : nothing}
    ${withoutTriedAgainAt === undefined ? nothing : part`and not exists (
      with recursive up as (
        select r.id, r.parent_run_id
        union all select p.id, p.parent_run_id from runs p join up on p.id = up.parent_run_id where p.area_id = ${tx.area}
      ) select 1 from up
      where exists (select 1 from runs n where n.area_id = ${tx.area} and n.repeats_run_id = up.id)
        or exists (select 1 from run_series s where s.area_id = ${tx.area} and s.run_id = up.id and s.state = 'waits' and s.next_at > ${withoutTriedAgainAt})
        or ${isSettled(tx)})`}
    ${choice === undefined ? nothing : part`and r.connections is not null and r.connections -> ${choice.connection}::text ->> 'key' = ${choice.key}`}
    ${before === undefined ? nothing : part`and (r.created_at, r.id) < (${before.createdAt}::timestamptz, ${before.id})`}`
}

/** The run that has this id, or whose action or read has it: a system can have got one of them with a call, and our own pages show them as receipts. Of a stop: those that it has ended or held. */
export const runsOfId = (tx: AreaTx, id: string): SqlFragment => partOf(tx)`
  select id from runs where area_id = ${tx.area} and id = ${id} union all select run_id from action_attempts where area_id = ${tx.area} and id = ${id}
  union all select run_id from observations where area_id = ${tx.area} and id = ${id}
  union all select e.run_id from stops s join run_events e on e.area_id = ${tx.area} and e.type = 'run.stopped' and e.at >= s.set_at and e.key = 'run.stopped:' || s.id where s.id = ${id} and (s.area_id = ${tx.area} or s.area_id is null)`
