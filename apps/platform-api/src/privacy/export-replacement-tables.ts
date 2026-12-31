/**
 * Old systems and what replaces them, and features in the code, in an organisation's export (QAL-4, #2107): the old and the new
 * system compared, the switch between them and the closing of the old one, what a recovery run read and proposed, the rules of
 * features with who confirmed them, where a feature is live, which are retired, and the same feature in several projects or in a
 * fork. Each is `tables/<table>.jsonl` like the other table files (export-tables.ts, which takes them in).
 *
 * Why a table or a column of these is not here stands in the last column of docs/privacy/data-inventory.md.
 *
 * KNW-3: a page of rows runs as the person who asked. The database hides the projects of private areas from them, and each query
 * below asks for the project that its row is about.
 * Rows with a large object in them (a whole plan, the files of a feature) come in smaller pages: `pageRows`.
 */
import type { OrgTx } from '@nexgile/db'
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>
type Fragment = ReturnType<OrgTx['fragment']>

const afterKey = (after: Row | null, key = 'id') => (after ? (after[key] as string | number) : null)

/** SQL: whether the person may open the project of every feature that the comparison `id` is about. */
const ofOpenComparison = (tx: OrgTx, id: Fragment): Fragment => tx.fragment`not exists (
            select 1 from feature_comparison_features cf where cf.org_id = t.org_id and cf.comparison_id = ${id} and not exists (
              select 1 from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id where d.org_id = cf.org_id and d.id = cf.document_id))`

