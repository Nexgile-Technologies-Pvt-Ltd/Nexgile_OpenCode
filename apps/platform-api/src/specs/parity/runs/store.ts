/**
 * RPL-6: the rows of the compared runs of a parity plan (`parity_runs`, `parity_run_rows`, `parity_run_rules`,
 * `parity_run_groups`, `parity_run_sums`). Everything that writes runs under the lock of the plan's row.
 */
import type { OrgTx } from '@nexgile/db'
import type { RunGroupAgain, RunGroupFacts, RunGroupState, RunPattern, RunRuleWhen, RunSuggestion } from '@nexgile/platform-client'
import { textArray, uuidArray } from '../../work-items/rules.ts'
import type { RunRow } from './read-rows.ts'

export interface RunRecord {
  id: string
  day: string
  cases: number
  equal: number
  rows: number
  expected: number
  known: number
  fresh: number
  digest: string
  by: string | null
  at: Date
  replaced: number
  kept: boolean
}
const RUN = (tx: OrgTx) => tx.fragment`
  r.id, r.day::text as day, r.cases, r.equal_cases as equal, r.row_count as rows, r.expected, r.known, r.fresh, r.digest, r.imported_by as by, r.imported_at as at, r.replaced, r.rows_gone_at is null as kept`

/** The newest first, or the one of a day, with the number of kinds nobody decided on. */
export async function readRuns(tx: OrgTx, planId: string, limit: number, day?: string): Promise<Array<RunRecord & { open: number }>> {
  return tx.named('specs.parity_runs.list')<RunRecord & { open: number }>`
    select ${RUN(tx)}, (select count(*)::int from parity_run_sums s join parity_run_groups g on g.org_id = s.org_id and g.id = s.target_id
      where s.org_id = r.org_id and s.run_id = r.id and s.target = 'group' and s.row_count > 0 and g.state in ('open', 'unknown')) as open
    from parity_runs r where r.org_id = ${tx.orgId} and r.plan_id = ${planId} ${day === undefined ? tx.fragment`` : tx.fragment`and r.day = ${day}::date`} order by r.day desc limit ${limit}`
}
export async function countRuns(tx: OrgTx, planId: string): Promise<number> {
  const [row] = await tx.named('specs.parity_runs.count')<{ n: number }>`select count(*)::int as n from parity_runs where org_id = ${tx.orgId} and plan_id = ${planId}`
  return row!.n
}
/** Runs up to the newest without a new difference: those after the last one that had some. */
export async function readQuiet(tx: OrgTx, planId: string): Promise<{ count: number; since: string | null }> {
  const [row] = await tx.named('specs.parity_runs.quiet')<{ count: number; since: string | null }>`
    select count(*)::int as count, min(day)::text as since from parity_runs where org_id = ${tx.orgId} and plan_id = ${planId}
      and day > coalesce((select max(day) from parity_runs where org_id = ${tx.orgId} and plan_id = ${planId} and fresh > 0), '-infinity'::date)`
  return row!
}
export async function readRun(tx: OrgTx, planId: string, by: { id: string } | { day: string }): Promise<RunRecord | null> {
  const [row] = await tx.named('specs.parity_runs.one')<RunRecord>`
    select ${RUN(tx)} from parity_runs r where r.org_id = ${tx.orgId} and r.plan_id = ${planId} and ${'id' in by ? tx.fragment`r.id = ${by.id}` : tx.fragment`r.day = ${by.day}::date`}`
  return row ?? null
}
export async function insertRun(tx: OrgTx, plan: { id: string; projectId: string }, run: Omit<RunRecord, 'kept'>): Promise<void> {
  await tx.named('specs.parity_runs.insert')`
    insert into parity_runs (id, org_id, project_id, plan_id, day, cases, equal_cases, row_count, expected, known, fresh, digest, imported_by, imported_at, replaced)
    values (${run.id}, ${tx.orgId}, ${plan.projectId}, ${plan.id}, ${run.day}::date, ${run.cases}, ${run.equal}, ${run.rows}, ${run.expected}, ${run.known}, ${run.fresh}, ${run.digest}, ${run.by}, ${run.at}, ${run.replaced})`
}
export async function deleteRunRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.parity_runs.delete')`delete from parity_runs where org_id = ${tx.orgId} and id = ${id}`
}

