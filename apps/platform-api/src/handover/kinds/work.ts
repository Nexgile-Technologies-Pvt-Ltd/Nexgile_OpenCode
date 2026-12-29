/** The work of a project somebody has to do: items, points, demands, words, feedback, tests, bugs, urgent fixes. */
import type { OrgTx } from '@nexgile/db'
import { RULE_CHECK_LIMITS, type HandoverRefusal } from '@nexgile/platform-client'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { approversOf, mayApproveOwn } from '../../specs/retirement/service.ts'
import { handOn, lockSending, waitingCounts } from '../../specs/rule-checks/store.ts'
import { pairsNow } from '../../specs/work-items/records.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import { ownersOf, setsOf } from '../../trackers/sync/rules.ts'
import { columnKind, historyRows, NONE, totalOf, unowned, type Changed, type Fragment, type Giving, type OwnedKind, type Thing } from '../kind.ts'

/** `updated_at` as every change of these tables moves it: forward, also twice in one millisecond. */
const stamp = (tx: OrgTx, g: Giving): Fragment => tx.fragment`updated_at = greatest(${g.at}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')`
const versioned = (tx: OrgTx, g: Giving): Fragment => tx.fragment`version = version + 1, ${stamp(tx, g)}`

const workItem = columnKind({
  kind: 'work_item',
  covers: 'work_items.assignee_user_id',
  needs: 'editor',
  table: (tx) => tx.fragment`work_items`,
  owner: (tx) => tx.fragment`assignee_user_id`,
  open: (tx) => tx.fragment`x.status not in ('done', 'canceled')`,
  title: (tx) => tx.fragment`x.title`,
  ref: (tx) => tx.fragment`p.key || '-' || x.number`,
  set: versioned,
  // Jira says who has it: the ticket would only set it back (JSY-2)
  fixed: async (tx, ids) => {
    const pairs = await tx.named('handover.work_item_tickets')<{ id: string; owners: Record<string, unknown> }>`
      select tl.item_id::text as id, ts.owners from ${pairsNow(tx)} where tl.org_id = ${tx.orgId} and tl.item_id = any(${uuidArray(ids)}::uuid[]) and tl.state = 'linked'`
    return new Map(pairs.flatMap((p) => (setsOf(ownersOf(p.owners)).includes('assignee') ? [[p.id, 'set_in_tracker'] as const] : [])))
  },
  after: async (tx, rows, g) => {
    await tx.named('handover.work_item_history')`
      insert into work_item_events (id, org_id, project_id, item_id, actor_user_id, source, field, old, new, at)
      select n.id, ${tx.orgId}, n.project_id, n.object_id, ${g.actor.userId}::uuid, 'person', 'assignee', to_jsonb(nullif(n.old, '')), to_jsonb(${g.to}::text), ${g.at} from ${historyRows(tx, rows)}`
  },
})

const point = (kind: 'open_point' | 'assumption') =>
  columnKind({
    kind,
    covers: 'open_points.owner_user_id',
    needs: 'role',
    table: (tx) => tx.fragment`open_points`,
    owner: (tx) => tx.fragment`owner_user_id`,
    open: (tx) => tx.fragment`x.state in ('proposed', 'open') and (x.kind = 'assumption') = ${kind === 'assumption'}::boolean`,
    title: (tx) => tx.fragment`x.title`,
    ref: (tx) => tx.fragment`'OP-' || x.number`,
    after: async (tx, rows, g) => {
      await tx.named('handover.open_point_history')`
        insert into open_point_events (id, org_id, project_id, point_id, event, person_id, source, created_by, created_at)
        select n.id, ${tx.orgId}, n.project_id, n.object_id, 'assigned', ${g.to}::uuid, 'person', ${g.actor.userId}::uuid, ${g.at} from ${historyRows(tx, rows)}`
    },
  })

const term = columnKind({
  kind: 'term',
  covers: 'spec_terms.owner_user_id',
  needs: 'role',
  orgWide: 'some',
  table: (tx) => tx.fragment`spec_terms`,
  owner: (tx) => tx.fragment`owner_user_id`,
  open: (tx) => tx.fragment`true`,
  title: (tx) => tx.fragment`x.term`,
  set: (tx, g) => tx.fragment`revision = revision + 1, updated_by = ${g.actor.userId}::uuid, ${stamp(tx, g)}`,
})