/** Written as `tables/<table>.jsonl`, in this order. */
export const REPLACEMENT_TABLE_FILES: Record<string, TableFile> = {
  // Old and new compared (RPL-1 to RPL-3): the plan, each feature and rule of the old system with what people decided on it, and the steps between
  parity_plans: {
    columns: [
      'id', 'org_id', 'project_id', 'name', 'new_feature_id', 'new_feature_title', 'old_project_id', 'old_project_name', 'old_feature_id',
      'old_feature_title', 'version', 'created_by', 'created_at', 'updated_at', 'quiet_goal',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_plans')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.new_feature_id, t.new_feature_title, t.old_project_id, t.old_project_name, t.old_feature_id,
        t.old_feature_title, t.version, t.created_by, t.created_at, t.updated_at, t.quiet_goal
        from parity_plans t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_items: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'level', 'parent_id', 'position', 'depth', 'old_feature_id', 'old_rule_id', 'old_name', 'old_ref',
      'old_text', 'old_gone', 'old_gone_at', 'late', 'state', 'decision', 'reason', 'decided_by', 'decided_at', 'second_id', 'agreed_by',
      'agreed_at', 'judged', 'look_again', 'look_again_at', 'test_case_id', 'old_execution_id', 'new_execution_id', 'version', 'created_at',
      'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_items')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.level, t.parent_id, t.position, t.depth, t.old_feature_id, t.old_rule_id, t.old_name,
        t.old_ref, t.old_text, t.old_gone, t.old_gone_at, t.late, t.state, t.decision, t.reason, t.decided_by, t.decided_at, t.second_id,
        t.agreed_by, t.agreed_at, t.judged, to_json(t.look_again) as look_again, t.look_again_at, t.test_case_id, t.old_execution_id,
        t.new_execution_id, t.version, t.created_at, t.updated_at
        from parity_items t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_targets: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'item_id', 'feature_id', 'rule_id', 'name', 'ref', 'text', 'gone', 'gone_at', 'created_by',
      'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_targets')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.item_id, t.feature_id, t.rule_id, t.name, t.ref, t.text, t.gone, t.gone_at, t.created_by,
        t.created_at
        from parity_targets t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_events: {
    columns: ['id', 'org_id', 'project_id', 'plan_id', 'item_id', 'batch_id', 'kind', 'actor_user_id', 'data', 'at'],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_events')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.item_id, t.batch_id, t.kind, t.actor_user_id, t.data, t.at
        from parity_events t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_proposals: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'item_id', 'state', 'features', 'rules', 'note', 'created_by', 'created_at', 'answered_by',
      'answered_at',
    ],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_proposals')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.item_id, t.state, t.features, t.rules, t.note, t.created_by, t.created_at, t.answered_by,
        t.answered_at
        from parity_proposals t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_steps: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'position', 'name', 'planned_on', 'done_on', 'entry', 'exit', 'way_back', 'features', 'records',
      'spec_id', 'version', 'created_by', 'created_at', 'updated_at', 'places', 'places_answer',
    ],
    pageRows: 10,
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_steps')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.position, t.name, t.planned_on::text as planned_on, t.done_on::text as done_on, t.entry,
        t.exit, t.way_back, t.features, t.records, t.spec_id, t.version, t.created_by, t.created_at, t.updated_at, to_json(t.places) as places,
        t.places_answer
        from parity_steps t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_records: {
    columns: ['id', 'org_id', 'project_id', 'plan_id', 'position', 'name', 'features', 'version', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_records')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.position, t.name, to_json(t.features) as features, t.version, t.created_by, t.created_at,
        t.updated_at
        from parity_records t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // The days on which both systems got the same input (RPL-6). The differences of a day go after a while, and its sums stay
  parity_runs: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'day', 'cases', 'equal_cases', 'row_count', 'expected', 'known', 'fresh', 'imported_by',
      'imported_at', 'replaced', 'rows_gone_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_runs')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.day::text as day, t.cases, t.equal_cases, t.row_count, t.expected, t.known, t.fresh,
        t.imported_by, t.imported_at, t.replaced, t.rows_gone_at
        from parity_runs t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_run_rows: {
    columns: ['org_id', 'run_id', 'n', 'case_key', 'field', 'old_value', 'new_value', 'group_name', 'rule_id', 'group_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_run_rows')<Row>`
        select t.org_id, t.run_id, t.n, t.case_key, t.field, t.old_value, t.new_value, t.group_name, t.rule_id, t.group_id
        from parity_run_rows t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from parity_runs r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.run_id)
          and (${afterKey(after, 'run_id')}::uuid is null or (t.run_id, t.n) > (${afterKey(after, 'run_id')}::uuid, ${afterKey(after, 'n')}::int))
        order by t.run_id, t.n limit ${limit}`,
  },
  parity_run_rules: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'version', 'field', 'condition', 'groups', 'reason', 'item_id', 'until', 'created_by', 'created_at',
      'updated_at', 'deleted_at',
    ],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_run_rules')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.version, t.field, t.condition, to_json(t.groups) as groups, t.reason, t.item_id,
        t.until::text as until, t.created_by, t.created_at, t.updated_at, t.deleted_at
        from parity_run_rules t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_run_groups: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'version', 'field', 'pattern', 'state', 'again', 'note', 'rule_id', 'bug_id', 'point_id',
      'decided_by', 'decided_at', 'suggestion', 'first_day', 'last_day', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_run_groups')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.version, t.field, t.pattern, t.state, t.again, t.note, t.rule_id, t.bug_id, t.point_id,
        t.decided_by, t.decided_at, t.suggestion, t.first_day::text as first_day, t.last_day::text as last_day, t.created_at, t.updated_at
        from parity_run_groups t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_run_sums: {
    columns: ['org_id', 'run_id', 'target_id', 'target', 'row_count', 'cases', 'facts'],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_run_sums')<Row>`
        select t.org_id, t.run_id, t.target_id, t.target, t.row_count, t.cases, t.facts
        from parity_run_sums t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from parity_runs r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.run_id)
          and (${afterKey(after, 'run_id')}::uuid is null or (t.run_id, t.target_id) > (${afterKey(after, 'run_id')}::uuid, ${afterKey(after, 'target_id')}::uuid))
        order by t.run_id, t.target_id limit ${limit}`,
  },
  // Closing the old system (RPL-9)
  parity_closings: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'read_only_project_id', 'version', 'switched_off_on', 'closed_at', 'closed_by', 'open_reason',
      'proposal', 'created_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_closings')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.read_only_project_id, t.version, t.switched_off_on::text as switched_off_on, t.closed_at,
        t.closed_by, t.open_reason, t.proposal, t.created_by, t.created_at, t.updated_at
        from parity_closings t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_closing_points: {
    columns: [
      'id', 'org_id', 'project_id', 'closing_id', 'version', 'kind', 'made_by', 'name', 'note', 'unknown', 'details', 'sources', 'owner_id',
      'item_id', 'proof_kind', 'proof', 'proof_by', 'proof_at', 'second_by', 'second_at', 'created_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_closing_points')<Row>`
        select t.id, t.org_id, t.project_id, t.closing_id, t.version, t.kind, t.made_by, t.name, t.note, t.unknown, t.details, t.sources, t.owner_id,
        t.item_id, t.proof_kind, t.proof, t.proof_by, t.proof_at, t.second_by, t.second_at, t.created_by, t.created_at, t.updated_at
        from parity_closing_points t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_closing_dates: {
    columns: [
      'id', 'org_id', 'project_id', 'closing_id', 'point_id', 'version', 'kind', 'made_by', 'name', 'due_on', 'every_years', 'role', 'told_on',
      'done_on', 'created_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_closing_dates')<Row>`
        select t.id, t.org_id, t.project_id, t.closing_id, t.point_id, t.version, t.kind, t.made_by, t.name, t.due_on::text as due_on, t.every_years,
        t.role, t.told_on::text as told_on, t.done_on::text as done_on, t.created_by, t.created_at, t.updated_at
        from parity_closing_dates t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  parity_closing_checks: {
    columns: ['id', 'org_id', 'project_id', 'date_id', 'due_on', 'worked', 'note', 'done_by', 'done_at', 'second_by', 'second_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_parity_closing_checks')<Row>`
        select t.id, t.org_id, t.project_id, t.date_id, t.due_on::text as due_on, t.worked, t.note, t.done_by, t.done_at, t.second_by, t.second_at
        from parity_closing_checks t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // The switch from the old system to the new one (RPL-5)
  cutover_plans: {
    columns: [
      'id', 'org_id', 'project_id', 'parity_plan_id', 'name', 'time_zone', 'starts_at', 'ends_at', 'contacts', 'proposal', 'version', 'created_by',
      'created_at', 'updated_at',
    ],
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_cutover_plans')<Row>`
        select t.id, t.org_id, t.project_id, t.parity_plan_id, t.name, t.time_zone, t.starts_at, t.ends_at, t.contacts, t.proposal, t.version,
        t.created_by, t.created_at, t.updated_at
        from cutover_plans t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  cutover_steps: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'position', 'kind', 'name', 'owner_id', 'owner_name', 'deputy_id', 'deputy_name', 'starts_at',
      'minutes', 'waits_for', 'check_text', 'undo_text', 'conditions', 'version', 'created_by', 'created_at', 'updated_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_cutover_steps')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.position, t.kind, t.name, t.owner_id, t.owner_name, t.deputy_id, t.deputy_name,
        t.starts_at, t.minutes, to_json(t.waits_for) as waits_for, t.check_text, t.undo_text, t.conditions, t.version, t.created_by, t.created_at,
        t.updated_at
        from cutover_steps t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  cutover_runs: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'kind', 'plan', 'started_by', 'started_at', 'ended_at', 'outcome', 'late_minutes', 'document_id',
    ],
    pageRows: 10,
    page: (tx, after, limit) => tx.named('privacy.export_t_cutover_runs')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.kind, t.plan, t.started_by, t.started_at, t.ended_at, t.outcome, t.late_minutes,
        t.document_id
        from cutover_runs t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  cutover_entries: {
    columns: ['org_id', 'run_id', 'n', 'at', 'by_user', 'kind', 'step_id', 'condition', 'body', 'open_steps'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cutover_entries')<Row>`
        select t.org_id, t.run_id, t.n, t.at, t.by_user, t.kind, t.step_id, t.condition, t.body, to_json(t.open_steps) as open_steps
        from cutover_entries t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from cutover_runs r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.run_id)
          and (${afterKey(after, 'run_id')}::uuid is null or (t.run_id, t.n) > (${afterKey(after, 'run_id')}::uuid, ${afterKey(after, 'n')}::int))
        order by t.run_id, t.n limit ${limit}`,
  },
  // What a long recovery run read, what people left out of it and why, and what it proposed (RPO-7)
  recovery_runs: {
    columns: [
      'id', 'org_id', 'project_id', 'state', 'files_per_area', 'with_covered', 'with_tests', 'repository_ids', 'repositories', 'budget_usd',
      'spent_usd', 'created_by', 'started_by', 'created_at', 'planned_at', 'started_at', 'ended_at', 'with_unused', 'kind', 'area_max_usd', 'tree',
      'model_word', 'with_sources', 'map', 'way', 'read_at', 'models', 'may_be_weaker', 'left_out',
    ],
    pageRows: 10,
    page: (tx, after, limit) => tx.named('privacy.export_t_recovery_runs')<Row>`
        select t.id, t.org_id, t.project_id, t.state, t.files_per_area, t.with_covered, t.with_tests, to_json(t.repository_ids) as repository_ids,
        t.repositories, t.budget_usd, t.spent_usd, t.created_by, t.started_by, t.created_at, t.planned_at, t.started_at, t.ended_at, t.with_unused,
        t.kind, t.area_max_usd, t.tree, t.model_word, t.with_sources, t.map, t.way, t.read_at, t.models, t.may_be_weaker, t.left_out
        from recovery_runs t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  recovery_areas: {
    columns: [
      'id', 'org_id', 'project_id', 'run_id', 'position', 'repository_id', 'repository_name', 'name', 'paths', 'files', 'state', 'reason',
      'commit_sha', 'cost_usd', 'documents', 'changed_files', 'started_at', 'finished_at', 'created_at', 'questions', 'branch', 'page', 'page_name', 'suggested',
      'max_cost_usd',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_recovery_areas')<Row>`
        select t.id, t.org_id, t.project_id, t.run_id, t.position, t.repository_id, t.repository_name, t.name, t.paths, t.files, t.state, t.reason,
        t.commit_sha, t.cost_usd, t.documents, t.changed_files, t.started_at, t.finished_at, t.created_at, t.questions, t.branch, t.page, t.page_name,
        t.suggested, t.max_cost_usd
        from recovery_areas t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // WHL-2: the tree of features that people changed and approved, and what they asked the agent for; not of a page that is closed to who asks
  recovery_features: {
    columns: [
      'id', 'org_id', 'project_id', 'run_id', 'parent_id', 'position', 'code', 'name', 'sentence', 'places', 'sources', 'differences', 'files',
      'requirements', 'state', 'reason', 'document_id', 'approved_at', 'created_at', 'page_name',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_recovery_features')<Row>`
        select t.id, t.org_id, t.project_id, t.run_id, t.parent_id, t.position, t.code, t.name, t.sentence, t.places, t.sources, t.differences, t.files,
        t.requirements, t.state, t.reason, t.document_id, t.approved_at, t.created_at, t.page_name
        from recovery_features t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (t.document_id is null or exists (select 1 from spec_documents d where d.org_id = t.org_id and d.id = t.document_id and (d.kind <> 'knowledge' or exists (select 1 from knowledge_files f where f.org_id = d.org_id and f.document_id = d.id))))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  recovery_tree_changes: {
    columns: ['id', 'org_id', 'project_id', 'run_id', 'user_id', 'ask', 'answer', 'state', 'created_at', 'ended_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_recovery_tree_changes')<Row>`
        select t.id, t.org_id, t.project_id, t.run_id, t.user_id, t.ask, t.answer, t.state, t.created_at, t.ended_at
        from recovery_tree_changes t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // WHL-5: what people decided in the report of a run, and what a line of it costs; not of a file that is closed to who asks
  recovery_report_lines: {
    columns: ['id', 'org_id', 'project_id', 'score', 'costs', 'reason', 'weighed_by', 'point_id', 'asked_at', 'choice', 'decision', 'why', 'decided_by', 'decided_in', 'decided_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_recovery_report_lines')<Row>`
        select t.id, t.org_id, t.project_id, t.score, to_json(t.costs) as costs, t.reason, t.weighed_by, t.point_id, t.asked_at, t.choice, t.decision, t.why, t.decided_by,
        t.decided_in, t.decided_at, t.created_at
        from recovery_report_lines t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and not exists (select 1 from unnest(t.files) x(id) where not exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = x.id))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  recovery_documents: {
    columns: ['id', 'org_id', 'run_id', 'area_id', 'kind', 'name', 'title', 'parent', 'created_at', 'document_id', 'rules_from', 'feature_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_recovery_documents')<Row>`
        select t.id, t.org_id, t.run_id, t.area_id, t.kind, t.name, t.title, t.parent, t.created_at, t.document_id, t.rules_from, t.feature_id
        from recovery_documents t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from recovery_runs r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.run_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // SOU-1: what a file or a ticket promises and no code does; the words of a file only for who may read it
  recovery_promises: {
    columns: ['id', 'org_id', 'run_id', 'area_id', 'says', 'file_id', 'file_version', 'tracker_id', 'ticket_key', 'comment', 'label', 'heading_path', 'quote', 'found_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_recovery_promises')<Row>`
        select t.id, t.org_id, t.run_id, t.area_id, t.says, t.file_id, t.file_version, t.tracker_id, t.ticket_key, t.comment, t.label, to_json(t.heading_path) as heading_path,
        t.quote, t.found_at, t.created_at
        from recovery_promises t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from recovery_runs r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.run_id)
          and (t.file_id is null or exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // WLK-2: a text that tells an agent what to do; the words of a file only for who may read it
  recovery_orders: {
    columns: ['id', 'org_id', 'run_id', 'file_id', 'file_version', 'tracker_id', 'ticket_key', 'comment', 'repository_id', 'path', 'line', 'label', 'quote', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_recovery_orders')<Row>`
        select t.id, t.org_id, t.run_id, t.file_id, t.file_version, t.tracker_id, t.ticket_key, t.comment, t.repository_id, t.path, t.line, t.label, t.quote, t.created_at
        from recovery_orders t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from recovery_runs r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.run_id)
          and (t.file_id is null or exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // Features: their rules with who confirmed them and why one left, where a feature is live, and which are retired (IMP-3, IMP-11, RUL-2, RPL-7)
  feature_rules: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'ref', 'text', 'section', 'heading', 'position', 'live_since', 'live_spec_id', 'gone_at',
      'retired_at', 'retired_reason', 'retired_spec_id', 'replaced_by', 'created_at', 'updated_at', 'confirmed_at', 'confirmed_by', 'confirmed_text',
      'unconfirmed_at', 'read_text', 'kind', 'requirement_id', 'has_criteria', 'confirmed_expert',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_rules')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.ref, t.text, t.section, t.heading, t.position, t.live_since, t.live_spec_id, t.gone_at,
        t.retired_at, t.retired_reason, t.retired_spec_id, t.replaced_by, t.created_at, t.updated_at, t.confirmed_at, t.confirmed_by,
        t.confirmed_text, t.unconfirmed_at, t.read_text, t.kind, t.requirement_id, t.has_criteria, t.confirmed_expert
        from feature_rules t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  feature_code_commits: {
    columns: ['org_id', 'project_id', 'document_id', 'repository_id', 'commit_sha', 'found_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_code_commits')<Row>`
        select t.org_id, t.project_id, t.document_id, t.repository_id, t.commit_sha, t.found_at
        from feature_code_commits t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after, 'document_id')}::uuid is null or (t.document_id, t.repository_id) > (${afterKey(after, 'document_id')}::uuid, ${afterKey(after, 'repository_id')}::uuid))
        order by t.document_id, t.repository_id limit ${limit}`,
  },
  feature_place_states: {
    columns: ['org_id', 'project_id', 'document_id', 'place_id', 'state', 'since', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_place_states')<Row>`
        select t.org_id, t.project_id, t.document_id, t.place_id, t.state, t.since::text as since, t.updated_at
        from feature_place_states t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after, 'document_id')}::uuid is null or (t.document_id, t.place_id) > (${afterKey(after, 'document_id')}::uuid, ${afterKey(after, 'place_id')}::uuid))
        order by t.document_id, t.place_id limit ${limit}`,
  },
  feature_place_changes: {
    columns: [
      'id', 'org_id', 'project_id', 'at', 'by_user', 'state', 'since', 'step_id', 'step_name', 'cells', 'cell_count', 'undone_at', 'undone_by',
    ],
    pageRows: 10,
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_place_changes')<Row>`
        select t.id, t.org_id, t.project_id, t.at, t.by_user, t.state, t.since::text as since, t.step_id, t.step_name, t.cells, t.cell_count,
        t.undone_at, t.undone_by
        from feature_place_changes t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  feature_retirements: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'version', 'state', 'reason', 'retire_on', 'replaced_by', 'touched', 'told', 'approver_id',
      'spec_id', 'parts', 'asked_by', 'asked_at', 'decided_by', 'decided_for', 'decided_at', 'decision_note', 'retired_at', 'back_by', 'back_at',
      'back_reason', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_retirements')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.version, t.state, t.reason, t.retire_on::text as retire_on, t.replaced_by, t.touched,
        t.told, t.approver_id, t.spec_id, t.parts, t.asked_by, t.asked_at, t.decided_by, t.decided_for, t.decided_at, t.decision_note, t.retired_at,
        t.back_by, t.back_at, t.back_reason, t.updated_at
        from feature_retirements t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  feature_retirement_work: {
    columns: ['id', 'org_id', 'project_id', 'retirement_id', 'spec_id', 'work_item_id', 'decision', 'note', 'decided_by', 'decided_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_retirement_work')<Row>`
        select t.id, t.org_id, t.project_id, t.retirement_id, t.spec_id, t.work_item_id, t.decision, t.note, t.decided_by, t.decided_at
        from feature_retirement_work t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // What a look at changed code said of the rules (RUL-7), and what a fork does otherwise (RPO-16)
  feature_rechecks: {
    columns: [
      'id', 'org_id', 'project_id', 'state', 'files', 'full_features', 'created_by', 'started_by', 'created_at', 'looked_at', 'started_at',
      'ended_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_rechecks')<Row>`
        select t.id, t.org_id, t.project_id, t.state, t.files, t.full_features, t.created_by, t.started_by, t.created_at, t.looked_at, t.started_at,
        t.ended_at
        from feature_rechecks t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  feature_recheck_items: {
    columns: [
      'id', 'org_id', 'project_id', 'recheck_id', 'document_id', 'position', 'verdict', 'reason', 'commits', 'files_moved', 'files_changed',
      'files_gone', 'evidence_found', 'evidence_lost', 'pairs', 'state', 'findings', 'rights', 'unsaid', 'settled', 'cost_usd', 'read_at',
      'created_at',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_recheck_items')<Row>`
        select t.id, t.org_id, t.project_id, t.recheck_id, t.document_id, t.position, t.verdict, t.reason, t.commits, t.files_moved, t.files_changed,
        t.files_gone, t.evidence_found, t.evidence_lost, t.pairs, t.state, t.findings, t.rights, t.unsaid, t.settled, t.cost_usd, t.read_at,
        t.created_at
        from feature_recheck_items t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  fork_comparisons: {
    columns: [
      'id', 'org_id', 'project_id', 'repository_id', 'state', 'base_commit', 'fork_commit', 'history', 'ancestor', 'ancestor_at', 'behind', 'ahead',
      'files_same', 'files_changed', 'files_missing', 'files_only', 'created_by', 'started_by', 'created_at', 'looked_at', 'started_at', 'ended_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_fork_comparisons')<Row>`
        select t.id, t.org_id, t.project_id, t.repository_id, t.state, t.base_commit, t.fork_commit, t.history, t.ancestor, t.ancestor_at, t.behind,
        t.ahead, t.files_same, t.files_changed, t.files_missing, t.files_only, t.created_by, t.started_by, t.created_at, t.looked_at, t.started_at,
        t.ended_at
        from fork_comparisons t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  fork_comparison_items: {
    columns: [
      'id', 'org_id', 'project_id', 'comparison_id', 'position', 'document_id', 'area', 'verdict', 'cause', 'reason', 'files_same', 'files_changed',
      'files_missing', 'files_only', 'pairs', 'places', 'more_places', 'state', 'findings', 'suggestion_id', 'cost_usd', 'cost_before_usd',
      'read_at', 'created_at',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_fork_comparison_items')<Row>`
        select t.id, t.org_id, t.project_id, t.comparison_id, t.position, t.document_id, t.area, t.verdict, t.cause, t.reason, t.files_same,
        t.files_changed, t.files_missing, t.files_only, t.pairs, t.places, t.more_places, t.state, t.findings, t.suggestion_id, t.cost_usd,
        t.cost_before_usd, t.read_at, t.created_at
        from fork_comparison_items t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // The same feature in several projects (RPO-16). A comparison is there when the person may open every feature of it
  feature_pair_refusals: {
    columns: ['org_id', 'feature_a', 'feature_b', 'refused_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_pair_refusals')<Row>`
        select t.org_id, t.feature_a, t.feature_b, t.refused_by, t.created_at
        from feature_pair_refusals t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id where d.org_id = t.org_id and d.id = t.feature_a)
          and exists (select 1 from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id where d.org_id = t.org_id and d.id = t.feature_b)
          and (${afterKey(after, 'feature_a')}::uuid is null or (t.feature_a, t.feature_b) > (${afterKey(after, 'feature_a')}::uuid, ${afterKey(after, 'feature_b')}::uuid))
        order by t.feature_a, t.feature_b limit ${limit}`,
  },
  feature_comparisons: {
    columns: ['id', 'org_id', 'created_by', 'created_at', 'compared_at', 'compared_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_comparisons')<Row>`
        select t.id, t.org_id, t.created_by, t.created_at, t.compared_at, t.compared_by
        from feature_comparisons t
        where t.org_id = ${tx.orgId}
          and ${ofOpenComparison(tx, tx.fragment`t.id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  feature_comparison_features: {
    columns: ['org_id', 'comparison_id', 'document_id', 'added_by', 'added_at', 'compared_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_comparison_features')<Row>`
        select t.org_id, t.comparison_id, t.document_id, t.added_by, t.added_at, t.compared_at
        from feature_comparison_features t
        where t.org_id = ${tx.orgId}
          and ${ofOpenComparison(tx, tx.fragment`t.comparison_id`)}
          and (${afterKey(after, 'comparison_id')}::uuid is null or (t.comparison_id, t.document_id) > (${afterKey(after, 'comparison_id')}::uuid, ${afterKey(after, 'document_id')}::uuid))
        order by t.comparison_id, t.document_id limit ${limit}`,
  },
  feature_comparison_rows: {
    columns: ['id', 'org_id', 'comparison_id', 'position', 'about', 'result', 'note', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_comparison_rows')<Row>`
        select t.id, t.org_id, t.comparison_id, t.position, t.about, t.result, t.note, t.created_at
        from feature_comparison_rows t
        where t.org_id = ${tx.orgId}
          and ${ofOpenComparison(tx, tx.fragment`t.comparison_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  feature_comparison_cells: {
    columns: ['org_id', 'comparison_id', 'row_id', 'rule_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_comparison_cells')<Row>`
        select t.org_id, t.comparison_id, t.row_id, t.rule_id
        from feature_comparison_cells t
        where t.org_id = ${tx.orgId}
          and ${ofOpenComparison(tx, tx.fragment`t.comparison_id`)}
          and (${afterKey(after, 'comparison_id')}::uuid is null or (t.comparison_id, t.rule_id) > (${afterKey(after, 'comparison_id')}::uuid, ${afterKey(after, 'rule_id')}::uuid))
        order by t.comparison_id, t.rule_id limit ${limit}`,
  },
}