export interface SortedRow extends RunRow {
  ruleId: string | null
  groupId: string | null
}
const ROWS_AT_ONCE = 5_000
export async function insertRows(tx: OrgTx, runId: string, rows: readonly SortedRow[]): Promise<void> {
  for (let from = 0; from < rows.length; from += ROWS_AT_ONCE) {
    const v = rows.slice(from, from + ROWS_AT_ONCE).map((r, i) => ({ n: from + i + 1, c: r.case, f: r.field, o: r.old, w: r.new, g: r.group, r: r.ruleId, k: r.groupId }))
    await tx.named('specs.parity_runs.rows_insert')`
      insert into parity_run_rows (org_id, run_id, n, case_key, field, old_value, new_value, group_name, rule_id, group_id)
      select ${tx.orgId}, ${runId}, x.n, x.c, x.f, x.o, x.w, x.g, x.r, x.k from jsonb_to_recordset((${{ v }}::jsonb) -> 'v') as x (n integer, c text, f text, o text, w text, g text, r uuid, k uuid)`
  }
}
export interface StoredRow {
  n: number
  case: string
  field: string
  old: string | null
  new: string | null
  group: string | null
}
export type RunValues = Pick<StoredRow, 'old' | 'new'>
const ROW = (tx: OrgTx) => tx.fragment`n, case_key as case, field, old_value as old, new_value as new, group_name as group`
/** Rows of a run after `after`; `of`: only those under this rule or in this group, one too many to see whether there are more. */
export async function readRows(tx: OrgTx, runId: string, of: string | undefined, after: number, limit: number): Promise<StoredRow[]> {
  return tx.named('specs.parity_runs.rows')<StoredRow>`
    select ${ROW(tx)} from parity_run_rows where org_id = ${tx.orgId} and run_id = ${runId} and n > ${after}
      ${of === undefined ? tx.fragment`` : tx.fragment`and (rule_id = ${of} or (rule_id is null and group_id = ${of}))`} order by n limit ${limit}`
}
/** The rows of these kinds in a run that no rule covers. */
export async function rowsOfGroups(tx: OrgTx, runId: string, groupIds: readonly string[]): Promise<Array<StoredRow & { groupId: string }>> {
  if (groupIds.length === 0) return []
  return tx.named('specs.parity_runs.group_rows')<StoredRow & { groupId: string }>`
    select ${ROW(tx)}, group_id as "groupId" from parity_run_rows where org_id = ${tx.orgId} and run_id = ${runId} and rule_id is null and group_id = any(${uuidArray(groupIds)}::uuid[]) order by n`
}
/** The first `each` pairs of values of these kinds in the run they were in last, without the case. */
export async function valueExamples(tx: OrgTx, groups: ReadonlyArray<Pick<GroupRow, 'id' | 'runId'>>, each: number): Promise<Map<string, RunValues[]>> {
  const inRuns = groups.filter((g) => g.runId !== null)
  if (inRuns.length === 0) return new Map()
  const rows = await tx.named('specs.parity_runs.examples')<RunValues & { id: string }>`
    select id, old, new from (
      select w.group_id as id, w.old_value as old, w.new_value as new, w.n, row_number() over (partition by w.group_id order by w.n) as k
      from unnest(${uuidArray(inRuns.map((g) => g.id))}::uuid[], ${uuidArray(inRuns.map((g) => g.runId!))}::uuid[]) as g (id, run_id)
      join parity_run_rows w on w.org_id = ${tx.orgId} and w.run_id = g.run_id and w.group_id = g.id and w.rule_id is null) x
    where k <= ${each} order by n`
  return Map.groupBy(rows, (r) => r.id) as Map<string, RunValues[]>
}
export async function putUnderRule(tx: OrgTx, runId: string, ns: readonly number[], ruleId: string): Promise<void> {
  if (ns.length === 0) return
  await tx.named('specs.parity_runs.rows_rule')`update parity_run_rows set rule_id = ${ruleId} where org_id = ${tx.orgId} and run_id = ${runId} and n = any(${`{${ns.join(',')}}`}::integer[])`
}

/** Takes a rule off the rows that a decision put under it: they are in their kinds again. Answers these runs and kinds. */
export async function rowsBack(tx: OrgTx, rule: { id: string; at: Date }): Promise<Array<{ runId: string; groupId: string }>> {
  return tx.named('specs.parity_runs.rows_back')<{ runId: string; groupId: string }>`
    with back as (
      update parity_run_rows w set rule_id = null
      from parity_run_sums s join parity_runs r on r.org_id = s.org_id and r.id = s.run_id
      where s.org_id = ${tx.orgId} and s.target_id = ${rule.id} and r.imported_at <= ${rule.at}
        and w.org_id = s.org_id and w.run_id = s.run_id and w.rule_id = ${rule.id} and w.group_id is not null
      returning w.run_id, w.group_id)
    select distinct run_id as "runId", group_id as "groupId" from back`
}

