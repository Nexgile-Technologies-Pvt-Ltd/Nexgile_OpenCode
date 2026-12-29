/**
 * Who did it (SHL-3): when somebody presses the button of an entry that does not wait any more, the page says who was faster. A kind
 * that waits for one person only has no line here: nobody else can do it. Null: it is not known, or there is no such thing.
 *
 * The person asks about a project they may read, and only for a kind that is offered to them (`WaitReader.offers`); row-level
 * security leaves out what they do not see.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { ProjectWaitKind } from '@nexgile/platform-client'
import { callsOf } from '../home-lists.ts'
import type { SpecsProjectRef } from '../authz.ts'
import type { WaitReader } from './read.ts'

/** A query of `by`, an account, and `at`; without a row, or with an `at` that is null, it was not done. */
const DONE: Partial<Record<ProjectWaitKind, (tx: OrgTx, projectId: string, id: string, reader: WaitReader) => SqlFragment>> = {
  // approved after it was asked for, or the request was taken back or replaced
  approval: (tx, projectId, id) => tx.fragment`
    select a.user_id as by, a.created_at as at from spec_review_requests r
    join spec_phase_approvals a on a.org_id = r.org_id and a.spec_id = r.spec_id and a.phase = r.phase and a.withdrawn_at is null and a.created_at >= r.created_at
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.id = ${id} order by a.created_at desc, a.id desc limit 1`,
  comment: (tx, projectId, id) => tx.fragment`
    select t.resolved_by as by, t.resolved_at as at from spec_comment_threads t where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.id = ${id} and t.status = 'resolved'`,
  suggestion: (tx, projectId, id) => tx.fragment`
    select g.decided_by as by, g.decided_at as at from spec_suggestions g
    where g.org_id = ${tx.orgId} and g.project_id = ${projectId} and g.document_id = ${id} and g.decided_at is not null order by g.decided_at desc, g.id desc limit 1`,
  status_proposal: (tx, projectId, id) => tx.fragment`
    select p.decided_by as by, p.decided_at as at from work_item_status_proposals p join work_items w on w.org_id = p.org_id and w.id = p.work_item_id
    where p.org_id = ${tx.orgId} and w.project_id = ${projectId} and p.id = ${id}`,
  // whoever put the last of its decisions into a page
  meeting: (tx, projectId, id) => tx.fragment`
    select p.done_by as by, p.done_at as at from spec_meeting_points p
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.reading_id = ${id} and p.done_at is not null order by p.done_at desc, p.id desc limit 1`,
  skill_proposal: (tx, projectId, id) => tx.fragment`
    select p.decided_by as by, p.decided_at as at from skill_proposals p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.id = ${id} and p.state <> 'waits'`,
  // whoever changed the item last, while it is not blocked any more
  blocked_item: (tx, projectId, id) => tx.fragment`
    select e.actor_user_id as by, e.at from work_items w
    join lateral (select a.actor_user_id, a.at from spec_activity a where a.org_id = w.org_id and a.project_id = w.project_id and a.object_type = 'work_item' and a.object_id = w.id::text order by a.id desc limit 1) e on true
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.id = ${id} and w.status <> 'blocked'`,
  // whoever gave it to somebody, began it or closed it: of a work item, or of a bug under Tests
  wrong_code: (tx, projectId, id) => tx.fragment`
    select e.actor_user_id as by, e.at from work_items w
    join lateral (select v.actor_user_id, v.at from work_item_events v where v.org_id = w.org_id and v.item_id = w.id and v.field in ('status', 'assignee') order by v.at desc, v.id desc limit 1) e on true
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.id = ${id}
    union all
    select e.actor_user_id, e.at from test_bugs b
    join lateral (select v.actor_user_id, v.at from test_bug_events v where v.org_id = b.org_id and v.bug_id = b.id and v.field in ('status', 'assignee') order by v.at desc, v.id desc limit 1) e on true
    where b.org_id = ${tx.orgId} and b.project_id = ${projectId} and b.id = ${id}`,
  // whoever closed it, or gave it to somebody else, or said of the words of now that it still fits; nobody, where the old words are back
  reworded_item: (tx, projectId, id, { userId }) => tx.fragment`
    select e.actor_user_id as by, e.at from work_items w
    join lateral (
      select v.actor_user_id, v.at from work_item_events v where v.org_id = w.org_id and v.item_id = w.id
        and v.field = case when w.status not in ('in_progress', 'in_review') then 'status' when w.assignee_user_id is distinct from ${userId}::uuid then 'assignee' else 'stillFits' end
        and (v.field <> 'stillFits' or exists (select 1 from work_item_requirement_words k where k.org_id = w.org_id and k.work_item_id = w.id and k.kept_at = v.at))
      order by v.at desc, v.id desc limit 1) e on true
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.id = ${id}`,
  automation_call: (tx, projectId, id, reader) => tx.fragment`
    select c.decided_by as by, c.decided_at as at from ${callsOf(tx, projectId, reader)} and c.id = ${id}`,
  urgent_fix: (tx, projectId, id) => tx.fragment`
    select f.closed_by as by, f.closed_at as at from urgent_fixes f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.id = ${id}`,
  contract_clause: (tx, projectId, id, { userId }) => tx.fragment`
    select a.accepted_by as by, a.accepted_at as at from demand_answers a where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.demand_id = ${id} and a.owner_user_id = ${userId}`,
  open_point: (tx, projectId, id) => tx.fragment`
    select p.decided_by as by, p.decided_at as at from open_points p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.id = ${id}`,
  question_set: (tx, projectId, id, { userId }) => tx.fragment`
    select s.closed_by as by, s.closed_at as at from question_sets s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.id = ${id}
      and exists (select 1 from question_set_people p where p.org_id = s.org_id and p.set_id = s.id and p.user_id = ${userId})`,
  difference: (tx, projectId, id) => tx.fragment`
    select d.decided_by as by, coalesce(d.decided_at, d.ended_at) as at from drift_differences d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = ${id} and d.state not in ('open', 'asked')`,
}

export async function whoDidIt(tx: OrgTx, project: SpecsProjectRef, reader: WaitReader, entry: { kind: ProjectWaitKind; id: string }): Promise<{ by: string | null; byMe: boolean; at: string } | null> {
  const query = reader.offers.has(entry.kind) ? DONE[entry.kind]?.(tx, project.id, entry.id, reader) : undefined
  if (!query) return null
  const [row] = await tx.named('specs.home.waits.done')<{ by: string | null; name: string | null; at: Date | null }>`
    select n.by::text, left(u.display_name, 200) as name, n.at from (${query}) n left join users u on u.id = n.by`
  return row?.at ? { by: row.name, byMe: row.by === reader.userId, at: new Date(row.at).toISOString() } : null
}
