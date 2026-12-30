/**
 * The tests, bugs and test data of an organisation in its export, and what a work item has besides itself (QAL-4, #2107): the runs of its
 * agents, what was ticked and agreed, the standards of designs and their exceptions, and the fixes that wait for a document. Each is
 * `tables/<table>.jsonl` like the other table files (export-tables.ts, which takes them in).
 *
 * Left out, each with its reason in docs/privacy/data-inventory.md: restricted findings and who may see them, what can be made again from
 * the rest (what a test result showed of a rule, a check against a standard, the branches of a release), an uploaded file of test data (it
 * goes after a day), and in the tables below what is for the service alone.
 *
 * As in export-spec-tables.ts a page of rows runs as the person who asked for the export.
 */
import { afterKey, ofReadableDocument } from './export-spec-tables.ts'
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>

/** Written as `tables/<table>.jsonl`, in this order. */
export const TEST_TABLE_FILES: Record<string, TableFile> = {
  // TST-1. A deleted case is there with its time, as it is kept
  test_cases: {
    columns: [
      'id', 'org_id', 'project_id', 'number', 'title', 'description', 'preconditions', 'steps', 'status', 'default_assignee_id', 'version', 'source', 'source_ref',
      'created_by', 'created_at', 'updated_at', 'deleted_at', 'variant_mark',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_test_cases')<Row>`
        select t.id, t.org_id, t.project_id, t.number, t.title, t.description, t.preconditions, t.steps, t.status, t.default_assignee_id, t.version, t.source,
          t.source_ref, t.created_by, t.created_at, t.updated_at, t.deleted_at, t.variant_mark
        from test_cases t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  test_case_labels: {
    columns: ['org_id', 'case_id', 'label_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_case_labels')<Row>`
        select t.org_id, t.case_id, t.label_id
        from test_case_labels t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'case_id')}::uuid is null or (t.case_id, t.label_id) > (${afterKey(after, 'case_id')}::uuid, ${afterKey(after, 'label_id')}::uuid))
        order by t.case_id, t.label_id limit ${limit}`,
  },
  test_case_work_items: {
    columns: ['org_id', 'case_id', 'work_item_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_case_work_items')<Row>`
        select t.org_id, t.case_id, t.work_item_id
        from test_case_work_items t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'case_id')}::uuid is null or (t.case_id, t.work_item_id) > (${afterKey(after, 'case_id')}::uuid, ${afterKey(after, 'work_item_id')}::uuid))
        order by t.case_id, t.work_item_id limit ${limit}`,
  },
  test_case_criteria: {
    columns: ['org_id', 'case_id', 'spec_id', 'criterion_id', 'criterion_key'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_case_criteria')<Row>`
        select t.org_id, t.case_id, t.spec_id, t.criterion_id, t.criterion_key
        from test_case_criteria t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'case_id')}::uuid is null or (t.case_id, t.spec_id, t.criterion_id) > (${afterKey(after, 'case_id')}::uuid, ${afterKey(after, 'spec_id')}::uuid, ${afterKey(after, 'criterion_id')}::text))
        order by t.case_id, t.spec_id, t.criterion_id limit ${limit}`,
  },
  test_case_item_lines: {
    columns: ['org_id', 'case_id', 'work_item_id', 'line_key', 'words_key', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_case_item_lines')<Row>`
        select t.org_id, t.case_id, t.work_item_id, t.line_key, t.words_key, t.created_at
        from test_case_item_lines t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'case_id')}::uuid is null or (t.case_id, t.work_item_id, t.line_key) > (${afterKey(after, 'case_id')}::uuid, ${afterKey(after, 'work_item_id')}::uuid, ${afterKey(after, 'line_key')}::text))
        order by t.case_id, t.work_item_id, t.line_key limit ${limit}`,
  },
  // DBR-7, RUL-8: the rules a case checks, and what the agent proposed
  test_case_rules: {
    columns: [
      'id', 'org_id', 'project_id', 'case_id', 'rule_id', 'status', 'reason', 'source', 'created_by', 'decided_by', 'decided_at', 'created_at', 'rule_key',
      'limit_value', 'side',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_case_rules')<Row>`
        select t.id, t.org_id, t.project_id, t.case_id, t.rule_id, t.status, t.reason, t.source, t.created_by, t.decided_by, t.decided_at, t.created_at, t.rule_key,
          t.limit_value, t.side
        from test_case_rules t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // DBR-7: the tool a case came from
  test_case_origins: {
    columns: [
      'org_id', 'project_id', 'case_id', 'tool', 'tool_name', 'external_key', 'folder', 'url', 'refs', 'imported', 'import_id', 'imported_by', 'first_imported_at',
      'imported_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_case_origins')<Row>`
        select t.org_id, t.project_id, t.case_id, t.tool, t.tool_name, t.external_key, t.folder, t.url, t.refs, t.imported, t.import_id, t.imported_by,
          t.first_imported_at, t.imported_at
        from test_case_origins t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'case_id')}::uuid is null or t.case_id > ${afterKey(after, 'case_id')}::uuid)
        order by t.case_id limit ${limit}`,
  },
  test_case_import_tools: {
    columns: ['org_id', 'project_id', 'tool', 'tool_name', 'mapping', 'imported_by', 'imported_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_case_import_tools')<Row>`
        select t.org_id, t.project_id, t.tool, t.tool_name, t.mapping, t.imported_by, t.imported_at
        from test_case_import_tools t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.tool) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'tool')}::text))
        order by t.project_id, t.tool limit ${limit}`,
  },
  test_case_events: {
    columns: ['id', 'org_id', 'project_id', 'case_id', 'actor_user_id', 'source', 'source_ref', 'field', 'old', 'new', 'at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_case_events')<Row>`
        select t.id, t.org_id, t.project_id, t.case_id, t.actor_user_id, t.source, t.source_ref, t.field, t.old, t.new, t.at
        from test_case_events t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  test_runs: {
    columns: [
      'id', 'org_id', 'project_id', 'name', 'environment', 'status', 'owner_id', 'version', 'created_by', 'created_at', 'updated_at', 'started_at', 'completed_at',
      'completed_by', 'deleted_at', 'system', 'system_name', 'variant',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_runs')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.environment, t.status, t.owner_id, t.version, t.created_by, t.created_at, t.updated_at, t.started_at,
          t.completed_at, t.completed_by, t.deleted_at, t.system, t.system_name, to_json(t.variant) as variant
        from test_runs t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // TST-3: a case as it was when the run took it, its result and the comment of who ran it
  test_executions: {
    columns: [
      'id', 'org_id', 'project_id', 'run_id', 'case_id', 'case_number', 'case_version', 'case_title', 'case_preconditions', 'case_steps', 'tester_id', 'result',
      'comment', 'started_at', 'finished_at', 'recorded_by', 'recorded_source', 'version', 'created_at', 'updated_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_test_executions')<Row>`
        select t.id, t.org_id, t.project_id, t.run_id, t.case_id, t.case_number, t.case_version, t.case_title, t.case_preconditions, t.case_steps, t.tester_id, t.result,
          t.comment, t.started_at, t.finished_at, t.recorded_by, t.recorded_source, t.version, t.created_at, t.updated_at
        from test_executions t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  test_execution_events: {
    columns: ['id', 'org_id', 'project_id', 'run_id', 'execution_id', 'actor_user_id', 'source', 'source_ref', 'field', 'old', 'new', 'at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_execution_events')<Row>`
        select t.id, t.org_id, t.project_id, t.run_id, t.execution_id, t.actor_user_id, t.source, t.source_ref, t.field, t.old, t.new, t.at
        from test_execution_events t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // TST-4: the agent's runs, without the place of the one that is on now
  test_agent_runs: {
    columns: [
      'id', 'org_id', 'project_id', 'run_id', 'status', 'environment_url', 'browser_environment', 'notes', 'cost_usd', 'max_cost_usd', 'error_code', 'started_by',
      'stopped_by', 'workspace_id', 'created_at', 'started_at', 'finished_at', 'updated_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_test_agent_runs')<Row>`
        select t.id, t.org_id, t.project_id, t.run_id, t.status, t.environment_url, t.browser_environment, t.notes, t.cost_usd::float8 as cost_usd,
          t.max_cost_usd::float8 as max_cost_usd, t.error_code, t.started_by, t.stopped_by, t.workspace_id, t.created_at, t.started_at, t.finished_at, t.updated_at
        from test_agent_runs t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  test_bugs: {
    columns: [
      'id', 'org_id', 'project_id', 'number', 'title', 'description', 'status', 'declined_reason', 'assignee_id', 'reporter_id', 'run_id', 'execution_id', 'case_id',
      'evidence_ids', 'source', 'source_ref', 'version', 'created_by', 'created_at', 'updated_at', 'resolved_at', 'deleted_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_test_bugs')<Row>`
        select t.id, t.org_id, t.project_id, t.number, t.title, t.description, t.status, t.declined_reason, t.assignee_id, t.reporter_id, t.run_id, t.execution_id,
          t.case_id, to_json(t.evidence_ids) as evidence_ids, t.source, t.source_ref, t.version, t.created_by, t.created_at, t.updated_at, t.resolved_at,
          t.deleted_at
        from test_bugs t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  test_bug_work_items: {
    columns: ['org_id', 'project_id', 'bug_id', 'work_item_id', 'work_item_number', 'origin', 'linked_by', 'linked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_bug_work_items')<Row>`
        select t.org_id, t.project_id, t.bug_id, t.work_item_id, t.work_item_number, t.origin, t.linked_by, t.linked_at
        from test_bug_work_items t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'bug_id')}::uuid is null or (t.bug_id, t.work_item_id) > (${afterKey(after, 'bug_id')}::uuid, ${afterKey(after, 'work_item_id')}::uuid))
        order by t.bug_id, t.work_item_id limit ${limit}`,
  },
  test_bug_cases: {
    columns: ['org_id', 'project_id', 'bug_id', 'case_id', 'origin', 'linked_by', 'linked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_bug_cases')<Row>`
        select t.org_id, t.project_id, t.bug_id, t.case_id, t.origin, t.linked_by, t.linked_at
        from test_bug_cases t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'bug_id')}::uuid is null or (t.bug_id, t.case_id) > (${afterKey(after, 'bug_id')}::uuid, ${afterKey(after, 'case_id')}::uuid))
        order by t.bug_id, t.case_id limit ${limit}`,
  },
  test_bug_events: {
    columns: ['id', 'org_id', 'project_id', 'bug_id', 'actor_user_id', 'source', 'source_ref', 'field', 'old', 'new', 'at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_bug_events')<Row>`
        select t.id, t.org_id, t.project_id, t.bug_id, t.actor_user_id, t.source, t.source_ref, t.field, t.old, t.new, t.at
        from test_bug_events t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  test_comments: {
    columns: ['id', 'org_id', 'project_id', 'target_type', 'target_id', 'author_user_id', 'source', 'source_ref', 'body', 'mentions', 'created_at'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_test_comments')<Row>`
        select t.id, t.org_id, t.project_id, t.target_type, t.target_id, t.author_user_id, t.source, t.source_ref, t.body, to_json(t.mentions) as mentions, t.created_at
        from test_comments t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // OLD-8: the rows of a set are in `objects/test_data/`, without those of real data (export-job.ts)
  test_data_sets: {
    columns: [
      'id', 'org_id', 'project_id', 'name', 'way', 'state', 'used_by', 'keep_until', 'plan', 'seed', 'facts', 'decisions', 'checks', 'failure', 'failed_table',
      'failed_row', 'reason', 'files_until', 'files_deleted_at', 'version', 'created_by', 'created_at', 'updated_at', 'kept_by', 'kept_at',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_test_data_sets')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.way, t.state, t.used_by, to_char(t.keep_until, 'YYYY-MM-DD') as keep_until, t.plan, t.seed, t.facts, t.decisions,
          t.checks, t.failure, t.failed_table, t.failed_row, t.reason, t.files_until, t.files_deleted_at, t.version, t.created_by, t.created_at, t.updated_at,
          t.kept_by, t.kept_at
        from test_data_sets t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // where the rows begin (`marks`) can be read from the file itself
  test_data_tables: {
    columns: ['set_id', 'position', 'org_id', 'project_id', 'name', 'columns', 'row_count', 'object_id', 'size_bytes', 'cases'],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_test_data_tables')<Row>`
        select t.set_id, t.position, t.org_id, t.project_id, t.name, to_json(t.columns) as columns, t.row_count, t.object_id, t.size_bytes::float8 as size_bytes, t.cases
        from test_data_tables t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'set_id')}::uuid is null or (t.set_id, t.position) > (${afterKey(after, 'set_id')}::uuid, ${afterKey(after, 'position')}::smallint))
        order by t.set_id, t.position limit ${limit}`,
  },
  test_case_data: {
    columns: ['case_id', 'set_id', 'table_position', 'row_number', 'org_id', 'project_id', 'position', 'added_by', 'added_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_test_case_data')<Row>`
        select t.case_id, t.set_id, t.table_position, t.row_number, t.org_id, t.project_id, t.position, t.added_by, t.added_at
        from test_case_data t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'case_id')}::uuid is null or (t.case_id, t.set_id, t.table_position, t.row_number) > (${afterKey(after, 'case_id')}::uuid, ${afterKey(after, 'set_id')}::uuid, ${afterKey(after, 'table_position')}::smallint, ${afterKey(after, 'row_number')}::int))
        order by t.case_id, t.set_id, t.table_position, t.row_number limit ${limit}`,
  },
  // DSI-7
  ai_test_sets: {
    columns: ['id', 'org_id', 'project_id', 'name', 'version', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_ai_test_sets')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.version, t.created_at, t.updated_at
        from ai_test_sets t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  ai_test_set_versions: {
    columns: ['set_id', 'version', 'org_id', 'cases', 'hidden', 'added', 'changed', 'gone', 'imported_by', 'imported_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_ai_test_set_versions')<Row>`
        select t.set_id, t.version, t.org_id, t.cases, t.hidden, t.added, t.changed, t.gone, t.imported_by, t.imported_at
        from ai_test_set_versions t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'set_id')}::uuid is null or (t.set_id, t.version) > (${afterKey(after, 'set_id')}::uuid, ${afterKey(after, 'version')}::int))
        order by t.set_id, t.version limit ${limit}`,
  },
  ai_test_set_cases: {
    columns: ['set_id', 'version', 'position', 'org_id', 'group_name', 'input', 'expected', 'rules'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_ai_test_set_cases')<Row>`
        select t.set_id, t.version, t.position, t.org_id, t.group_name, t.input, t.expected, t.rules
        from ai_test_set_cases t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'set_id')}::uuid is null or (t.set_id, t.version, t.position) > (${afterKey(after, 'set_id')}::uuid, ${afterKey(after, 'version')}::int, ${afterKey(after, 'position')}::int))
        order by t.set_id, t.version, t.position limit ${limit}`,
  },
  ai_test_results: {
    columns: [
      'id', 'org_id', 'set_id', 'version', 'model', 'ran_on', 'cases', 'correct', 'dangerous', 'handed_over', 'groups', 'outcomes', 'test_run_id', 'created_by',
      'created_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_ai_test_results')<Row>`
        select t.id, t.org_id, t.set_id, t.version, t.model, to_char(t.ran_on, 'YYYY-MM-DD') as ran_on, t.cases, t.correct, t.dangerous, t.handed_over, t.groups,
          t.outcomes, t.test_run_id, t.created_by, t.created_at
        from ai_test_results t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  ai_target_cases: {
    columns: ['set_id', 'case_id', 'org_id', 'spec_id', 'criterion_id', 'kind'],
    page: (tx, after, limit) => tx.named('privacy.export_t_ai_target_cases')<Row>`
        select t.set_id, t.case_id, t.org_id, t.spec_id, t.criterion_id, t.kind
        from ai_target_cases t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'set_id')}::uuid is null or (t.set_id, t.case_id) > (${afterKey(after, 'set_id')}::uuid, ${afterKey(after, 'case_id')}::uuid))
        order by t.set_id, t.case_id limit ${limit}`,
  },
  work_item_ticks: {
    columns: ['org_id', 'work_item_id', 'criterion', 'words_key', 'ticked_by', 'ticked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_ticks')<Row>`
        select t.org_id, t.work_item_id, t.criterion, t.words_key, t.ticked_by, t.ticked_at
        from work_item_ticks t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'work_item_id')}::uuid is null or (t.work_item_id, t.criterion, t.words_key) > (${afterKey(after, 'work_item_id')}::uuid, ${afterKey(after, 'criterion')}::text, ${afterKey(after, 'words_key')}::text))
        order by t.work_item_id, t.criterion, t.words_key limit ${limit}`,
  },
  // WI-3: of a page that the reader may not open only which it is
  work_item_context_links: {
    columns: [
      'id', 'org_id', 'project_id', 'item_id', 'kind', 'document_id', 'feedback_item_id', 'theme_id', 'target_id', 'heading', 'heading_text', 'created_by',
      'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_context_links')<Row>`
        select t.id, t.org_id, t.project_id, t.item_id, t.kind, t.document_id, t.feedback_item_id, t.theme_id, t.target_id,
          case when k.hidden then null else t.heading end as heading, case when k.hidden then null else t.heading_text end as heading_text, t.created_by,
          t.created_at
        from work_item_context_links t
        cross join lateral (select not ${ofReadableDocument(tx, tx.fragment`t.document_id`)} as hidden) k
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // the words that were agreed when the work began
  work_item_requirement_words: {
    columns: ['org_id', 'work_item_id', 'spec_id', 'criterion_id', 'whole', 'words', 'is_begun', 'kept_at', 'changed_at'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_requirement_words')<Row>`
        select t.org_id, t.work_item_id, t.spec_id, t.criterion_id, t.whole, t.words, t.is_begun, t.kept_at, t.changed_at
        from work_item_requirement_words t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'work_item_id')}::uuid is null or (t.work_item_id, t.criterion_id) > (${afterKey(after, 'work_item_id')}::uuid, ${afterKey(after, 'criterion_id')}::text))
        order by t.work_item_id, t.criterion_id limit ${limit}`,
  },
  work_item_label_starts: {
    columns: [
      'id', 'org_id', 'project_id', 'automation_id', 'item_id', 'activity_id', 'label', 'asked_by', 'asked_in', 'state', 'reason', 'details', 'run_id', 'asked_at',
      'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_label_starts')<Row>`
        select t.id, t.org_id, t.project_id, t.automation_id, t.item_id, t.activity_id::float8 as activity_id, t.label, t.asked_by, t.asked_in, t.state, t.reason,
          t.details, t.run_id, t.asked_at, t.updated_at
        from work_item_label_starts t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // SAG-08
  work_item_status_proposals: {
    columns: [
      'id', 'org_id', 'job_id', 'work_item_id', 'item_version', 'proposed_status', 'verdict', 'evidence', 'base_commit', 'state', 'decided_by', 'decided_at',
      'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_status_proposals')<Row>`
        select t.id, t.org_id, t.job_id, t.work_item_id, t.item_version, t.proposed_status, t.verdict, t.evidence, t.base_commit, t.state, t.decided_by, t.decided_at,
          t.created_at
        from work_item_status_proposals t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // HND-02: `task_prompt` is there for minutes only, and the automation's
  work_item_runs: {
    columns: [
      'id', 'org_id', 'project_id', 'work_item_id', 'workspace_id', 'repository_id', 'base_branch', 'requested_by', 'source', 'automation_run_id', 'budget_usd',
      'mode', 'open_pull_request', 'forced_waits', 'status', 'thread_id', 'branch', 'pr_url', 'spent_usd', 'thread_state', 'error_code', 'error_message',
      'created_at', 'started_at', 'finished_at', 'updated_at', 'task_title', 'enabled_source_slugs', 'story_id', 'story_title', 'waits_for', 'released_at',
      'request_id', 'round', 'model_word', 'models',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_runs')<Row>`
        select t.id, t.org_id, t.project_id, t.work_item_id, t.workspace_id, t.repository_id, t.base_branch, t.requested_by, t.source, t.automation_run_id,
          t.budget_usd::float8 as budget_usd, t.mode, t.open_pull_request, to_json(t.forced_waits) as forced_waits, t.status, t.thread_id, t.branch, t.pr_url,
          t.spent_usd::float8 as spent_usd, t.thread_state, t.error_code, t.error_message, t.created_at, t.started_at, t.finished_at, t.updated_at, t.task_title,
          to_json(t.enabled_source_slugs) as enabled_source_slugs, t.story_id, t.story_title, to_json(t.waits_for) as waits_for, t.released_at, t.request_id,
          t.round, t.model_word, t.models
        from work_item_runs t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  work_item_run_items: {
    columns: ['org_id', 'run_id', 'item_id', 'position'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_run_items')<Row>`
        select t.org_id, t.run_id, t.item_id, t.position
        from work_item_run_items t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'run_id')}::uuid is null or (t.run_id, t.item_id) > (${afterKey(after, 'run_id')}::uuid, ${afterKey(after, 'item_id')}::uuid))
        order by t.run_id, t.item_id limit ${limit}`,
  },
  work_item_run_steps: {
    columns: [
      'org_id', 'run_id', 'round', 'step', 'state', 'reason', 'started_at', 'ended_at', 'active_since', 'seconds', 'summary', 'numbers', 'cost_usd', 'updated_at',
      'left_over', 'models',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_run_steps')<Row>`
        select t.org_id, t.run_id, t.round, t.step, t.state, t.reason, t.started_at, t.ended_at, t.active_since, t.seconds, t.summary, t.numbers,
          t.cost_usd::float8 as cost_usd, t.updated_at, t.left_over, t.models
        from work_item_run_steps t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'run_id')}::uuid is null or (t.run_id, t.round, t.step) > (${afterKey(after, 'run_id')}::uuid, ${afterKey(after, 'round')}::int, ${afterKey(after, 'step')}::text))
        order by t.run_id, t.round, t.step limit ${limit}`,
  },
  work_item_run_tries: {
    columns: [
      'org_id', 'run_id', 'round', 'time', 'state', 'kind', 'why', 'lines', 'extras', 'phone', 'refused', 'recording_seconds', 'tried_at', 'recorded_at',
      'updated_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_run_tries')<Row>`
        select t.org_id, t.run_id, t.round, t.time, t.state, t.kind, t.why, t.lines, t.extras, t.phone, t.refused, t.recording_seconds, t.tried_at, t.recorded_at,
          t.updated_at
        from work_item_run_tries t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'run_id')}::uuid is null or (t.run_id, t.round) > (${afterKey(after, 'run_id')}::uuid, ${afterKey(after, 'round')}::int))
        order by t.run_id, t.round limit ${limit}`,
  },
  // CWK-5: the videos and pictures are in `objects/`; `picture_token` opens a picture and stays out
  work_item_run_films: {
    columns: [
      'id', 'org_id', 'run_id', 'round', 'time', 'tried_at', 'width', 'height', 'seconds', 'video_bytes', 'video_sha256', 'video_id', 'steps', 'no_room',
      'created_at', 'arrived_at',
    ],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_run_films')<Row>`
        select t.id, t.org_id, t.run_id, t.round, t.time, t.tried_at, t.width, t.height, t.seconds, t.video_bytes, t.video_sha256, t.video_id, t.steps, t.no_room,
          t.created_at, t.arrived_at
        from work_item_run_films t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  work_item_run_film_pictures: {
    columns: ['org_id', 'film_id', 'place', 'line', 'extra', 'picture_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_run_film_pictures')<Row>`
        select t.org_id, t.film_id, t.place, t.line, t.extra, t.picture_id
        from work_item_run_film_pictures t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'film_id')}::uuid is null or (t.film_id, t.place) > (${afterKey(after, 'film_id')}::uuid, ${afterKey(after, 'place')}::int))
        order by t.film_id, t.place limit ${limit}`,
  },
  // DSI-2: what is said of a standards file that the reader may not open is left out, as the file is
  design_standard_settings: {
    columns: ['org_id', 'enabled', 'enabled_at', 'daily_cost_usd', 'kinds', 'version', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_design_standard_settings')<Row>`
        select t.org_id, t.enabled, t.enabled_at, t.daily_cost_usd::float8 as daily_cost_usd, to_json(t.kinds) as kinds, t.version, t.updated_by, t.updated_at
        from design_standard_settings t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'org_id')}::uuid is null or t.org_id > ${afterKey(after, 'org_id')}::uuid)
        order by t.org_id limit ${limit}`,
  },
  design_standards: {
    columns: ['id', 'org_id', 'file_id', 'owner_id', 'status', 'file_version', 'file_changed_at', 'problems', 'read_at', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_design_standards')<Row>`
        select t.id, t.org_id, t.file_id, t.owner_id, t.status, t.file_version, t.file_changed_at, t.problems, t.read_at, t.created_by, t.created_at
        from design_standards t
        where t.org_id = ${tx.orgId} and exists (select 1 from knowledge_files kf where kf.org_id = t.org_id and kf.id = t.file_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  design_standard_rules: {
    columns: [
      'id', 'org_id', 'standard_id', 'number', 'position', 'text', 'level', 'level_set', 'kinds', 'owner_id', 'revision', 'changed_at', 'retired_at', 'created_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_design_standard_rules')<Row>`
        select t.id, t.org_id, t.standard_id, t.number, t.position, t.text, t.level, t.level_set, to_json(t.kinds) as kinds, t.owner_id, t.revision, t.changed_at,
          t.retired_at, t.created_at
        from design_standard_rules t
        where t.org_id = ${tx.orgId} and exists (select 1 from design_standards s join knowledge_files kf on kf.org_id = s.org_id and kf.id = s.file_id where s.org_id = t.org_id and s.id = t.standard_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // the reasons are of the project, whoever may open the standard
  design_standard_exceptions: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'rule_id', 'reason', 'until', 'state', 'requested_by', 'requested_at', 'decided_by', 'decided_at', 'note',
      'reminded_at', 'ended_at', 'version',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_design_standard_exceptions')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.rule_id, t.reason, to_char(t.until, 'YYYY-MM-DD') as until, t.state, t.requested_by, t.requested_at,
          t.decided_by, t.decided_at, t.note, t.reminded_at, t.ended_at, t.version
        from design_standard_exceptions t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // RPO-14
  release_fixes: {
    columns: [
      'id', 'org_id', 'project_id', 'repository_id', 'branch', 'also_on', 'commit_sha', 'change_key', 'places', 'answer', 'main_commit', 'found_at', 'told_at',
      'work_item_id', 'outcome', 'on_main_commit', 'closed_at', 'closed_by', 'close_reason',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_release_fixes')<Row>`
        select t.id, t.org_id, t.project_id, t.repository_id, t.branch, to_json(t.also_on) as also_on, t.commit_sha, t.change_key, t.places, t.answer, t.main_commit,
          t.found_at, t.told_at, t.work_item_id, t.outcome, t.on_main_commit, t.closed_at, t.closed_by, t.close_reason
        from release_fixes t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // IMP-5
  urgent_fixes: {
    columns: [
      'id', 'org_id', 'project_id', 'body', 'origin', 'recorded_by', 'recorded_at', 'work_item_id', 'repository_id', 'pr_number', 'pr_url', 'pr_author', 'pr_state',
      'merged_at', 'owner_user_id', 'due_on', 'owner_reminded_on', 'admins_reminded_on', 'draft_state', 'draft_reason', 'draft_job_id', 'draft_at', 'draft', 'state',
      'closed_at', 'closed_by', 'test_case_id', 'test_path', 'no_test_reason', 'close_note', 'version', 'updated_at',
    ],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_urgent_fixes')<Row>`
        select t.id, t.org_id, t.project_id, t.body, t.origin, t.recorded_by, t.recorded_at, t.work_item_id, t.repository_id, t.pr_number, t.pr_url, t.pr_author,
          t.pr_state, t.merged_at, t.owner_user_id, to_char(t.due_on, 'YYYY-MM-DD') as due_on, to_char(t.owner_reminded_on, 'YYYY-MM-DD') as owner_reminded_on,
          to_char(t.admins_reminded_on, 'YYYY-MM-DD') as admins_reminded_on, t.draft_state, t.draft_reason, t.draft_job_id, t.draft_at, t.draft, t.state,
          t.closed_at, t.closed_by, t.test_case_id, t.test_path, t.no_test_reason, t.close_note, t.version, t.updated_at
        from urgent_fixes t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // RPO-8
  uncovered_code: {
    columns: [
      'id', 'org_id', 'project_id', 'repository_id', 'folder', 'files', 'more_files', 'first_commit', 'first_seen_at', 'last_added_at', 'left_out_at', 'left_out_by',
      'left_out_reason', 'alerted_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_uncovered_code')<Row>`
        select t.id, t.org_id, t.project_id, t.repository_id, t.folder, to_json(t.files) as files, t.more_files, t.first_commit, t.first_seen_at, t.last_added_at,
          t.left_out_at, t.left_out_by, t.left_out_reason, t.alerted_at
        from uncovered_code t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // IMP-10: the findings themselves are only for the people on their list, and in no export
  spec_security_contacts: {
    columns: ['org_id', 'project_id', 'user_id', 'added_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_security_contacts')<Row>`
        select t.org_id, t.project_id, t.user_id, t.added_by, t.created_at
        from spec_security_contacts t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.user_id) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'user_id')}::uuid))
        order by t.project_id, t.user_id limit ${limit}`,
  },
}