export interface RuleRow {
  id: string
  version: number
  field: string
  when: RunRuleWhen
  groups: string[] | null
  reason: string
  itemId: string | null
  until: string | null
  by: string | null
  at: Date
}
/** The rules that were not deleted, the oldest first: that is the order they are asked in. */
export async function readRules(tx: OrgTx, planId: string): Promise<RuleRow[]> {
  return tx.named('specs.parity_runs.rules')<RuleRow>`
    select id, version, field, condition as "when", groups, reason, item_id as "itemId", until::text as until, created_by as by, created_at as at
    from parity_run_rules where org_id = ${tx.orgId} and plan_id = ${planId} and deleted_at is null order by created_at, id`
}
const names = (list: readonly string[] | null) => (list === null ? null : { v: list })
export async function insertRule(tx: OrgTx, plan: { id: string; projectId: string }, rule: RuleRow): Promise<void> {
  await tx.named('specs.parity_runs.rule_insert')`
    insert into parity_run_rules (id, org_id, project_id, plan_id, version, field, condition, groups, reason, item_id, until, created_by, created_at, updated_at)
    values (${rule.id}, ${tx.orgId}, ${plan.projectId}, ${plan.id}, ${rule.version}, ${rule.field}, ${rule.when}::jsonb, ${GROUPS(tx, rule.groups)}, ${rule.reason}, ${rule.itemId}::uuid, ${rule.until}::date, ${rule.by}, ${rule.at}, ${rule.at})`
}
/** A text[] out of a JSON list, so that no name needs quoting here. */
const GROUPS = (tx: OrgTx, list: readonly string[] | null) => (list === null ? tx.fragment`null` : tx.fragment`array(select jsonb_array_elements_text((${names(list)}::jsonb) -> 'v'))`)
export async function writeRule(tx: OrgTx, rule: RuleRow, at: Date): Promise<void> {
  await tx.named('specs.parity_runs.rule_write')`
    update parity_run_rules set version = ${rule.version}, condition = ${rule.when}::jsonb, groups = ${GROUPS(tx, rule.groups)}, reason = ${rule.reason}, item_id = ${rule.itemId}::uuid, until = ${rule.until}::date, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${rule.id}`
}
export async function deleteRuleRow(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('specs.parity_runs.rule_delete')`update parity_run_rules set deleted_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

export interface GroupRow {
  id: string
  version: number
  field: string
  pattern: RunPattern
  state: RunGroupState
  again: RunGroupAgain | null
  note: string | null
  ruleId: string | null
  bug: { id: string; number: number; resolved: boolean } | null
  point: { id: string; number: number; stays: boolean } | null
  by: string | null
  at: Date | null
  suggestion: RunSuggestion | null
  firstDay: string
  lastDay: string
  /** The last run it was in, with its numbers there. No facts when all its differences of that run are under a rule. */
  runId: string | null
  rows: number
  cases: number
  facts: RunGroupFacts | null
}
/** A bug that is closed, whatever the reason; one that was deleted is no bug. */
const BUG = (tx: OrgTx) => tx.fragment`case when b.id is null then null else jsonb_build_object('id', b.id, 'number', b.number, 'resolved', b.status in ('resolved', 'declined')) end as bug`
const BUG_ROW = (tx: OrgTx) => tx.fragment`left join test_bugs b on b.org_id = g.org_id and b.id = g.bug_id and b.deleted_at is null`
/** The open point about the old system's rule (../../open-points/behaviour.ts). `stays`: people decided that the rule is right. */
const POINT = (tx: OrgTx) => tx.fragment`case when p.id is null then null else jsonb_build_object('id', p.id, 'number', p.number, 'stays', p.state = 'decided' and p.verdict is not distinct from 'keep') end as point`
const POINT_ROW = (tx: OrgTx) => tx.fragment`left join open_points p on p.org_id = g.org_id and p.id = g.point_id`
const GROUP = (tx: OrgTx) => tx.fragment`
  g.id, g.version, g.field, g.pattern, g.state, g.again, g.note, g.rule_id as "ruleId", g.decided_by as by, g.decided_at as at, g.suggestion, g.first_day::text as "firstDay", g.last_day::text as "lastDay",
  s.run_id as "runId", coalesce(s.row_count, 0) as rows, coalesce(s.cases, 0) as cases, nullif(s.facts, '{}') as facts, ${BUG(tx)}, ${POINT(tx)}
  from parity_run_groups g
  left join parity_runs r on r.org_id = g.org_id and r.plan_id = g.plan_id and r.day = g.last_day
  left join parity_run_sums s on s.org_id = g.org_id and s.run_id = r.id and s.target_id = g.id
  ${BUG_ROW(tx)}
  ${POINT_ROW(tx)}`
/** The kinds in one of these states, the most differences first, with how many there are; `field`: only those of one field. */
export async function readGroups(tx: OrgTx, planId: string, states: readonly RunGroupState[], limit: number, field?: string): Promise<{ list: GroupRow[]; total: number }> {
  const rows = await tx.named('specs.parity_runs.groups')<GroupRow & { total: number }>`
    select count(*) over ()::int as total, ${GROUP(tx)}
    where g.org_id = ${tx.orgId} and g.plan_id = ${planId} and g.state = any(${textArray(states)}::text[]) ${field === undefined ? tx.fragment`` : tx.fragment`and g.field = ${field}`} order by coalesce(s.row_count, 0) desc, g.created_at, g.id limit ${limit}`
  return { list: rows, total: rows[0]?.total ?? 0 }
}
/** These kinds, or all of a field that nobody decided on. */
export async function groupsBy(tx: OrgTx, planId: string, by: { ids: readonly string[] } | { openOf: string }): Promise<GroupRow[]> {
  return tx.named('specs.parity_runs.groups_by')<GroupRow>`
    select ${GROUP(tx)} where g.org_id = ${tx.orgId} and g.plan_id = ${planId}
      and ${'ids' in by ? tx.fragment`g.id = any(${uuidArray(by.ids)}::uuid[])` : tx.fragment`g.field = ${by.openOf} and g.state in ('open', 'unknown')`} order by g.created_at, g.id`
}
/** Whether a difference of one of the project's plans waits for a decision. */
export async function hasOpenDifferences(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.parity_runs.any_open')<{ one: number }>`select 1 as one from parity_run_groups where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('open', 'unknown') limit 1`
  return rows.length > 0
}
/** What an import asks about the kinds the plan knows. */
export type KnownGroup = Pick<GroupRow, 'id' | 'field' | 'pattern' | 'state' | 'bug' | 'point'>
export async function knownGroups(tx: OrgTx, planId: string): Promise<KnownGroup[]> {
  return tx.named('specs.parity_runs.groups_known')<KnownGroup>`select g.id, g.field, g.pattern, g.state, ${BUG(tx)}, ${POINT(tx)} from parity_run_groups g ${BUG_ROW(tx)} ${POINT_ROW(tx)} where g.org_id = ${tx.orgId} and g.plan_id = ${planId}`
}
export interface NewGroup {
  id: string
  field: string
  pattern: RunPattern
  key: string
}
export async function insertGroups(tx: OrgTx, plan: { id: string; projectId: string }, groups: readonly NewGroup[], day: string, at: Date): Promise<void> {
  if (groups.length === 0) return
  await tx.named('specs.parity_runs.groups_insert')`
    insert into parity_run_groups (id, org_id, project_id, plan_id, field, pattern, key, first_day, last_day, created_at, updated_at)
    select x.id, ${tx.orgId}, ${plan.projectId}, ${plan.id}, x.field, x.pattern, x.key, ${day}::date, ${day}::date, ${at}, ${at}
    from jsonb_to_recordset((${{ v: groups }}::jsonb) -> 'v') as x (id uuid, field text, pattern jsonb, key text)`
}
/** The kinds that were in a run again, and those that need a decision once more. */
export async function seenAgain(tx: OrgTx, ids: readonly string[], day: string, reopened: ReadonlyArray<{ id: string; again: RunGroupAgain }>, at: Date): Promise<void> {
  if (ids.length > 0) {
    await tx.named('specs.parity_runs.groups_seen')`
      update parity_run_groups set first_day = least(first_day, ${day}::date), last_day = greatest(last_day, ${day}::date), updated_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  }
  if (reopened.length > 0) {
    await tx.named('specs.parity_runs.groups_again')`
      update parity_run_groups g set state = 'open', again = x.again, version = g.version + 1, rule_id = null, updated_at = ${at}
      from jsonb_to_recordset((${{ v: reopened }}::jsonb) -> 'v') as x (id uuid, again text) where g.org_id = ${tx.orgId} and g.id = x.id`
  }
}
export interface Decision {
  state: RunGroupState
  note: string | null
  ruleId: string | null
  bugId: string | null
  pointId?: string | null
  by: string | null
}
export async function writeDecision(tx: OrgTx, ids: readonly string[], d: Decision, at: Date): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.parity_runs.decide')`
    update parity_run_groups set state = ${d.state}, again = null, note = ${d.note}, rule_id = ${d.ruleId}::uuid, bug_id = ${d.bugId}::uuid, point_id = ${d.pointId ?? null}::uuid, decided_by = ${d.by}::uuid, decided_at = ${d.state === 'open' ? null : at}::timestamptz,
      suggestion = ${d.state === 'open' ? tx.fragment`suggestion` : tx.fragment`null`}, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
}
export async function writeSuggestions(tx: OrgTx, list: ReadonlyArray<{ id: string; suggestion: RunSuggestion }>, at: Date): Promise<void> {
  if (list.length === 0) return
  await tx.named('specs.parity_runs.suggest')`
    update parity_run_groups g set suggestion = x.suggestion, updated_at = ${at} from jsonb_to_recordset((${{ v: list }}::jsonb) -> 'v') as x (id uuid, suggestion jsonb) where g.org_id = ${tx.orgId} and g.id = x.id`
}
/**
 * After a run was deleted: kinds nobody decided on that no run has any more go, the others get the days of the runs that
 * are left. One that was open again only because of that run has nothing left to decide: it is under its rule as before.
 */