/**
 * Who keeps a file of the knowledge base (TRC-5): questions about it go to them. A person's word from now on, whatever its
 * source says. Only the files that whoever gives them on may open are here; the others have no owner then, and their
 * readers see that.
 */
const knowledgeFile = columnKind({
  kind: 'knowledge_file',
  covers: 'knowledge_files.owner_user_id',
  needs: 'role',
  orgWide: 'some',
  table: (tx) => tx.fragment`knowledge_files`,
  owner: (tx) => tx.fragment`owner_user_id`,
  open: (tx) => tx.fragment`x.status <> 'deleted'`,
  title: (tx) => tx.fragment`x.name`,
  set: (tx, g) => tx.fragment`owner_label = null, owner_set_at = ${g.at}::timestamptz, owner_set_by = ${g.actor.userId}::uuid`,
  async fixed(tx, ids, { to }) {
    if (to === null) return NONE
    const opened = await readableKnowledgeFiles(tx, to, ids)
    return new Map(ids.flatMap((id) => (opened.has(id) ? [] : [[id, 'refused' as const]])))
  },
})

const theme = columnKind({
  kind: 'theme',
  covers: 'feedback_themes.assignee_id',
  needs: 'editor',
  table: (tx) => tx.fragment`feedback_themes`,
  owner: (tx) => tx.fragment`assignee_id`,
  open: (tx) => tx.fragment`x.status in ('open', 'planned')`,
  title: (tx) => tx.fragment`x.title`,
  ref: (tx) => tx.fragment`x.number::text`,
})

const testHistory = (table: 'case' | 'bug') => async (tx: OrgTx, rows: readonly Changed[], g: Giving) => {
  const values = tx.fragment`select n.id, ${tx.orgId}, n.project_id, n.object_id, ${g.actor.userId}::uuid, 'person', ${table === 'case' ? 'defaultAssignee' : 'assignee'}, to_jsonb(nullif(n.old, '')), to_jsonb(${g.to}::text), ${g.at} from ${historyRows(tx, rows)}`
  if (table === 'case') await tx.named('handover.test_case_history')`insert into test_case_events (id, org_id, project_id, case_id, actor_user_id, source, field, old, new, at) ${values}`
  else await tx.named('handover.bug_history')`insert into test_bug_events (id, org_id, project_id, bug_id, actor_user_id, source, field, old, new, at) ${values}`
}

const testCase = columnKind({
  kind: 'test_case',
  covers: 'test_cases.default_assignee_id',
  needs: 'editor',
  table: (tx) => tx.fragment`test_cases`,
  owner: (tx) => tx.fragment`default_assignee_id`,
  open: (tx) => tx.fragment`x.deleted_at is null and x.status <> 'deprecated'`,
  title: (tx) => tx.fragment`x.title`,
  ref: (tx) => tx.fragment`'TC-' || x.number`,
  set: versioned,
  after: testHistory('case'),
})

const bug = columnKind({
  kind: 'bug',
  covers: 'test_bugs.assignee_id',
  needs: 'editor',
  table: (tx) => tx.fragment`test_bugs`,
  owner: (tx) => tx.fragment`assignee_id`,
  open: (tx) => tx.fragment`x.deleted_at is null and x.status in ('unresolved', 'planned')`,
  title: (tx) => tx.fragment`x.title`,
  ref: (tx) => tx.fragment`x.number::text`,
  set: versioned,
  after: testHistory('bug'),
})

const testRun = columnKind({
  kind: 'test_run',
  covers: 'test_runs.owner_id',
  needs: 'editor',
  table: (tx) => tx.fragment`test_runs`,
  owner: (tx) => tx.fragment`owner_id`,
  open: (tx) => tx.fragment`x.deleted_at is null and x.status <> 'completed'`,
  title: (tx) => tx.fragment`x.name`,
  set: versioned,
})

