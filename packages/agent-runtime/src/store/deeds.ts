/**
 * What agents and workflows have done in one piece of work, for whoever holds an answer against it (docs/agents/sources-of-answers.md#what-was-done): the
 * actions of the Runtime's own table, and the requests for approval that did not become one.
 */
import type { ApprovalRowState } from './inbox.ts'
import type { AttemptState } from '../contracts/index.ts'
import { all, type AreaTx, partOf, sqlOf } from './internal.ts'

type Part = ReturnType<ReturnType<typeof partOf>>

export interface DeedRow {
  /** Of the attempt or of the approval. */
  id: string
  kind: 'attempt' | 'approval'
  action: string
  state: AttemptState | ApprovalRowState
}

/** So many of them, the newest. The oldest of these stands first. */
const MOST = 80

/** Of all runs of the cases in which this run works, and of those that it goes on from or repeats. */
export function listDeedsOfWork(tx: AreaTx, runId: string): Promise<DeedRow[]> {
  return deedsOf(tx, partOf(tx)`
    select w.id from runs w where w.area_id = ${tx.area} and w.case_id in (
      with recursive before as (
        select id, case_id, repeats_run_id from runs where area_id = ${tx.area} and id = ${runId}
        union
        select r.id, r.case_id, r.repeats_run_id from before b join runs r on r.area_id = ${tx.area} and r.id = b.repeats_run_id
      )
      select case_id from before)`)
}

/**
 * Of the messages of this conversation up to this one, with the runs that they have started. When others read the answer too, nothing of a message that was
 * answered in the name of a person.
 */
export function listDeedsOfTalk(tx: AreaTx, conversationId: string, turn: number): Promise<DeedRow[]> {
  return deedsOf(tx, partOf(tx)`
    with recursive turns as (
      select t.run_id as id, r.repeats_run_id from conversation_turns t join runs r on r.area_id = t.area_id and r.id = t.run_id join starts s on s.area_id = t.area_id and s.run_id = t.run_id
      where t.area_id = ${tx.area} and t.conversation_id = ${conversationId} and t.number <= ${turn} and (s.for_person is null or exists (
        select 1 from conversation_turns n join starts m on m.area_id = n.area_id and m.run_id = n.run_id
        where n.area_id = t.area_id and n.conversation_id = t.conversation_id and n.number = ${turn} and m.for_person is not null))
      union
      select r.id, r.repeats_run_id from turns b join runs r on r.area_id = ${tx.area} and r.id = b.repeats_run_id
    )
    select id from turns union select c.id from turns b join runs c on c.area_id = ${tx.area} and c.parent_run_id = b.id`)
}

/** `runs`: a select of their ids. */
async function deedsOf(tx: AreaTx, runs: Part): Promise<DeedRow[]> {
  const rows = all(await sqlOf(tx)<DeedRow>`
    with mine as materialized (${runs})
    select id, kind, action, state from (
      select a.id, 'attempt' as kind, a.action, a.state, a.claimed_at as at from mine m join action_attempts a on a.area_id = ${tx.area} and a.run_id = m.id
      union all
      select p.id, 'approval', p.request ->> 'actionId', p.state, p.created_at from mine m join approvals p on p.area_id = ${tx.area} and p.run_id = m.id
      where p.request ->> 'actionId' is not null and not exists (select 1 from action_attempts a where a.area_id = p.area_id and a.run_id = p.run_id and a.request_key = p.request_key)
    ) d order by at desc, id desc limit ${MOST}`)
  return rows.reverse()
}