export async function tidyGroups(tx: OrgTx, planId: string, ids: readonly string[], at: Date): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.parity_runs.groups_gone')`
    delete from parity_run_groups g where g.org_id = ${tx.orgId} and g.plan_id = ${planId} and g.id = any(${uuidArray(ids)}::uuid[]) and g.state in ('open', 'unknown') and g.decided_at is null
      and not exists (select 1 from parity_run_sums s where s.org_id = g.org_id and s.target_id = g.id)`
  await tx.named('specs.parity_runs.groups_days')`
    update parity_run_groups g set first_day = x.first, last_day = x.last, updated_at = ${at}
    from (select s.target_id as id, min(r.day) as first, max(r.day) as last from parity_run_sums s join parity_runs r on r.org_id = s.org_id and r.id = s.run_id
      where s.org_id = ${tx.orgId} and s.target_id = any(${uuidArray(ids)}::uuid[]) group by s.target_id) x
    where g.org_id = ${tx.orgId} and g.id = x.id`
  await tx.named('specs.parity_runs.groups_under_again')`
    with waiting as (
      select g.id from parity_run_groups g where g.org_id = ${tx.orgId} and g.plan_id = ${planId} and g.id = any(${uuidArray(ids)}::uuid[]) and g.state = 'open' and g.again = 'rule_over'
        and not exists (select 1 from parity_run_sums s where s.org_id = g.org_id and s.target_id = g.id and s.row_count > 0)),
    under as (
      select distinct on (w.group_id) w.group_id as id, w.rule_id as rule from waiting g
      join parity_run_sums s on s.org_id = ${tx.orgId} and s.target_id = g.id
      join parity_run_rows w on w.org_id = s.org_id and w.run_id = s.run_id and w.group_id = g.id
      join parity_run_rules r on r.org_id = w.org_id and r.id = w.rule_id and r.deleted_at is null
      order by w.group_id, r.created_at desc)
    update parity_run_groups g set state = 'expected', again = null, rule_id = u.rule, version = g.version + 1, updated_at = ${at} from under u where g.org_id = ${tx.orgId} and g.id = u.id`
}

export interface SumRow {
  id: string
  target: 'rule' | 'group'
  rows: number
  cases: number
  facts: RunGroupFacts | null
}
export async function insertSums(tx: OrgTx, runId: string, sums: readonly SumRow[]): Promise<void> {
  if (sums.length === 0) return
  await tx.named('specs.parity_runs.sums_insert')`
    insert into parity_run_sums (org_id, run_id, target_id, target, row_count, cases, facts)
    select ${tx.orgId}, ${runId}, x.id, x.target, x.rows, x.cases, coalesce(x.facts, '{}') from jsonb_to_recordset((${{ v: sums }}::jsonb) -> 'v') as x (id uuid, target text, rows integer, cases integer, facts jsonb)
    on conflict (org_id, run_id, target_id) do update set row_count = excluded.row_count, cases = excluded.cases, facts = excluded.facts`
}
/** How many differences and cases are under a rule in a run now. */
export async function sumRule(tx: OrgTx, runId: string, ruleId: string): Promise<void> {
  await tx.named('specs.parity_runs.sum_rule')`
    insert into parity_run_sums (org_id, run_id, target_id, target, row_count, cases)
    select ${tx.orgId}, ${runId}, ${ruleId}, 'rule', count(*)::int, count(distinct case_key)::int from parity_run_rows where org_id = ${tx.orgId} and run_id = ${runId} and rule_id = ${ruleId}
    on conflict (org_id, run_id, target_id) do update set row_count = excluded.row_count, cases = excluded.cases`
}
/** The kinds of differences a run had. */
export async function groupsOfRun(tx: OrgTx, runId: string): Promise<string[]> {
  const rows = await tx.named('specs.parity_runs.run_groups')<{ id: string }>`select target_id as id from parity_run_sums where org_id = ${tx.orgId} and run_id = ${runId} and target = 'group'`
  return rows.map((r) => r.id)
}
/** How many differences of a run are under each rule. */
export async function ruleSums(tx: OrgTx, runId: string): Promise<Map<string, number>> {
  const rows = await tx.named('specs.parity_runs.rule_sums')<{ id: string; rows: number }>`select target_id as id, row_count as rows from parity_run_sums where org_id = ${tx.orgId} and run_id = ${runId} and target = 'rule'`
  return new Map(rows.map((r) => [r.id, r.rows]))
}

export async function readGoal(tx: OrgTx, planId: string): Promise<number> {
  const [row] = await tx.named('specs.parity_runs.goal')<{ goal: number }>`select quiet_goal as goal from parity_plans where org_id = ${tx.orgId} and id = ${planId}`
  return row?.goal ?? 10
}
export async function writeGoal(tx: OrgTx, planId: string, goal: number): Promise<void> {
  await tx.named('specs.parity_runs.goal_write')`update parity_plans set quiet_goal = ${goal} where org_id = ${tx.orgId} and id = ${planId}`
}
/** An open point about a rule that looks wrong, of a project, by its number; null when there is none or it was put aside. */
export async function pointNumbered(tx: OrgTx, projectId: string, number: number): Promise<{ id: string; stays: boolean } | null> {
  const [row] = await tx.named('specs.parity_runs.point')<{ id: string; stays: boolean }>`
    select id, state = 'decided' and verdict is not distinct from 'keep' as stays from open_points
    where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${number} and kind = 'behaviour' and state <> 'dismissed'`
  return row ?? null
}
/** A bug of the project by its number; null when there is none. */
export async function bugNumbered(tx: OrgTx, projectId: string, number: number): Promise<{ id: string; number: number; resolved: boolean } | null> {
  const [row] = await tx.named('specs.parity_runs.bug')<{ id: string; number: number; resolved: boolean }>`
    select id, number, status in ('resolved', 'declined') as resolved from test_bugs where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${number} and deleted_at is null`
  return row ?? null
}
/** The names of these items as the plan shows them, a rule with the key it has in its feature; one it does not have is left out. */
export async function itemNames(tx: OrgTx, planId: string, ids: readonly string[]): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.parity_runs.items')<{ id: string; name: string | null }>`
    select i.id, coalesce(
      i.old_name || coalesce(': ' || i.old_ref, ''),
      (select t.name || case when i.level = 'rule' then coalesce(': ' || t.ref, '') else '' end from parity_targets t where t.org_id = i.org_id and t.item_id = i.id order by t.id limit 1)) as name
    from parity_items i where i.org_id = ${tx.orgId} and i.plan_id = ${planId} and i.id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.name]))
}
/** The kinds that a rule made expected ones. */
export async function groupsUnder(tx: OrgTx, ruleId: string): Promise<string[]> {
  const rows = await tx.named('specs.parity_runs.groups_under')<{ id: string }>`select id from parity_run_groups where org_id = ${tx.orgId} and rule_id = ${ruleId} and state = 'expected'`
  return rows.map((r) => r.id)
}
