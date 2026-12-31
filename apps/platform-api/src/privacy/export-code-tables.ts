/**
 * What people know of the code and of old systems, in the export of an organisation (QAL-4, #2107): code that was brought in and sorted,
 * tables of settings and lists of calls, programs without a source, comparisons with old specs, what experts said and how they graded,
 * what a change touches, and upgrades of a vendor's platform. Each is `tables/<table>.jsonl` like the other table files
 * (export-tables.ts, which takes them in).
 *
 * The export is no way around a lock: a page of rows runs as the person who asked for it, and of a private area of somebody nothing is here.
 * - Of a statement of an old spec whose file they may not open its ids and what was decided are written, not its words (SRC-6).
 * - Of the vendor's notes the same: the names that were found in a file they may not open are not there, as on the page.
 * - What the agent made of an expert's answer is there once the expert said yes to it (RUL-5). Before that it is nobody's word.
 * - Of an impact report only the entries of projects that they may open, and how many are not there.
 * - Which rules of a sample go to a second person is there when the sample has ended (OLD-5): until then neither of the two is told.
 *
 * Left out, each with its reason in `docs/privacy/data-inventory.md`: what is read or worked out again from the code (inventories, looks for
 * callers and unused code), and digests and counters with which the service finds out what changed.
 */
import type { OrgTx } from '@nexgile/db'
import { exportedReports } from '../specs/impact/export.ts'
import { afterKey } from './export-spec-tables.ts'
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>
type Fragment = ReturnType<OrgTx['fragment']>

/** SQL: whether the project is there for the transaction's reader. What is of a private area has no rule of its own in most of these tables. */
const ofOpenProject = (tx: OrgTx, id: Fragment): Fragment => tx.fragment`exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = ${id})`

/** SQL: the same for the API and the spec that a row is about. */
const ofOpenApi = (tx: OrgTx, id: Fragment): Fragment => tx.fragment`exists (select 1 from spec_apis a where a.org_id = t.org_id and a.id = ${id} and ${ofOpenProject(tx, tx.fragment`a.project_id`)})`
const ofOpenSpec = (tx: OrgTx, id: Fragment): Fragment => tx.fragment`exists (select 1 from specs s where s.org_id = t.org_id and s.id = ${id} and ${ofOpenProject(tx, tx.fragment`s.project_id`)})`