/** A test of an open run that this person is to do. */
const testToRun = columnKind({
  kind: 'test_to_run',
  covers: 'test_executions.tester_id',
  needs: 'editor',
  table: (tx) => tx.fragment`test_executions`,
  owner: (tx) => tx.fragment`tester_id`,
  join: (tx) => tx.fragment`join test_runs r on r.org_id = x.org_id and r.id = x.run_id and r.deleted_at is null and r.status <> 'completed'`,
  open: (tx) => tx.fragment`x.result = 'untested'`,
  title: (tx) => tx.fragment`x.case_title`,
  ref: (tx) => tx.fragment`x.run_id::text`,
  set: versioned,
  after: async (tx, rows, g) => {
    await tx.named('handover.test_execution_history')`
      insert into test_execution_events (id, org_id, project_id, run_id, execution_id, actor_user_id, source, field, old, new, at)
      select n.id, ${tx.orgId}, n.project_id, e.run_id, n.object_id, ${g.actor.userId}::uuid, 'person', 'tester', to_jsonb(nullif(n.old, '')), to_jsonb(${g.to}::text), ${g.at}
      from ${historyRows(tx, rows)} join test_executions e on e.org_id = ${tx.orgId} and e.id = n.object_id`
  },
})

const urgentFix = columnKind({
  kind: 'urgent_fix',
  covers: 'urgent_fixes.owner_user_id',
  needs: 'editor',
  table: (tx) => tx.fragment`urgent_fixes`,
  owner: (tx) => tx.fragment`owner_user_id`,
  open: (tx) => tx.fragment`x.state = 'open'`,
  title: (tx) => tx.fragment`left(x.body, 300)`,
  // the new person is reminded from the start
  set: (tx, g) => tx.fragment`owner_reminded_on = null, ${versioned(tx, g)}`,
})

/** A difference between code and documents that is not settled yet (DFT-1). */
const difference = columnKind({
  kind: 'difference',
  covers: 'drift_differences.responsible_user_id',
  needs: 'editor',
  table: (tx) => tx.fragment`drift_differences`,
  owner: (tx) => tx.fragment`responsible_user_id`,
  open: (tx) => tx.fragment`x.state in ('open', 'asked', 'code_wrong', 'text_wrong')`,
  title: (tx) => tx.fragment`x.question`,
  ref: (tx) => tx.fragment`x.number::text`,
  // whoever gets it hears of it by the notice of what was passed on, and the days until others are asked begin again (DFT-5)
  set: (tx, g) => tx.fragment`responsible_why = case when ${g.to}::uuid is null then null else 'person' end, responsible_document_id = null, responsible_at = ${g.at}, responsible_by = ${g.actor.userId}, responsible_words = null,
    told_at = ${g.at}, waits_since = case when before_merge then null else ${g.at}::timestamptz end, ${versioned(tx, g)}`,
})

/** A dropped feature or rule of a parity plan that waits for this person to agree (RPL-1). */
const parityCheck = columnKind({
  kind: 'parity_check',
  covers: 'parity_items.second_id',
  needs: 'editor',
  table: (tx) => tx.fragment`parity_items`,
  owner: (tx) => tx.fragment`second_id`,
  open: (tx) => tx.fragment`x.state = 'open' and x.decision = 'dropped' and cardinality(x.look_again) = 0`,
  // the names of the old side are for people who may read the old project: the parity page asks that, this list does not
  title: (tx) => tx.fragment`null::text`,
  ref: (tx) => tx.fragment`x.plan_id::text`,
  set: versioned,
})

/** Steps of a switch-over plan that this person does (RPL-5), until its real run is done. */
const cutoverStep = columnKind({
  kind: 'cutover_step',
  covers: 'cutover_steps.owner_id',
  needs: 'role',
  table: (tx) => tx.fragment`cutover_steps`,
  owner: (tx) => tx.fragment`owner_id`,
  open: (tx) => tx.fragment`not exists (select 1 from cutover_runs r where r.org_id = x.org_id and r.plan_id = x.plan_id and r.kind = 'real' and r.outcome = 'done')`,
  title: (tx) => tx.fragment`x.name`,
  // a name that was typed stands in the person's place, and never beside them
  set: (tx, g) => tx.fragment`owner_name = null, ${versioned(tx, g)}`,
})

