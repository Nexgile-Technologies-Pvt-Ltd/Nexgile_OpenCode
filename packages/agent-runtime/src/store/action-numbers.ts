/** From a number in another system to the actions that it is about, and to who let them happen (0286_action_numbers). */
import type { AttemptState } from '../contracts/index.ts'
import { isLastWord } from './inbox-for.ts'
import { all, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { runsThatFit } from './run-filter.ts'
import type { RunFilter } from './runs.ts'

export interface FoundAction {
  id: string
  runId: string
  package: string
  action: string
  state: AttemptState
  /** When it ended, or else when it was called or taken. */
  at: Date
  /** The agent that wanted it. Null for a step of a workflow, and after the values were deleted. */
  agent: string | null
  /** The person in whose name the run works. */
  forPerson: string | null
  /** Who said yes, in this order. Empty: nobody was asked. */
  approvedBy: Array<{ person: string; at: Date }>
  /** What the system showed later against `state`, or null: `ContradictionKind` of the ledger. */
  contradiction: string | null
  /** Another action has taken it back. */
  isUndone: boolean
}

/**
 * The actions with this number, the newest first, whatever the run is and however long ago: one of their key fields, a number in the answer of the system, the key
 * against repeats that it got, or the receipt of the action here. `forPerson` and `begunBy`: only of the runs that somebody may see.
 */
export async function findActions(tx: AreaTx, { number, limit, ...who }: { number: string; limit: number } & Pick<RunFilter, 'forPerson' | 'begunBy'>): Promise<FoundAction[]> {
  const most = pageSize(limit)
  const fit = runsThatFit(tx, who)
  const rows = await sqlOf(tx)<Omit<FoundAction, 'approvedBy'> & { approvedBy: string }>`
    with found as (
      (select a.id from action_numbers n join action_attempts a on a.area_id = n.area_id and a.id = n.attempt_id join runs r on r.area_id = n.area_id and r.id = n.run_id
        where n.area_id = ${tx.area} and n.number = number_to_find(${number}) ${fit} order by n.run_id desc, n.attempt_id desc limit ${most})
      union
      (select a.id from action_attempts a join runs r on r.area_id = a.area_id and r.id = a.run_id where a.area_id = ${tx.area} and a.id = btrim(${number}::text) ${fit})
    )
    select a.id, a.run_id as "runId", r.package, a.action, a.state, a.contradiction ->> 'kind' as contradiction, coalesce(a.ended_at, a.sent_at, a.claimed_at) as at, case when a.note #>> '{by,kind}' = 'agent' then a.note #>> '{by,id}' end as agent,
      (select s.for_person from starts s where s.area_id = a.area_id and s.run_id = a.run_id) as "forPerson",
      exists (select 1 from action_attempts u where u.area_id = a.area_id and u.undoes = a.id and u.state = 'done') as "isUndone",
      coalesce((select jsonb_agg(jsonb_build_object('person', d.person_id, 'at', d.at) order by d.at, d.id) from approvals p join decisions d on d.area_id = p.area_id and d.approval_id = p.id and d.answer = 'yes' and ${isLastWord(partOf(tx))}
        where p.area_id = a.area_id and p.run_id = a.run_id and p.state = 'used' and p.used_by = a.request_key), '[]')::text as "approvedBy"
    from found f join action_attempts a on a.area_id = ${tx.area} and a.id = f.id join runs r on r.area_id = a.area_id and r.id = a.run_id
    order by at desc, a.id desc limit ${most}`
  return all(rows).map(({ approvedBy, ...row }) => ({ ...row, approvedBy: (JSON.parse(approvedBy) as Array<{ person: string; at: string }>).map(({ person, at }) => ({ person, at: new Date(at) })) }))
}