/** Written as `tables/<table>.jsonl`, in this order. */
export const CODE_TABLE_FILES: Record<string, TableFile> = {
  // code that people brought in (DBR-1, RPO-17), and what of the code is business and what is technical (OLD-2)
  code_imports: {
    columns: ['id', 'org_id', 'project_id', 'kind', 'name', 'repository_id', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_code_imports')<Row>`
        select t.id, t.org_id, t.project_id, t.kind, t.name, t.repository_id, t.created_by, t.created_at, t.updated_at
        from code_imports t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  code_import_versions: {
    columns: [
      'id', 'org_id', 'import_id', 'number', 'state', 'failure', 'file_name', 'size_bytes', 'commit_sha', 'created_by', 'created_at', 'ready_at',
      'named', 'dated', 'failed_path',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_code_import_versions')<Row>`
        select t.id, t.org_id, t.import_id, t.number, t.state, t.failure, t.file_name, t.size_bytes::float8 as size_bytes, t.commit_sha, t.created_by,
          t.created_at, t.ready_at, t.named, to_char(t.dated, 'YYYY-MM-DD') as dated, t.failed_path
        from code_import_versions t
        where t.org_id = ${tx.orgId} and exists (select 1 from code_imports i where i.org_id = t.org_id and i.id = t.import_id and ${ofOpenProject(tx, tx.fragment`i.project_id`)})
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  code_sorts: {
    columns: [
      'id', 'org_id', 'project_id', 'state', 'pause', 'error', 'budget_usd', 'spent_usd', 'created_by', 'started_by', 'created_at', 'started_at',
      'ended_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_code_sorts')<Row>`
        select t.id, t.org_id, t.project_id, t.state, t.pause, t.error, t.budget_usd::float8 as budget_usd, t.spent_usd::float8 as spent_usd, t.created_by,
          t.started_by, t.created_at, t.started_at, t.ended_at, t.updated_at
        from code_sorts t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  code_sort_files: {
    columns: ['id', 'org_id', 'project_id', 'sort_repository_id', 'path', 'commit_sha', 'reason', 'read_at', 'language', 'unit', 'code_lines'],
    page: (tx, after, limit) => tx.named('privacy.export_t_code_sort_files')<Row>`
        select t.id, t.org_id, t.project_id, t.sort_repository_id, t.path, t.commit_sha, t.reason, t.read_at, t.language, t.unit, t.code_lines
        from code_sort_files t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  code_sort_pieces: {
    columns: [
      'id', 'org_id', 'project_id', 'sort_id', 'sort_repository_id', 'file_id', 'ordinal', 'unit', 'name', 'like_name', 'part_nth', 'part_of',
      'line_from', 'line_to', 'code_lines', 'state', 'kind', 'settled_by', 'first_kind', 'first_why', 'second_kind', 'second_why', 'third_kind',
      'third_why', 'third_sure', 'decided_by', 'decided_at', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_code_sort_pieces')<Row>`
        select t.id, t.org_id, t.project_id, t.sort_id, t.sort_repository_id, t.file_id, t.ordinal, t.unit, t.name, t.like_name, t.part_nth, t.part_of,
          t.line_from, t.line_to, t.code_lines, t.state, t.kind, t.settled_by, t.first_kind, t.first_why, t.second_kind, t.second_why, t.third_kind,
          t.third_why, t.third_sure, t.decided_by, t.decided_at, t.created_at
        from code_sort_pieces t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // PAS-1: what the history of a project's code says was done
  past_work: {
    columns: [
      'id', 'org_id', 'project_id', 'state', 'pause', 'error', 'since', 'round', 'budget_usd', 'spent_usd', 'truncated', 'started_by', 'started_at',
      'ended_at', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_past_work')<Row>`
        select t.id, t.org_id, t.project_id, t.state, t.pause, t.error, to_char(t.since, 'YYYY-MM-DD') as since, t.round,
          t.budget_usd::float8 as budget_usd, t.spent_usd::float8 as spent_usd, t.truncated, t.started_by, t.started_at, t.ended_at, t.created_at,
          t.updated_at
        from past_work t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  past_work_phases: {
    columns: [
      'id', 'org_id', 'project_id', 'past_work_id', 'name', 'from_at', 'to_at', 'corrected_at', 'made_phase_id', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_past_work_phases')<Row>`
        select t.id, t.org_id, t.project_id, t.past_work_id, t.name, t.from_at, t.to_at, t.corrected_at, t.made_phase_id, t.created_at
        from past_work_phases t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  past_work_items: {
    columns: [
      'id', 'org_id', 'project_id', 'past_work_id', 'phase_id', 'title', 'feature_id', 'feature_name', 'from_at', 'to_at', 'corrected_at',
      'taken_out_at', 'taken_over_at', 'work_item_id', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_past_work_items')<Row>`
        select t.id, t.org_id, t.project_id, t.past_work_id, t.phase_id, t.title, t.feature_id, t.feature_name, t.from_at, t.to_at, t.corrected_at,
          t.taken_out_at, t.taken_over_at, t.work_item_id, t.created_at
        from past_work_items t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // SOU-5: what was asked for, and which of it is the reason of a rule. Of an entry of a file that the person may not open: that there is one
  rule_reason_checks: {
    columns: ['id', 'org_id', 'project_id', 'state', 'pause', 'error', 'budget_usd', 'spent_usd', 'follows', 'read_at', 'started_by', 'started_at', 'ended_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_reason_checks')<Row>`
        select t.id, t.org_id, t.project_id, t.state, t.pause, t.error, t.budget_usd::float8 as budget_usd, t.spent_usd::float8 as spent_usd, t.follows, t.read_at, t.started_by, t.started_at,
          t.ended_at, t.updated_at
        from rule_reason_checks t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_wishes: {
    columns: [
      'id', 'org_id', 'project_id', 'kind', 'tracker_item_id', 'file_id', 'repository_id', 'key', 'name', 'title', 'body', 'section', 'outcome', 'asked_on', 'done_on',
      'request_number', 'url', 'named', 'files', 'is_part', 'gone_at', 'created_at', 'updated_at',
    ],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_wishes')<Row>`
        select t.id, t.org_id, t.project_id, t.kind, t.tracker_item_id, t.file_id, t.repository_id, case when k.hidden then null else t.key end as key, case when k.hidden then null else t.name end as name,
          case when k.hidden then null else t.title end as title, case when k.hidden then null else t.body end as body, case when k.hidden then null else t.section end as section, t.outcome,
          to_char(t.asked_on, 'YYYY-MM-DD') as asked_on, to_char(t.done_on, 'YYYY-MM-DD') as done_on, t.request_number::float8 as request_number, case when k.hidden then null else t.url end as url,
          case when k.hidden then null else to_json(t.named) end as named, case when k.hidden then null else to_json(t.files) end as files, t.is_part, t.gone_at,
          t.created_at, t.updated_at
        from rule_wishes t
        cross join lateral (select t.file_id is not null and not exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id) as hidden) k
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_reason_pairs: {
    columns: ['id', 'org_id', 'project_id', 'document_id', 'rule_id', 'wish_id', 'fit', 'words', 'files', 'lines', 'days', 'quote', 'source_id', 'decision', 'decided_by', 'decided_at', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_reason_pairs')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.rule_id, t.wish_id, t.fit, case when k.hidden then null else to_json(t.words) end as words, case when k.hidden then null else to_json(t.files) end as files, t.lines, t.days,
          case when k.hidden then null else t.quote end as quote, t.source_id, t.decision, t.decided_by, t.decided_at, t.created_at, t.updated_at
        from rule_reason_pairs t
        cross join lateral (select exists (select 1 from rule_wishes w where w.org_id = t.org_id and w.id = t.wish_id and w.file_id is not null
          and not exists (select 1 from knowledge_files f where f.org_id = w.org_id and f.id = w.file_id)) as hidden) k
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  past_work_sources: {
    columns: [
      'id', 'org_id', 'project_id', 'past_work_id', 'past_work_repository_id', 'tracker_item_id', 'kind', 'sha', 'at', 'title', 'request_number',
      'name', 'url', 'tickets', 'files', 'item_id', 'left_out', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_past_work_sources')<Row>`
        select t.id, t.org_id, t.project_id, t.past_work_id, t.past_work_repository_id, t.tracker_item_id, t.kind, t.sha, t.at, t.title,
          t.request_number, t.name, t.url, to_json(t.tickets) as tickets, to_json(t.files) as files, t.item_id, t.left_out, t.created_at
        from past_work_sources t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  unused_code_kept: {
    columns: ['id', 'org_id', 'project_id', 'connection_id', 'file', 'container', 'name', 'kept_by', 'kept_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_unused_code_kept')<Row>`
        select t.id, t.org_id, t.project_id, t.connection_id, t.file, t.container, t.name, t.kept_by, t.kept_at
        from unused_code_kept t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  usage_lists: {
    columns: [
      'id', 'org_id', 'project_id', 'name', 'kind', 'format', 'first_day', 'last_day', 'entries', 'entry_count', 'seen_count', 'imported_by',
      'imported_at',
    ],
    pageRows: 5,
    page: (tx, after, limit) => tx.named('privacy.export_t_usage_lists')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.kind, t.format, to_char(t.first_day, 'YYYY-MM-DD') as first_day,
          to_char(t.last_day, 'YYYY-MM-DD') as last_day, t.entries, t.entry_count, t.seen_count, t.imported_by, t.imported_at
        from usage_lists t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // tables of settings, flags and jobs of a customer's system (DBR-2, DBR-5, DBR-6), and programs whose source is lost (DBR-10)
  config_tables: {
    columns: [
      'id', 'org_id', 'project_id', 'name', 'system', 'key_columns', 'version', 'created_at', 'updated_at', 'removed_at', 'kind',
      'live_environments', 'document_id',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_config_tables')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.system, to_json(t.key_columns) as key_columns, t.version, t.created_at, t.updated_at, t.removed_at,
          t.kind, to_json(t.live_environments) as live_environments, t.document_id
        from config_tables t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  config_table_versions: {
    columns: [
      'table_id', 'version', 'org_id', 'taken_on', 'columns', 'left_out', 'kept', 'keep_reason', 'row_count', 'added', 'changed', 'gone', 'changes',
      'imported_by', 'imported_at',
    ],
    pageRows: 25,
    page: (tx, after, limit) => tx.named('privacy.export_t_config_table_versions')<Row>`
        select t.table_id, t.version, t.org_id, to_char(t.taken_on, 'YYYY-MM-DD') as taken_on, to_json(t.columns) as columns,
          to_json(t.left_out) as left_out, to_json(t.kept) as kept, t.keep_reason, t.row_count, t.added, t.changed, t.gone, t.changes, t.imported_by,
          t.imported_at
        from config_table_versions t
        where t.org_id = ${tx.orgId} and exists (select 1 from config_tables c where c.org_id = t.org_id and c.id = t.table_id and ${ofOpenProject(tx, tx.fragment`c.project_id`)})
          and (${afterKey(after, 'table_id')}::uuid is null or (t.table_id, t.version) > (${afterKey(after, 'table_id')}::uuid, ${afterKey(after, 'version')}::int))
        order by t.table_id, t.version limit ${limit}`,
  },
  config_table_rows: {
    columns: ['table_id', 'row_key', 'org_id', 'position', 'cells', 'same_since'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_config_table_rows')<Row>`
        select t.table_id, t.row_key, t.org_id, t.position, t.cells, to_char(t.same_since, 'YYYY-MM-DD') as same_since
        from config_table_rows t
        where t.org_id = ${tx.orgId} and exists (select 1 from config_tables c where c.org_id = t.org_id and c.id = t.table_id and ${ofOpenProject(tx, tx.fragment`c.project_id`)})
          and (${afterKey(after, 'table_id')}::uuid is null or (t.table_id, t.row_key) > (${afterKey(after, 'table_id')}::uuid, ${afterKey(after, 'row_key')}::text))
        order by t.table_id, t.row_key limit ${limit}`,
  },
  lost_programs: {
    columns: [
      'id', 'org_id', 'project_id', 'version', 'name', 'about', 'kind', 'test_address', 'test_by', 'test_at', 'production', 'document_id',
      'screen_number', 'created_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_lost_programs')<Row>`
        select t.id, t.org_id, t.project_id, t.version, t.name, t.about, t.kind, t.test_address, t.test_by, t.test_at, to_json(t.production) as production,
          t.document_id, t.screen_number, t.created_by, t.created_at, t.updated_at
        from lost_programs t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  lost_program_screens: {
    columns: [
      'id', 'org_id', 'project_id', 'program_id', 'version', 'number', 'name', 'place', 'entry', 'accepted', 'waits', 'missing', 'unchecked',
      'turned_down', 'by_agent', 'session_id', 'picture_name', 'created_by', 'accepted_by', 'accepted_at', 'created_at', 'updated_at',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_lost_program_screens')<Row>`
        select t.id, t.org_id, t.project_id, t.program_id, t.version, t.number, t.name, t.place, t.entry, t.accepted, t.waits, to_json(t.missing) as missing,
          to_json(t.unchecked) as unchecked, to_json(t.turned_down) as turned_down, t.by_agent, t.session_id, t.picture_name, t.created_by, t.accepted_by,
          t.accepted_at, t.created_at, t.updated_at
        from lost_program_screens t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  lost_program_tries: {
    columns: [
      'id', 'org_id', 'project_id', 'screen_id', 'field', 'value', 'taken', 'answer', 'accepted', 'missing', 'unchecked', 'by_agent', 'session_id',
      'picture_name', 'attachment_id', 'created_by', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_lost_program_tries')<Row>`
        select t.id, t.org_id, t.project_id, t.screen_id, t.field, t.value, t.taken, t.answer, t.accepted, t.missing, t.unchecked, t.by_agent, t.session_id,
          t.picture_name, t.attachment_id, t.created_by, t.created_at
        from lost_program_tries t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  lost_program_notes: {
    columns: [
      'id', 'org_id', 'project_id', 'program_id', 'kind', 'item_key', 'text', 'answer', 'by_agent', 'created_by', 'created_at', 'done_by', 'done_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_lost_program_notes')<Row>`
        select t.id, t.org_id, t.project_id, t.program_id, t.kind, t.item_key, t.text, t.answer, t.by_agent, t.created_by, t.created_at, t.done_by, t.done_at
        from lost_program_notes t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  lost_program_sessions: {
    columns: [
      'id', 'org_id', 'project_id', 'program_id', 'status', 'error_code', 'cost_usd', 'max_cost_usd', 'workspace_id', 'started_by', 'stopped_by',
      'created_at', 'started_at', 'finished_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_lost_program_sessions')<Row>`
        select t.id, t.org_id, t.project_id, t.program_id, t.status, t.error_code, t.cost_usd::float8 as cost_usd, t.max_cost_usd::float8 as max_cost_usd,
          t.workspace_id, t.started_by, t.stopped_by, t.created_at, t.started_at, t.finished_at
        from lost_program_sessions t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // old systems: what is compared with old specs (RUL-9, OLD-4), and what was published (OLD-7)
  old_systems: {
    columns: [
      'id', 'org_id', 'project_id', 'name', 'handbook_id', 'auto_budget_usd', 'auto_total_usd', 'auto_spent_usd', 'auto_by', 'auto_at', 'auto_error',
      'created_by', 'created_at', 'updated_at', 'names_in_files',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_old_systems')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.handbook_id, t.auto_budget_usd::float8 as auto_budget_usd, t.auto_total_usd::float8 as auto_total_usd,
          t.auto_spent_usd::float8 as auto_spent_usd, t.auto_by, t.auto_at, t.auto_error, t.created_by, t.created_at, t.updated_at, t.names_in_files
        from old_systems t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  old_system_publications: {
    columns: [
      'id', 'org_id', 'project_id', 'system_id', 'number', 'rules', 'areas', 'forms', 'state', 'failure', 'failure_rule_id', 'is_whole',
      'document_ids', 'file_ids', 'check_number', 'made_at', 'holds', 'changes', 'requested_by', 'created_at', 'finished_at', 'expires_at',
    ],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_old_system_publications')<Row>`
        select t.id, t.org_id, t.project_id, t.system_id, t.number, t.rules, to_json(t.areas) as areas, to_json(t.forms) as forms, t.state, t.failure,
          t.failure_rule_id, t.is_whole, to_json(t.document_ids) as document_ids, to_json(t.file_ids) as file_ids, t.check_number, t.made_at, t.holds,
          t.changes, t.requested_by, t.created_at, t.finished_at, t.expires_at
        from old_system_publications t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  old_spec_plans: {
    columns: [
      'id', 'org_id', 'project_id', 'folder_id', 'source_id', 'name', 'state', 'pause', 'error', 'budget_usd', 'spent_usd', 'too_many', 'created_by',
      'started_by', 'created_at', 'looked_at', 'started_at', 'ended_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_old_spec_plans')<Row>`
        select t.id, t.org_id, t.project_id, t.folder_id, t.source_id, t.name, t.state, t.pause, t.error, t.budget_usd::float8 as budget_usd,
          t.spent_usd::float8 as spent_usd, t.too_many, t.created_by, t.started_by, t.created_at, t.looked_at, t.started_at, t.ended_at, t.updated_at
        from old_spec_plans t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  old_spec_findings: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'plan_file_id', 'same_id', 'kind', 'title', 'quote', 'heading_path', 'document_id', 'rule_id',
      'document_quote', 'document_heading', 'point_id', 'point_state', 'point_error', 'code_state', 'code', 'created_at', 'difference', 'silent',
      'page', 'amount',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_old_spec_findings')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.plan_file_id, t.same_id, t.kind, case when k.hidden then null else t.title end as title,
          case when k.hidden then null else t.quote end as quote, case when k.hidden then null else to_json(t.heading_path) end as heading_path,
          t.document_id, t.rule_id, t.document_quote, t.document_heading, t.point_id, t.point_state, t.point_error, t.code_state, t.code, t.created_at,
          t.difference, t.silent, case when k.hidden then null else t.page end as page, case when k.hidden then null else t.amount::float8 end as amount
        from old_spec_findings t
        cross join lateral (select t.plan_file_id is not null and not exists (
          select 1 from old_spec_files o join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id where o.org_id = t.org_id and o.id = t.plan_file_id) as hidden) k
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  old_spec_rules: {
    columns: [
      'id', 'org_id', 'project_id', 'plan_id', 'rule_id', 'state', 'amount', 'plan_file_id', 'version', 'quote', 'heading_path', 'page', 'error',
      'cost_usd', 'looked_at', 'created_at', 'updated_at',
    ],
    pageRows: 500,
    page: (tx, after, limit) => tx.named('privacy.export_t_old_spec_rules')<Row>`
        select t.id, t.org_id, t.project_id, t.plan_id, t.rule_id, t.state, case when k.hidden then null else t.amount::float8 end as amount, t.plan_file_id,
          t.version, case when k.hidden then null else t.quote end as quote, case when k.hidden then null else to_json(t.heading_path) end as heading_path,
          case when k.hidden then null else t.page end as page, t.error, t.cost_usd::float8 as cost_usd, t.looked_at, t.created_at, t.updated_at
        from old_spec_rules t
        cross join lateral (select t.plan_file_id is not null and not exists (
          select 1 from old_spec_files o join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id where o.org_id = t.org_id and o.id = t.plan_file_id) as hidden) k
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  old_spec_decisions: {
    columns: [
      'id', 'org_id', 'project_id', 'kind', 'outcome', 'reason', 'now_side', 'now_text', 'rule_id', 'document_id', 'point_id', 'bug_id',
      'expert_user_id', 'decided_by', 'decided_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_old_spec_decisions')<Row>`
        select t.id, t.org_id, t.project_id, t.kind, t.outcome, t.reason, t.now_side, t.now_text, t.rule_id, t.document_id, t.point_id, t.bug_id,
          t.expert_user_id, t.decided_by, t.decided_at
        from old_spec_decisions t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // rules: who knows and what they said (RUL-3, RUL-5), what agents read beside the code (OLD-3), samples (OLD-5), and other words (OLD-6)
  expert_interviews: {
    columns: [
      'id', 'org_id', 'project_id', 'expert_user_id', 'created_by', 'state', 'feature_ids', 'error_code', 'gaps', 'gaps_answered', 'left_out',
      'sent_at', 'ended_at', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_expert_interviews')<Row>`
        select t.id, t.org_id, t.project_id, t.expert_user_id, t.created_by, t.state, to_json(t.feature_ids) as feature_ids, t.error_code, t.gaps,
          t.gaps_answered, t.left_out, t.sent_at, t.ended_at, t.created_at, t.updated_at
        from expert_interviews t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  expert_questions: {
    columns: [
      'id', 'org_id', 'project_id', 'interview_id', 'position', 'kind', 'question', 'context', 'example', 'options', 'document_id', 'rule_id',
      'open_point_id', 'follows_id', 'state', 'option_chosen', 'answer', 'who_words', 'who_user_id', 'answered_at', 'read_at', 'passed_id',
      'created_at', 'updated_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_expert_questions')<Row>`
        select t.id, t.org_id, t.project_id, t.interview_id, t.position, t.kind, t.question, t.context, t.example, to_json(t.options) as options,
          t.document_id, t.rule_id, t.open_point_id, t.follows_id, t.state, t.option_chosen, t.answer, t.who_words, t.who_user_id, t.answered_at, t.read_at,
          t.passed_id, t.created_at, t.updated_at
        from expert_questions t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  expert_statements: {
    columns: [
      'id', 'org_id', 'project_id', 'interview_id', 'question_id', 'position', 'what', 'document_id', 'rule_id', 'section', 'text', 'added', 'state',
      'decided_at', 'suggestion_id', 'open_point_id', 'written_at', 'problem', 'landed_at', 'created_at', 'updated_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_expert_statements')<Row>`
        select t.id, t.org_id, t.project_id, t.interview_id, t.question_id, t.position, t.what, t.document_id, t.rule_id, t.section, t.text,
          to_json(t.added) as added, t.state, t.decided_at, t.suggestion_id, t.open_point_id, t.written_at, t.problem, t.landed_at, t.created_at,
          t.updated_at
        from expert_statements t
        where t.org_id = ${tx.orgId} and t.state = 'confirmed' and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_checks: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'rule_id', 'expert_user_id', 'state', 'needed', 'wording', 'right_text', 'code_wrong',
      'suggestion_id', 'landed_at', 'open_point_id', 'sent_by', 'sent_at', 'passed_by', 'answered_at', 'created_at', 'updated_at', 'proposal_id',
      'proposal_text', 'proposal_why', 'expert_name', 'brought_by',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_checks')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.rule_id, t.expert_user_id, t.state, t.needed, t.wording, t.right_text, t.code_wrong,
          t.suggestion_id, t.landed_at, t.open_point_id, t.sent_by, t.sent_at, t.passed_by, t.answered_at, t.created_at, t.updated_at, t.proposal_id,
          t.proposal_text, t.proposal_why, t.expert_name, t.brought_by
        from rule_checks t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_check_answers: {
    columns: ['id', 'org_id', 'project_id', 'check_id', 'state', 'wording', 'right_text', 'code_wrong', 'answered_by', 'answered_at'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_check_answers')<Row>`
        select t.id, t.org_id, t.project_id, t.check_id, t.state, t.wording, t.right_text, t.code_wrong, t.answered_by, t.answered_at
        from rule_check_answers t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_verdicts: {
    columns: [
      'id', 'org_id', 'project_id', 'run_id', 'recovery_document_id', 'document_id', 'rule_id', 'position', 'anchor', 'under', 'rule_text', 'code',
      'state', 'reason', 'rounds', 'asked_more', 'needs', 'versions', 'verdict', 'commit_sha', 'checked_at', 'to_place', 'place_error',
      'suggestion_id', 'point_id', 'decided_by', 'decided_at', 'created_at', 'updated_at',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_verdicts')<Row>`
        select t.id, t.org_id, t.project_id, t.run_id, t.recovery_document_id, t.document_id, t.rule_id, t.position, t.anchor, t.under, t.rule_text, t.code,
          t.state, t.reason, t.rounds, t.asked_more, t.needs, t.versions, t.verdict, t.commit_sha, t.checked_at, t.to_place, t.place_error, t.suggestion_id,
          t.point_id, t.decided_by, t.decided_at, t.created_at, t.updated_at
        from rule_verdicts t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_samples: {
    columns: [
      'id', 'org_id', 'project_id', 'number', 'repository_ids', 'seed', 'goal_share', 'goal_within', 'population', 'drawn', 'first_size', 'size',
      'ended_because', 'ended_at', 'ended_by', 'created_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_samples')<Row>`
        select t.id, t.org_id, t.project_id, t.number, to_json(t.repository_ids) as repository_ids,
          case when t.ended_at is null then null else t.seed end as seed, t.goal_share::float8 as goal_share, t.goal_within::float8 as goal_within,
          t.population, t.drawn, t.first_size, t.size, t.ended_because, t.ended_at, t.ended_by, t.created_by, t.created_at, t.updated_at
        from rule_samples t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_sample_layers: {
    columns: ['id', 'org_id', 'project_id', 'sample_id', 'nth', 'document_id', 'title', 'money', 'size', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_sample_layers')<Row>`
        select t.id, t.org_id, t.project_id, t.sample_id, t.nth, t.document_id, t.title, t.money, t.size, t.created_at
        from rule_sample_layers t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_sample_people: {
    columns: ['id', 'org_id', 'project_id', 'sample_id', 'user_id', 'added_by', 'added_at', 'removed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_sample_people')<Row>`
        select t.id, t.org_id, t.project_id, t.sample_id, t.user_id, t.added_by, t.added_at, t.removed_at
        from rule_sample_people t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_sample_rules: {
    columns: [
      'id', 'org_id', 'project_id', 'sample_id', 'place', 'layer_id', 'is_double', 'rule_id', 'document_id', 'title', 'ref', 'heading', 'rule_text',
      'created_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_sample_rules')<Row>`
        select t.id, t.org_id, t.project_id, t.sample_id, t.place, t.layer_id, case when s.ended_at is null then null else t.is_double end as is_double,
          t.rule_id, t.document_id, t.title, t.ref, t.heading, t.rule_text, t.created_at
        from rule_sample_rules t
        join rule_samples s on s.org_id = t.org_id and s.id = t.sample_id
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_sample_grades: {
    columns: [
      'id', 'org_id', 'project_id', 'sample_id', 'sample_rule_id', 'user_id', 'nth', 'answer', 'right_text', 'check_id', 'graded_at', 'replaced_at',
      'expert_name', 'file_id', 'sure', 'remark', 'late',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_sample_grades')<Row>`
        select t.id, t.org_id, t.project_id, t.sample_id, t.sample_rule_id, t.user_id, t.nth, t.answer, t.right_text, t.check_id, t.graded_at, t.replaced_at,
          t.expert_name, t.file_id, t.sure, t.remark, t.late
        from rule_sample_grades t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_sample_files: {
    columns: [
      'id', 'org_id', 'project_id', 'sample_id', 'number', 'name', 'sha256', 'expert', 'state', 'doubled', 'brought_by', 'brought_at', 'taken_by',
      'taken_at', 'taken_back_by', 'taken_back_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_sample_files')<Row>`
        select t.id, t.org_id, t.project_id, t.sample_id, t.number, t.name, t.sha256, t.expert, t.state, t.doubled, t.brought_by, t.brought_at, t.taken_by,
          t.taken_at, t.taken_back_by, t.taken_back_at, t.updated_at
        from rule_sample_files t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  rule_sample_file_rows: {
    columns: [
      'id', 'org_id', 'project_id', 'file_id', 'position', 'sheet', 'row_number', 'sample_rule_id', 'expert', 'said', 'words', 'answer', 'right_text',
      'sure', 'remark', 'problem', 'decided', 'left_out', 'grade_id', 'check_id', 'effect', 'point',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_rule_sample_file_rows')<Row>`
        select t.id, t.org_id, t.project_id, t.file_id, t.position, t.sheet, t.row_number, t.sample_rule_id, t.expert, t.said, t.words, t.answer,
          t.right_text, t.sure, t.remark, t.problem, t.decided, t.left_out, t.grade_id, t.check_id, t.effect, t.point
        from rule_sample_file_rows t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  source_questions: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'source_id', 'thread_id', 'asked_by', 'to_user_id', 'reason', 'owner_label', 'asked_at',
      'reminders',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_source_questions')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.source_id, t.thread_id, t.asked_by, t.to_user_id, t.reason, t.owner_label, t.asked_at,
          t.reminders
        from source_questions t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  word_changes: {
    columns: [
      'id', 'org_id', 'project_id', 'way', 'words', 'writing', 'grammar', 'keep', 'state', 'putting', 'pause', 'error', 'budget_usd', 'spent_usd',
      'terms', 'terms_before', 'started_by', 'created_by', 'put_by', 'put_at', 'back_by', 'back_at', 'created_at', 'updated_at',
    ],
    pageRows: 25,
    page: (tx, after, limit) => tx.named('privacy.export_t_word_changes')<Row>`
        select t.id, t.org_id, t.project_id, t.way, t.words, t.writing, t.grammar, t.keep, t.state, t.putting, t.pause, t.error,
          t.budget_usd::float8 as budget_usd, t.spent_usd::float8 as spent_usd, t.terms, t.terms_before, t.started_by, t.created_by, t.put_by, t.put_at,
          t.back_by, t.back_at, t.created_at, t.updated_at
        from word_changes t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  value_changes: {
    columns: [
      'id', 'org_id', 'project_id', 'kind', 'was', 'now', 'document_id', 'origins', 'how', 'decided_by', 'decided_at', 'suggestion_id', 'file_id',
      'second', 'state', 'meaning', 'cost_usd', 'more', 'item_id', 'put_by', 'put_at', 'back_by', 'back_at', 'created_at', 'updated_at',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_value_changes')<Row>`
        select t.id, t.org_id, t.project_id, t.kind, t.was, t.now, t.document_id, t.origins, t.how, t.decided_by, t.decided_at, t.suggestion_id, t.file_id,
          t.second, t.state, t.meaning, t.cost_usd::float8 as cost_usd, t.more, t.item_id, t.put_by, t.put_at, t.back_by, t.back_at, t.created_at, t.updated_at
        from value_changes t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  value_change_places: {
    columns: [
      'id', 'org_id', 'project_id', 'change_id', 'place', 'found_on', 'document_id', 'spec_id', 'object_id', 'page_kind', 'name', 'field', 'ref',
      'heading', 'path', 'line', 'sentence', 'written', 'now_text', 'means', 'why', 'judged_by', 'stays', 'state', 'reason', 'suggestion_id',
      'flag_id', 'created_at', 'updated_at',
    ],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_value_change_places')<Row>`
        select t.id, t.org_id, t.project_id, t.change_id, t.place, t.found_on, t.document_id, t.spec_id, t.object_id, t.page_kind, t.name, t.field, t.ref,
          t.heading, t.path, t.line, t.sentence, t.written, t.now_text, t.means, t.why, t.judged_by, t.stays, t.state, t.reason, t.suggestion_id,
          t.flag_id, t.created_at, t.updated_at
        from value_change_places t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // what to do in other systems (NXT-1): a list from a file, and an entry about a page, only where the file is there for who asked
  outside_action_kinds: {
    columns: ['org_id', 'kind', 'allowed_by', 'allowed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_outside_action_kinds')<Row>`
        select t.org_id, t.kind, t.allowed_by, t.allowed_at from outside_action_kinds t
        where t.org_id = ${tx.orgId} and (${afterKey(after, 'kind')}::text is null or t.kind > ${afterKey(after, 'kind')}::text)
        order by t.kind limit ${limit}`,
  },
  outside_action_lists: {
    columns: ['id', 'org_id', 'project_id', 'made_from', 'title', 'ask', 'file_id', 'run_id', 'point_id', 'state', 'problem', 'rest', 'asked_by', 'created_at', 'updated_at'],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_outside_action_lists')<Row>`
        select t.id, t.org_id, t.project_id, t.made_from, t.title, t.ask, t.file_id, t.run_id, t.point_id, t.state, t.problem, t.rest, t.asked_by, t.created_at, t.updated_at
        from outside_action_lists t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (t.file_id is null or exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  outside_actions: {
    columns: [
      'id', 'org_id', 'project_id', 'list_id', 'position', 'kind', 'connection_id', 'system', 'target', 'content', 'base', 'short', 'why', 'quote', 'source',
      'if_nothing', 'asked_there', 'state', 'reason', 'words', 'version', 'changed_by', 'changed_at', 'approved_by', 'approved_at', 'account_name', 'done_at',
      'result', 'before', 'back_by', 'back_at', 'created_at', 'updated_at',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_outside_actions')<Row>`
        select t.id, t.org_id, t.project_id, t.list_id, t.position, t.kind, t.connection_id, t.system, t.target, t.content, t.base, t.short, t.why, t.quote, t.source,
          t.if_nothing, t.asked_there, t.state, t.reason, t.words, t.version, t.changed_by, t.changed_at, t.approved_by, t.approved_at, t.account_name, t.done_at,
          t.result, t.before, t.back_by, t.back_at, t.created_at, t.updated_at
        from outside_actions t join outside_action_lists l on l.org_id = t.org_id and l.id = t.list_id
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and not exists (select 1 from (values (l.file_id::text), (t.target ->> 'fileId'), (t.source ->> 'fileId')) as named (id)
            where named.id is not null and not exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id::text = named.id))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  word_change_texts: {
    columns: [
      'id', 'org_id', 'project_id', 'change_id', 'place', 'is_trial', 'kind', 'document_id', 'rule_id', 'case_id', 'title', 'ref', 'heading',
      'is_confirmed', 'same_meaning', 'before_text', 'after_text', 'made_by', 'state', 'step', 'reason', 'why', 'parts', 'suggestion_id',
      'created_at', 'updated_at',
    ],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_word_change_texts')<Row>`
        select t.id, t.org_id, t.project_id, t.change_id, t.place, t.is_trial, t.kind, t.document_id, t.rule_id, t.case_id, t.title, t.ref, t.heading,
          t.is_confirmed, t.same_meaning, t.before_text, t.after_text, t.made_by, t.state, t.step, t.reason, t.why, t.parts, t.suggestion_id, t.created_at,
          t.updated_at
        from word_change_texts t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // what a change touches: marks (IMP-1), tests that hold a rule (IMP-2), changed rules (IMP-3), callers of an API (IMP-4), overlaps (IMP-6), owners of code (RPO-12)
  spec_impact_marks: {
    columns: ['id', 'org_id', 'project_id', 'spec_id', 'entry_key', 'print', 'mark', 'reason', 'marked_by', 'marked_at', 'ended_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_impact_marks')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.entry_key, t.print, t.mark, t.reason, t.marked_by, t.marked_at, t.ended_at
        from spec_impact_marks t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_impact_reports: {
    columns: [
      'id', 'org_id', 'project_id', 'spec_id', 'status', 'asked_by', 'asked_at', 'finished_at', 'names', 'starts', 'groups', 'counts', 'missing', 'replaced_at',
    ],
    pageRows: 10,
    page: (tx, after, limit) => exportedReports(tx, afterKey(after) as string | null, limit),
  },
  spec_impact_repositories: {
    columns: ['org_id', 'report_id', 'git_repository_id', 'full_name', 'commit_sha', 'built_at', 'commits', 'changed_files', 'is_rewritten'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_impact_repositories')<Row>`
        select t.org_id, t.report_id, t.git_repository_id, t.full_name, t.commit_sha, t.built_at, t.commits, t.changed_files, t.is_rewritten
        from spec_impact_repositories t
        where t.org_id = ${tx.orgId} and exists (select 1 from spec_impact_reports r where r.org_id = t.org_id and r.id = t.report_id and ${ofOpenProject(tx, tx.fragment`r.project_id`)})
          and (${afterKey(after, 'report_id')}::uuid is null or (t.report_id, t.git_repository_id) > (${afterKey(after, 'report_id')}::uuid, ${afterKey(after, 'git_repository_id')}::uuid))
        order by t.report_id, t.git_repository_id limit ${limit}`,
  },
  spec_impact_approvals: {
    columns: ['org_id', 'approval_id', 'report_id', 'open_entries', 'old'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_impact_approvals')<Row>`
        select t.org_id, t.approval_id, t.report_id, t.open_entries, t.old
        from spec_impact_approvals t
        where t.org_id = ${tx.orgId} and exists (select 1 from spec_phase_approvals a where a.org_id = t.org_id and a.id = t.approval_id and ${ofOpenProject(tx, tx.fragment`a.project_id`)})
          and (${afterKey(after, 'approval_id')}::uuid is null or t.approval_id > ${afterKey(after, 'approval_id')}::uuid)
        order by t.approval_id limit ${limit}`,
  },
  spec_rule_holds: {
    columns: ['id', 'org_id', 'project_id', 'spec_id', 'rule_id', 'item_id', 'case_id', 'tests', 'tests_repository_id', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_rule_holds')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.rule_id, t.item_id, t.case_id, to_json(t.tests) as tests, t.tests_repository_id, t.created_by,
          t.created_at
        from spec_rule_holds t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_rule_changes: {
    columns: [
      'id', 'org_id', 'project_id', 'spec_id', 'criterion_id', 'criterion_text', 'criterion_gone_at', 'rule_id', 'action', 'reason', 'status',
      'landed_at', 'source', 'source_ref', 'created_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_rule_changes')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.criterion_id, t.criterion_text, t.criterion_gone_at, t.rule_id, t.action, t.reason, t.status,
          t.landed_at, t.source, t.source_ref, t.created_by, t.created_at, t.updated_at
        from spec_rule_changes t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_overlaps: {
    columns: ['id', 'org_id', 'spec_a', 'spec_b', 'level', 'found_at', 'agreed_at', 'agreed_by', 'agreed_how', 'reopened_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_overlaps')<Row>`
        select t.id, t.org_id, t.spec_a, t.spec_b, t.level, t.found_at, t.agreed_at, t.agreed_by, t.agreed_how, t.reopened_at
        from spec_overlaps t
        where t.org_id = ${tx.orgId} and ${ofOpenSpec(tx, tx.fragment`t.spec_a`)} and ${ofOpenSpec(tx, tx.fragment`t.spec_b`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_apis: {
    columns: ['id', 'org_id', 'project_id', 'name', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_apis')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.created_at
        from spec_apis t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_api_callers: {
    columns: ['id', 'org_id', 'api_id', 'name', 'contact', 'note', 'routes', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_api_callers')<Row>`
        select t.id, t.org_id, t.api_id, t.name, t.contact, t.note, t.routes, t.created_by, t.created_at, t.updated_by, t.updated_at
        from spec_api_callers t
        where t.org_id = ${tx.orgId} and ${ofOpenApi(tx, tx.fragment`t.api_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_api_change_plans: {
    columns: ['org_id', 'document_id', 'project_id', 'version', 'due', 'told', 'note', 'change_ids', 'updated_by', 'updated_at'],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_api_change_plans')<Row>`
        select t.org_id, t.document_id, t.project_id, t.version, to_char(t.due, 'YYYY-MM-DD') as due, t.told, t.note, t.change_ids, t.updated_by,
          t.updated_at
        from spec_api_change_plans t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after, 'document_id')}::uuid is null or t.document_id > ${afterKey(after, 'document_id')}::uuid)
        order by t.document_id limit ${limit}`,
  },
  spec_api_logs: {
    columns: ['id', 'org_id', 'api_id', 'name', 'covers_from', 'covers_to', 'row_count', 'unmatched', 'mapping', 'imported_by', 'imported_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_api_logs')<Row>`
        select t.id, t.org_id, t.api_id, t.name, to_char(t.covers_from, 'YYYY-MM-DD') as covers_from, to_char(t.covers_to, 'YYYY-MM-DD') as covers_to,
          t.row_count, t.unmatched, t.mapping, t.imported_by, t.imported_at
        from spec_api_logs t
        where t.org_id = ${tx.orgId} and ${ofOpenApi(tx, tx.fragment`t.api_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_api_log_callers: {
    columns: ['org_id', 'log_id', 'place', 'route_key', 'caller', 'calls', 'last_seen'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_api_log_callers')<Row>`
        select t.org_id, t.log_id, t.place, t.route_key, t.caller, t.calls::float8 as calls, to_char(t.last_seen, 'YYYY-MM-DD') as last_seen
        from spec_api_log_callers t
        where t.org_id = ${tx.orgId} and exists (select 1 from spec_api_logs l where l.org_id = t.org_id and l.id = t.log_id and ${ofOpenApi(tx, tx.fragment`l.api_id`)})
          and (${afterKey(after, 'log_id')}::uuid is null or (t.log_id, t.place) > (${afterKey(after, 'log_id')}::uuid, ${afterKey(after, 'place')}::int))
        order by t.log_id, t.place limit ${limit}`,
  },
  spec_code_owner_people: {
    columns: ['org_id', 'project_id', 'owner', 'user_id', 'set_by', 'set_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_code_owner_people')<Row>`
        select t.org_id, t.project_id, t.owner, t.user_id, t.set_by, t.set_at
        from spec_code_owner_people t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.owner, t.user_id) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'owner')}::text, ${afterKey(after, 'user_id')}::uuid))
        order by t.project_id, t.owner, t.user_id limit ${limit}`,
  },
  // upgrades of a vendor's platform (IMP-9)
  vendor_risks: {
    columns: ['org_id', 'project_id', 'platform', 'way', 'risk', 'reason', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_vendor_risks')<Row>`
        select t.org_id, t.project_id, t.platform, t.way, t.risk, t.reason, t.changed_by, t.changed_at
        from vendor_risks t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.platform, t.way) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'platform')}::text, ${afterKey(after, 'way')}::text))
        order by t.project_id, t.platform, t.way limit ${limit}`,
  },
  vendor_upgrades: {
    columns: [
      'id', 'org_id', 'project_id', 'platform', 'name', 'planned_on', 'state', 'asked_by', 'asked_at', 'compared_at', 'created_by', 'created_at',
      'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_vendor_upgrades')<Row>`
        select t.id, t.org_id, t.project_id, t.platform, t.name, to_char(t.planned_on, 'YYYY-MM-DD') as planned_on, t.state, t.asked_by, t.asked_at,
          t.compared_at, t.created_by, t.created_at, t.updated_at
        from vendor_upgrades t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  vendor_upgrade_notes: {
    columns: ['org_id', 'project_id', 'upgrade_id', 'file_id', 'place', 'state', 'version', 'passages'],
    page: (tx, after, limit) => tx.named('privacy.export_t_vendor_upgrade_notes')<Row>`
        select t.org_id, t.project_id, t.upgrade_id, t.file_id, t.place, t.state, t.version, t.passages
        from vendor_upgrade_notes t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.upgrade_id, t.file_id) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'upgrade_id')}::uuid, ${afterKey(after, 'file_id')}::uuid))
        order by t.project_id, t.upgrade_id, t.file_id limit ${limit}`,
  },
  vendor_upgrade_findings: {
    columns: [
      'org_id', 'project_id', 'upgrade_id', 'repository_id', 'object_key', 'verdict', 'found', 'names', 'said', 'reason', 'said_by', 'said_by_agent',
      'said_at', 'said_file', 'said_passage', 'outdated', 'is_there',
    ],
    pageRows: 500,
    page: (tx, after, limit) => tx.named('privacy.export_t_vendor_upgrade_findings')<Row>`
        select t.org_id, t.project_id, t.upgrade_id, t.repository_id, t.object_key, t.verdict, t.found,
          (
            select coalesce(jsonb_agg(n.v order by n.i), '[]'::jsonb) from jsonb_array_elements(t.names) with ordinality as n (v, i)
            where exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = (n.v ->> 'file')::uuid)) as names,
          t.said, t.reason, t.said_by, t.said_by_agent, t.said_at, t.said_file,
          case when exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.said_file) then t.said_passage end as said_passage,
          t.outdated, t.is_there
        from vendor_upgrade_findings t
        where t.org_id = ${tx.orgId} and ${ofOpenProject(tx, tx.fragment`t.project_id`)}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.upgrade_id, t.repository_id, t.object_key) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'upgrade_id')}::uuid, ${afterKey(after, 'repository_id')}::uuid, ${afterKey(after, 'object_key')}::text))
        order by t.project_id, t.upgrade_id, t.repository_id, t.object_key limit ${limit}`,
  },
  // which repositories have a code index on the platform, and how it is with each (WIS-1). The files themselves are made of the repositories and are not here
  hosted_code_indexes: {
    columns: ['org_id', 'repository_id', 'choice', 'state', 'error', 'graph_error', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_hosted_code_indexes')<Row>`
        select t.org_id, t.repository_id, t.choice, t.state, t.error, t.graph_error, t.changed_at
        from hosted_code_indexes t
        where t.org_id = ${tx.orgId} and (${afterKey(after, 'repository_id')}::uuid is null or t.repository_id > ${afterKey(after, 'repository_id')}::uuid)
        order by t.repository_id limit ${limit}`,
  },
  hosted_code_files: {
    columns: ['org_id', 'repository_id', 'kind', 'commit_sha', 'version', 'files', 'files_total', 'bytes', 'pushed_at', 'built_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_hosted_code_files')<Row>`
        select t.org_id, t.repository_id, t.kind, t.commit_sha, t.version, t.files, t.files_total, t.bytes::float8 as bytes, t.pushed_at, t.built_at
        from hosted_code_files t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'repository_id')}::uuid is null or (t.repository_id, t.kind) > (${afterKey(after, 'repository_id')}::uuid, ${afterKey(after, 'kind')}::text))
        order by t.repository_id, t.kind limit ${limit}`,
  },
}
