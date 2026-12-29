/**
 * Code of which a person decided that it is wrong (QAL-2): the bugs that such a decision made and that nobody has begun, as rows of a
 * query. Two decisions make one:
 *
 * - "The code is wrong" about a difference (DFT-4) makes a work item.
 * - "To be fixed" about a rule of the product as it is today (RUL-4) makes a bug under Tests. Once somebody made a work item of that bug,
 *   the work item is the one that is worked on, and the bug itself waits no more.
 *
 * Several decisions may have made one bug: it is there once, since the first of them. Row-level security leaves out what the reader does
 * not see.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { testsActionsOf } from '../../testing/authz.ts'
import type { WaitReader } from './read.ts'
import { dayOf } from '../urgent-fixes/store.ts'

type Reader = Pick<WaitReader, 'userId' | 'role' | 'allowed' | 'now' | 'isOn'>

/** The bugs of the reader, and those of nobody that they hand out: all where they run the project, else what they decided themselves. */
export function wrongCode(tx: OrgTx, projectId: string, reader: Reader): SqlFragment {
  const me = reader.userId
  const seesTests = reader.isOn('specs.tests') && testsActionsOf(reader.role)?.has('tests.write') === true
  const isTheirs = (assignee: SqlFragment) => tx.fragment`(${assignee} = ${me}::uuid or (${assignee} is null and (${reader.allowed.has('project.manage')}::boolean or g."byMe")))`
  return tx.fragment`
    with decided as (
      select d.work_item_id as item_id, null::uuid as bug_id, d.decided_by as by, d.decided_at as at from drift_differences d
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.state = 'code_wrong' and d.work_item_id is not null
      union all
      select l.work_item_id, case when l.work_item_id is null then p.bug_id end, p.decided_by, p.decided_at from open_points p
      left join lateral (
        select x.work_item_id from test_bug_work_items x join work_items i on i.org_id = x.org_id and i.id = x.work_item_id and i.status <> 'canceled'
        where x.org_id = p.org_id and x.bug_id = p.bug_id) l on true
      where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state = 'decided' and p.verdict = 'fix' and p.bug_id is not null
    ), g as (
      select item_id, bug_id, min(at) as since, (array_agg(by order by at, by))[1] as by, bool_or(by is not distinct from ${me}::uuid) as "byMe" from decided group by item_id, bug_id
    )
    select w.id, 'item' as place, sp.key || '-' || w.number::text as key, w.title, '' as description, w.assignee_user_id is not null as "isMine", g.by, g.since, w.due_date::text as "dueOn",
      (w.priority = 'urgent' or coalesce(w.due_date < ${dayOf(reader.now.getTime())}::date, false)) as "isUrgent"
    from g join work_items w on w.org_id = ${tx.orgId} and w.id = g.item_id join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
    where w.project_id = ${projectId} and w.status in ('backlog', 'ready') and ${isTheirs(tx.fragment`w.assignee_user_id`)}
      and (w.spec_id is null or not exists (select 1 from specs s where s.org_id = w.org_id and s.id = w.spec_id and s.deleted_at is not null))
    union all
    select b.id, 'bug', 'BUG-' || b.number::text, b.title, left(b.description, 2000), b.assignee_id is not null, g.by, g.since, null, false
    from g join test_bugs b on b.org_id = ${tx.orgId} and b.id = g.bug_id
    where ${seesTests}::boolean and b.project_id = ${projectId} and b.deleted_at is null and b.status = 'unresolved' and ${isTheirs(tx.fragment`b.assignee_id`)}`
}