/** Points of closing an old system that this person looks after (RPL-9), until there is a proof. */
const closingPoint = columnKind({
  kind: 'closing_point',
  covers: 'parity_closing_points.owner_id',
  needs: 'role',
  table: (tx) => tx.fragment`parity_closing_points`,
  owner: (tx) => tx.fragment`owner_id`,
  open: (tx) => tx.fragment`x.proof_at is null`,
  title: (tx) => tx.fragment`x.name`,
  set: versioned,
})

/** Plans to retire a feature that wait for this person's approval (IMP-11). */
const featureRetirement = columnKind({
  kind: 'feature_retirement',
  covers: 'feature_retirements.approver_id',
  needs: 'role',
  table: (tx) => tx.fragment`feature_retirements`,
  owner: (tx) => tx.fragment`approver_id`,
  open: (tx) => tx.fragment`x.state = 'waiting' and exists (select 1 from spec_documents f where f.org_id = x.org_id and f.id = x.document_id and f.deleted_at is null)`,
  title: (tx) => tx.fragment`(select f.title from spec_documents f where f.org_id = x.org_id and f.id = x.document_id)`,
  // whoever takes it must be able to answer it: with the right to approve, and not the one who asked
  async fixed(tx, ids, g) {
    if (g.to === null) return NONE
    const plans = await tx.named('handover.retirements')<{ id: string; projectId: string; askedBy: string | null }>`
      select id::text as id, project_id::text as "projectId", asked_by::text as "askedBy" from feature_retirements where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
    const stays = new Map<string, HandoverRefusal>()
    for (const p of plans) {
      const approvers = await approversOf(tx, p.projectId)
      if (!approvers.some((a) => a.userId === g.to) || (p.askedBy === g.to && !(await mayApproveOwn(tx, approvers, g.to)))) stays.set(p.id, 'may_not_approve')
    }
    return stays
  },
  set: versioned,
})

/** Rows of products that become one whose choice this person looks after (RPL-8), until it is carried out in the target. */
const mergeRow = columnKind({
  kind: 'merge_row',
  covers: 'product_merge_rows.owner_id',
  needs: 'role',
  table: (tx) => tx.fragment`product_merge_rows`,
  owner: (tx) => tx.fragment`owner_id`,
  open: (tx) => tx.fragment`x.made_at is null`,
  // as the row is called on its page: by its own name, else as its feature is on the side that it is taken from
  title: (tx) => tx.fragment`coalesce(x.name, (
    select i.old_name from product_merge_features f join parity_items i on i.org_id = f.org_id and i.id = f.item_id where f.org_id = x.org_id and f.row_id = x.id
    order by f.side is not distinct from x.side desc, f.side, i.old_gone is not null, i.position limit 1), '')`,
  set: versioned,
})

/** Rules of a feature that wait for this person's answer (RUL-3). */
const ruleCheck: OwnedKind = (() => {
  const column = columnKind({
    kind: 'rule_check',
    covers: 'rule_checks.expert_user_id',
    needs: 'commenter',
    table: (tx) => tx.fragment`rule_checks`,
    owner: (tx) => tx.fragment`expert_user_id`,
    join: (tx) => tx.fragment`join feature_rules r on r.org_id = x.org_id and r.id = x.rule_id and r.gone_at is null
      join spec_documents d on d.org_id = x.org_id and d.id = x.document_id and d.deleted_at is null and d.kind = 'feature'`,
    open: (tx) => tx.fragment`x.state = 'waiting' and r.confirmed_key is distinct from r.text_key`,
    title: (tx) => tx.fragment`left(r.text, 300)`,
    ref: (tx) => tx.fragment`r.ref`,
  })
  return {
    ...column,
    async give(tx, env, g) {
      const { to } = g
      if (to === null) return column.give(tx, env, g)
      // whoever was asked about the same rule already is asked once
      await lockSending(tx)
      const room = Math.max(0, RULE_CHECK_LIMITS.waitingPerPerson - ((await waitingCounts(tx, [to])).get(to) ?? 0))
      const byProject = new Map<string, string[]>()
      for (const t of g.things.slice(0, room)) byProject.set(t.projectId!, [...(byProject.get(t.projectId!) ?? []), t.id])
      for (const [projectId, checkIds] of byProject) await handOn(tx, projectId, { checkIds }, to, g.actor.userId, g.at)
      return new Map(g.things.slice(room).map((t) => [t.id, 'refused']))
    },
  }
})()

/**
 * The answer to a demand of a tender or contract (DMD-1): one for each project and demand. A list for named people alone
 * (SCP-2) gives its name in place of the words to who is not one of them, and its demands go to its people only.
 */
const demand: OwnedKind = (() => {
  const from = (tx: OrgTx) => tx.fragment`demand_answers x join demands d on d.org_id = x.org_id and d.id = x.demand_id
    join spec_projects p on p.org_id = x.org_id and p.id = x.project_id and p.archived_at is null
    left join demand_lists l on l.org_id = d.org_id and l.id = d.list_id`
  const columns = (tx: OrgTx) => tx.fragment`x.project_id || ':' || x.demand_id as id, x.project_id::text as "projectId",
    case when l.id is null then (select h.name from demand_list_heads(x.project_id) h where h.id = d.list_id) else left(d.body, 300) end as title, case when l.id is not null then d.number end as ref`
  const open = (tx: OrgTx) => tx.fragment`x.state in ('open', 'partly_met') and d.status = 'listed'`
  return {
    kind: 'demand',
    covers: ['demand_answers.owner_user_id'],
    needs: 'role',
    nobody: true,
    async owned(tx, { userId, scope, limit }) {
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, count(*) over ()::int as total from ${from(tx)}
          where x.org_id = ${tx.orgId} and x.owner_user_id = ${userId}::uuid and ${open(tx)} ${scope.projectId ? tx.fragment`and x.project_id = ${scope.projectId}` : tx.fragment``}
          order by x.project_id, x.demand_id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`
        select ${columns(tx)} from ${from(tx)}
        where x.org_id = ${tx.orgId} and x.demand_id = any(${demandIds(rows.map((r) => r.objectId))}::uuid[]) and x.project_id = any(${projectIds(rows.map((r) => r.objectId))}::uuid[])
          and ${open(tx)} and ${unowned(tx, tx.fragment`x.owner_user_id`, { project: tx.fragment`x.project_id`, need: 'role' })}
        order by x.project_id, x.demand_id`
    },
    async give(tx, _env, g) {
      const demands = demandIds(g.things.map((t) => t.id))
      const kept = await tx.named('handover.limited_demands')<{ id: string }>`
        select id from demands where org_id = ${tx.orgId} and id = any(${demands}::uuid[]) and list_id = any ((select hidden_demand_lists_of(${g.to}::uuid))::uuid[])`
      const refused = new Set(kept.map((d) => d.id))
      const things = g.things.filter((t) => !refused.has(t.id.split(':')[1]!))
      await tx.named('handover.give')`
        update demand_answers x set owner_user_id = ${g.to}::uuid, revision = revision + 1, updated_by = ${g.actor.userId}::uuid, ${stamp(tx, g)}
        from unnest(${projectIds(things.map((t) => t.id))}::uuid[], ${demandIds(things.map((t) => t.id))}::uuid[]) as n (project_id, demand_id)
        where x.org_id = ${tx.orgId} and x.project_id = n.project_id and x.demand_id = n.demand_id`
      return refused.size === 0 ? NONE : new Map(g.things.filter((t) => refused.has(t.id.split(':')[1]!)).map((t) => [t.id, 'refused'] as const))
    },
  }
})()
const projectIds = (ids: readonly string[]) => uuidArray(ids.map((id) => id.split(':')[0]!))
const demandIds = (ids: readonly string[]) => uuidArray(ids.map((id) => id.split(':')[1]!))

export const WORK_KINDS: readonly OwnedKind[] = [workItem, point('open_point'), point('assumption'), demand, term, knowledgeFile, theme, bug, testCase, testRun, testToRun, urgentFix, difference, parityCheck, cutoverStep, closingPoint, featureRetirement, mergeRow, ruleCheck]
