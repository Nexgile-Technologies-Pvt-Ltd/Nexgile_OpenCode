/**
 * What people plan with in Specs, in the export of an organisation (QAL-4, #2107): demands with their answers, questions and
 * what people said, scope, goals, folders, terms, templates, programmes, and who stands in for whom. Each is
 * `tables/<table>.jsonl` like the other table files (export-tables.ts, which takes them in).
 *
 * The export is no way around a lock (SRC-6, SCP-2): a page of rows runs as the person who asked for it.
 * - A list of demands for named people is there, with everything of it, only when they are one of them. The other lists are.
 * - Of a source or a proof that names a knowledge file which they may not open only its ids are written, not its words.
 *
 * Left out, each with its reason in `docs/privacy/data-inventory.md`: what only its person reads ("not today", "not now", what somebody skipped),
 * what is there for minutes or a day (an undo, a signature that is being made), how far a job got, and copies of texts that are here already.
 */
import type { OrgTx } from '@nexgile/db'
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>
type Fragment = ReturnType<OrgTx['fragment']>

const afterKey = (after: Row | null, key = 'id') => (after ? (after[key] as string | number) : null)

/** SQL: whether the list of demands `id` of the row `t` is there for the transaction's reader. The rows below a list have no rule of their own. */
const ofOpenList = (tx: OrgTx, id: Fragment): Fragment => tx.fragment`exists (select 1 from demand_lists l where l.org_id = t.org_id and l.id = ${id})`

/** SQL: the same for the row `t` of a demand. */
const ofOpenDemand = (tx: OrgTx, id: Fragment): Fragment => tx.fragment`exists (
          select 1 from demands d join demand_lists l on l.org_id = d.org_id and l.id = d.list_id where d.org_id = t.org_id and d.id = ${id})`

/** SQL: whether the row `t` names a knowledge file that the transaction's reader may not open. */
const isClosedFile = (tx: OrgTx, id: Fragment): Fragment => tx.fragment`(${id} is not null and not exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = ${id}))`

/** Written as `tables/<table>.jsonl`, in this order. */
export const PLAN_TABLE_FILES: Record<string, TableFile> = {
  // project areas: who has a role on a part of a project only (SGN-7), and which features that part is
  spec_project_area_members: {
    columns: ['org_id', 'project_id', 'user_id', 'role', 'added_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_project_area_members')<Row>`
        select t.org_id, t.project_id, t.user_id, t.role, t.added_by, t.created_at, t.updated_at
        from spec_project_area_members t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.user_id) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'user_id')}::uuid))
        order by t.project_id, t.user_id limit ${limit}`,
  },
  spec_project_area_features: {
    columns: ['org_id', 'project_id', 'user_id', 'document_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_project_area_features')<Row>`
        select t.org_id, t.project_id, t.user_id, t.document_id
        from spec_project_area_features t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.user_id, t.document_id) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'user_id')}::uuid, ${afterKey(after, 'document_id')}::uuid))
        order by t.project_id, t.user_id, t.document_id limit ${limit}`,
  },
  // how a project writes: its folders (DOC-7), templates (DOC-5), design categories (DOC-3) and terms (DSI-4). A row of a template or a term without a
  // project is the organisation's
  spec_folders: {
    columns: ['id', 'org_id', 'project_id', 'parent_id', 'position', 'name', 'description', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_folders')<Row>`
        select t.id, t.org_id, t.project_id, t.parent_id, t.position, t.name, t.description, t.created_by, t.created_at, t.updated_at
        from spec_folders t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_folder_items: {
    columns: ['id', 'org_id', 'project_id', 'folder_id', 'spec_id', 'document_id', 'position'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_folder_items')<Row>`
        select t.id, t.org_id, t.project_id, t.folder_id, t.spec_id, t.document_id, t.position
        from spec_folder_items t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_templates: {
    columns: ['id', 'org_id', 'project_id', 'template_type', 'markdown', 'markdown_sha256', 'updated_by', 'created_at', 'updated_at'],
    pageRows: 25,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_templates')<Row>`
        select t.id, t.org_id, t.project_id, t.template_type, t.markdown, t.markdown_sha256, t.updated_by, t.created_at, t.updated_at
        from spec_templates t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_design_categories: {
    columns: ['id', 'org_id', 'project_id', 'name', 'starting_text', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_design_categories')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.starting_text, t.created_by, t.created_at, t.updated_at
        from spec_design_categories t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_terms: {
    columns: [
      'id', 'org_id', 'project_id', 'term', 'term_key', 'language', 'meaning', 'allowed', 'avoid', 'exceptions', 'code_name', 'state', 'source',
      'owner_user_id', 'revision', 'created_by', 'updated_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_terms')<Row>`
        select t.id, t.org_id, t.project_id, t.term, t.term_key, t.language, t.meaning, to_json(t.allowed) as allowed, to_json(t.avoid) as avoid,
          to_json(t.exceptions) as exceptions, t.code_name, t.state, t.source, t.owner_user_id, t.revision, t.created_by, t.updated_by, t.created_at, t.updated_at
        from spec_terms t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  approval_policy_templates: {
    columns: ['id', 'org_id', 'name', 'policy', 'steps', 'updated_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_approval_policy_templates')<Row>`
        select t.id, t.org_id, t.name, t.policy, t.steps, t.updated_by, t.created_at, t.updated_at
        from approval_policy_templates t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // what a document was before Nexgile (JSY-5). The words of a proof, and its name, only when the file may be read, as on the page
  spec_past_versions: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'state', 'origin', 'version_label', 'dated_on', 'dated_at', 'author', 'approved_by', 'approved_on',
      'meaning', 'quote', 'source_name', 'names_left_out', 'proof_file_id', 'proof_file_version', 'proof_file_name', 'proof_sha256', 'proof_url',
      'job_id', 'asked_by', 'created_at', 'taken_over_by', 'taken_over_at', 'proof_removed_at', 'corrected',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_past_versions')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.state, t.origin, t.version_label, to_char(t.dated_on, 'YYYY-MM-DD') as dated_on, t.dated_at, t.author,
          t.approved_by, to_char(t.approved_on, 'YYYY-MM-DD') as approved_on, t.meaning, case when k.hidden then null else t.quote end as quote, t.source_name,
          t.names_left_out, t.proof_file_id, t.proof_file_version, case when k.hidden then null else t.proof_file_name end as proof_file_name, t.proof_sha256,
          t.proof_url, t.job_id, t.asked_by, t.created_at, t.taken_over_by, t.taken_over_at, t.proof_removed_at, to_json(t.corrected) as corrected
        from spec_past_versions t
        cross join lateral (select ${isClosedFile(tx, tx.fragment`t.proof_file_id`)} as hidden) k
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // who was asked to review a phase
  spec_review_requests: {
    columns: ['id', 'org_id', 'project_id', 'spec_id', 'phase', 'requested_by', 'requested_of', 'created_at', 'closed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_review_requests')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.phase, t.requested_by, to_json(t.requested_of) as requested_of, t.created_at, t.closed_at
        from spec_review_requests t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // the features a spec changes (DOC-1), where a guided workflow stands (GRN-1.1), and the rehearsals of a move of data (RPL-2)
  spec_feature_links: {
    columns: ['org_id', 'project_id', 'spec_id', 'document_id', 'created_by', 'created_at', 'update_finish', 'update_state', 'update_reason', 'update_job_id', 'update_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_feature_links')<Row>`
        select t.org_id, t.project_id, t.spec_id, t.document_id, t.created_by, t.created_at, t.update_finish, t.update_state, t.update_reason, t.update_job_id,
          t.update_at
        from spec_feature_links t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'spec_id')}::uuid is null or (t.spec_id, t.document_id) > (${afterKey(after, 'spec_id')}::uuid, ${afterKey(after, 'document_id')}::uuid))
        order by t.spec_id, t.document_id limit ${limit}`,
  },
  spec_workflow_runs: {
    columns: ['org_id', 'project_id', 'workflow', 'state', 'started_by', 'started_at', 'updated_by', 'updated_at', 'dismissed'],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_workflow_runs')<Row>`
        select t.org_id, t.project_id, t.workflow, t.state, t.started_by, t.started_at, t.updated_by, t.updated_at, t.dismissed
        from spec_workflow_runs t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.workflow) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'workflow')}::text))
        order by t.project_id, t.workflow limit ${limit}`,
  },
  spec_migration_rehearsals: {
    columns: ['id', 'org_id', 'project_id', 'spec_id', 'held_on', 'records', 'duration_seconds', 'checks', 'rejected', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_migration_rehearsals')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, to_char(t.held_on, 'YYYY-MM-DD') as held_on, t.records::float8 as records, t.duration_seconds, t.checks,
          t.rejected, t.created_by, t.created_at
        from spec_migration_rehearsals t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // the scope board (SCP-11) and the goals (SCP-14)
  requirement_scope: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'anchor', 'anchor_text', 'anchor_gone_at', 'importance', 'value', 'effort_size', 'effort_days',
      'said_by', 'cut_from', 'decided_by', 'decided_at', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_scope')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.anchor, t.anchor_text, t.anchor_gone_at, t.importance, t.value, t.effort_size,
          t.effort_days::float8 as effort_days, t.said_by, t.cut_from, t.decided_by, t.decided_at, t.created_at
        from requirement_scope t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // the cases that every requirement goes through (DPH-3), and how the requirements stand with them
  requirement_case_lists: {
    columns: ['id', 'org_id', 'project_id', 'entries', 'deleted', 'revision', 'updated_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_case_lists')<Row>`
        select t.id, t.org_id, t.project_id, t.entries, t.deleted, t.revision, t.updated_by, t.created_at, t.updated_at
        from requirement_case_lists t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  requirement_case_states: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'anchor', 'anchor_text', 'anchor_gone_at', 'gone_sha', 'case_id', 'state', 'criteria', 'reason', 'thread_id',
      'source', 'text_sha', 'decided_by', 'decided_at', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_case_states')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.anchor, t.anchor_text, t.anchor_gone_at, t.gone_sha, t.case_id, t.state, t.criteria, t.reason, t.thread_id,
          t.source, t.text_sha, t.decided_by, t.decided_at, t.created_at
        from requirement_case_states t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // that a feature was joined with the spec of the same name (DPH-7); what it takes to undo that is in no export
  feature_joins: {
    columns: ['id', 'org_id', 'project_id', 'feature_id', 'spec_id', 'spec_slug', 'spec_title', 'state', 'ids', 'numbers', 'before_version_id', 'design_id', 'joined_by', 'joined_at', 'taken_back_by', 'taken_back_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_joins')<Row>`
        select t.id, t.org_id, t.project_id, t.feature_id, t.spec_id, t.spec_slug, t.spec_title, t.state, t.ids, t.numbers, t.before_version_id, t.design_id, t.joined_by, t.joined_at,
          t.taken_back_by, t.taken_back_at, t.created_at
        from feature_joins t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // on which parts of the map a person put a feature (DGN-4)
  feature_map_places: {
    columns: ['document_id', 'org_id', 'project_id', 'lives', 'not_here', 'version', 'said_by', 'said_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feature_map_places')<Row>`
        select t.document_id, t.org_id, t.project_id, t.lives, t.not_here, t.version, t.said_by, t.said_at, t.created_at
        from feature_map_places t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'document_id')}::uuid is null or t.document_id > ${afterKey(after, 'document_id')}::uuid)
        order by t.document_id limit ${limit}`,
  },
  requirement_needs: {
    columns: ['org_id', 'requirement_id', 'needs_id', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_needs')<Row>`
        select t.org_id, t.requirement_id, t.needs_id, t.created_by, t.created_at
        from requirement_needs t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'requirement_id')}::uuid is null or (t.requirement_id, t.needs_id) > (${afterKey(after, 'requirement_id')}::uuid, ${afterKey(after, 'needs_id')}::uuid))
        order by t.requirement_id, t.needs_id limit ${limit}`,
  },
  scope_plans: {
    columns: ['id', 'org_id', 'project_id', 'spec_id', 'release_id', 'capacity_days', 'until_date', 'updated_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_scope_plans')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.release_id, t.capacity_days::float8 as capacity_days, to_char(t.until_date, 'YYYY-MM-DD') as until_date,
          t.updated_by, t.created_at, t.updated_at
        from scope_plans t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  project_goals: {
    columns: ['id', 'org_id', 'project_id', 'number', 'words', 'document_id', 'gone_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_project_goals')<Row>`
        select t.id, t.org_id, t.project_id, t.number, t.words, t.document_id, t.gone_at, t.created_at
        from project_goals t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  goal_changes: {
    columns: ['id', 'org_id', 'project_id', 'goal_id', 'was', 'now', 'changed_by', 'changed_at', 'reason', 'reason_by', 'reason_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_goal_changes')<Row>`
        select t.id, t.org_id, t.project_id, t.goal_id, t.was, t.now, t.changed_by, t.changed_at, t.reason, t.reason_by, t.reason_at, t.created_at
        from goal_changes t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  requirement_goals: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'anchor', 'anchor_text', 'anchor_gone_at', 'goal_id', 'status', 'source', 'reason', 'goal_words',
      'created_by', 'created_at', 'decided_by', 'decided_at', 'outcome', 'outcome_sha', 'importance_before', 'kept_items',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_goals')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.anchor, t.anchor_text, t.anchor_gone_at, t.goal_id, t.status, t.source, t.reason, t.goal_words,
          t.created_by, t.created_at, t.decided_by, t.decided_at, t.outcome, t.outcome_sha, t.importance_before, to_json(t.kept_items) as kept_items
        from requirement_goals t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // questions to people, and what each of them answered (SCP-6)
  question_sets: {
    columns: [
      'id', 'org_id', 'project_id', 'state', 'title', 'intro', 'for_role', 'due_on', 'created_by', 'created_at', 'updated_at', 'sent_by', 'sent_at',
      'closed_by', 'closed_at', 'told_done_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_question_sets')<Row>`
        select t.id, t.org_id, t.project_id, t.state, t.title, t.intro, t.for_role, to_char(t.due_on, 'YYYY-MM-DD') as due_on, t.created_by, t.created_at, t.updated_at,
          t.sent_by, t.sent_at, t.closed_by, t.closed_at, t.told_done_at
        from question_sets t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  question_set_questions: {
    columns: ['id', 'org_id', 'set_id', 'position', 'kind', 'body', 'help', 'options', 'unit', 'becomes', 'same_key', 'document_id', 'open_point_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_question_set_questions')<Row>`
        select t.id, t.org_id, t.set_id, t.position, t.kind, t.body, t.help, to_json(t.options) as options, t.unit, t.becomes, t.same_key, t.document_id, t.open_point_id
        from question_set_questions t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  question_set_people: {
    columns: ['id', 'org_id', 'set_id', 'user_id', 'email', 'outside', 'asked_by', 'passed_by', 'created_at', 'ended_at', 'reminders', 'reminded_at', 'finished_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_question_set_people')<Row>`
        select t.id, t.org_id, t.set_id, t.user_id, t.email::text as email, t.outside, t.asked_by, t.passed_by, t.created_at, t.ended_at, t.reminders, t.reminded_at,
          t.finished_at
        from question_set_people t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  question_asks: {
    columns: [
      'id', 'org_id', 'set_id', 'question_id', 'person_id', 'state', 'chosen', 'other', 'number', 'words', 'note', 'value_key', 'passed_to',
      'passed_to_user', 'answered_at', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_question_asks')<Row>`
        select t.id, t.org_id, t.set_id, t.question_id, t.person_id, t.state, to_json(t.chosen) as chosen, t.other, t.number::float8 as number, t.words, t.note,
          t.value_key, t.passed_to, t.passed_to_user, t.answered_at, t.created_at
        from question_asks t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  question_outcomes: {
    columns: ['id', 'org_id', 'project_id', 'same_key', 'kind', 'answers_key', 'document_id', 'suggestion_id', 'open_point_id', 'note', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_question_outcomes')<Row>`
        select t.id, t.org_id, t.project_id, t.same_key, t.kind, t.answers_key, t.document_id, t.suggestion_id, t.open_point_id, t.note, t.created_by, t.created_at
        from question_outcomes t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // what a source of a requirement rests on, and what stands there since (requirement_sources has the sources themselves). The rows of a knowledge file
  // have a rule of their own: they are there for who may read it
  requirement_source_files: {
    columns: [
      'source_id', 'org_id', 'project_id', 'file_id', 'passage', 'passage_key', 'state', 'read_better', 'was', 'now_file_id', 'now_version',
      'now_heading_path', 'now_passage', 'now_key', 'now_quote', 'changed_at', 'checked_at', 'told_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_source_files')<Row>`
        select t.source_id, t.org_id, t.project_id, t.file_id, t.passage, t.passage_key, t.state, t.read_better, t.was, t.now_file_id, t.now_version,
          to_json(t.now_heading_path) as now_heading_path, t.now_passage, t.now_key, t.now_quote, t.changed_at, t.checked_at, t.told_at
        from requirement_source_files t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'source_id')}::uuid is null or t.source_id > ${afterKey(after, 'source_id')}::uuid)
        order by t.source_id limit ${limit}`,
  },
  requirement_source_frames: {
    columns: ['source_id', 'org_id', 'project_id', 'frame_id', 'seen_version', 'state', 'now_version', 'differences', 'difference_count', 'changed_at', 'told_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_source_frames')<Row>`
        select t.source_id, t.org_id, t.project_id, t.frame_id, t.seen_version, t.state, t.now_version, t.differences, t.difference_count, t.changed_at, t.told_at
        from requirement_source_frames t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'source_id')}::uuid is null or t.source_id > ${afterKey(after, 'source_id')}::uuid)
        order by t.source_id limit ${limit}`,
  },
  requirement_source_measurements: {
    columns: ['source_id', 'org_id', 'project_id', 'name_key', 'seen', 'limit_value', 'share', 'state', 'now_seen', 'changed_at', 'told_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_source_measurements')<Row>`
        select t.source_id, t.org_id, t.project_id, t.name_key, t.seen, t.limit_value, t.share, t.state, t.now_seen, t.changed_at, t.told_at
        from requirement_source_measurements t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'source_id')}::uuid is null or t.source_id > ${afterKey(after, 'source_id')}::uuid)
        order by t.source_id limit ${limit}`,
  },
  requirement_source_config_rows: {
    columns: [
      'source_id', 'org_id', 'project_id', 'table_id', 'key', 'column_name', 'value', 'taken_on', 'version', 'state', 'now_value', 'now_taken_on',
      'now_version', 'changed_at', 'told_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_source_config_rows')<Row>`
        select t.source_id, t.org_id, t.project_id, t.table_id, t.key, t.column_name, t.value, to_char(t.taken_on, 'YYYY-MM-DD') as taken_on, t.version, t.state,
          t.now_value, to_char(t.now_taken_on, 'YYYY-MM-DD') as now_taken_on, t.now_version, t.changed_at, t.told_at
        from requirement_source_config_rows t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'source_id')}::uuid is null or t.source_id > ${afterKey(after, 'source_id')}::uuid)
        order by t.source_id limit ${limit}`,
  },
  requirement_source_shared: {
    columns: [
      'source_id', 'org_id', 'project_id', 'shared_id', 'version', 'named', 'different_version', 'different_reason', 'different_by', 'different_at',
      'kept_of', 'told_of', 'suggested_version', 'suggestion_id',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_source_shared')<Row>`
        select t.source_id, t.org_id, t.project_id, t.shared_id, t.version, t.named, t.different_version, t.different_reason, t.different_by, t.different_at, t.kept_of,
          t.told_of, t.suggested_version, t.suggestion_id
        from requirement_source_shared t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'source_id')}::uuid is null or t.source_id > ${afterKey(after, 'source_id')}::uuid)
        order by t.source_id limit ${limit}`,
  },
  // requirements that a project published for the other projects (SGN-6)
  shared_requirements: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'anchor', 'anchor_text', 'anchor_gone_at', 'requirement_id', 'title', 'version', 'changed_at',
      'withdrawn_at', 'withdrawn_by', 'withdrawn_note', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_shared_requirements')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.anchor, t.anchor_text, t.anchor_gone_at, t.requirement_id, t.title, t.version, t.changed_at, t.withdrawn_at,
          t.withdrawn_by, t.withdrawn_note, t.created_at
        from shared_requirements t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  shared_requirement_versions: {
    columns: ['shared_id', 'version', 'org_id', 'project_id', 'requirement_id', 'title', 'level', 'markdown', 'note', 'published_by', 'published_at'],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_shared_requirement_versions')<Row>`
        select t.shared_id, t.version, t.org_id, t.project_id, t.requirement_id, t.title, t.level, t.markdown, t.note, t.published_by, t.published_at
        from shared_requirement_versions t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'shared_id')}::uuid is null or (t.shared_id, t.version) > (${afterKey(after, 'shared_id')}::uuid, ${afterKey(after, 'version')}::int))
        order by t.shared_id, t.version limit ${limit}`,
  },
  // the demands of tenders, contracts and regulations with the answers to them (SCP-1, SCP-2, SCP-7). A list for named people is there with everything of
  // it when the person who exports is one of them, else nothing of it
  demand_lists: {
    columns: [
      'id', 'org_id', 'project_id', 'name', 'kind', 'edition', 'edition_started_at', 'compared_at', 'same_count', 'revision', 'created_by',
      'updated_by', 'created_at', 'updated_at', 'is_limited', 'file_ids', 'source_url', 'source_on',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_demand_lists')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.kind, t.edition, t.edition_started_at, t.compared_at, t.same_count, t.revision, t.created_by, t.updated_by,
          t.created_at, t.updated_at, t.is_limited, to_json(t.file_ids) as file_ids, t.source_url, to_char(t.source_on, 'YYYY-MM-DD') as source_on
        from demand_lists t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  demand_list_members: {
    columns: ['org_id', 'list_id', 'user_id', 'added_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_demand_list_members')<Row>`
        select t.org_id, t.list_id, t.user_id, t.added_by, t.created_at
        from demand_list_members t
        where t.org_id = ${tx.orgId} and ${ofOpenList(tx, tx.fragment`t.list_id`)}
          and (${afterKey(after, 'list_id')}::uuid is null or (t.list_id, t.user_id) > (${afterKey(after, 'list_id')}::uuid, ${afterKey(after, 'user_id')}::uuid))
        order by t.list_id, t.user_id limit ${limit}`,
  },
  demand_list_projects: {
    columns: ['org_id', 'list_id', 'project_id', 'added_by', 'added_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_demand_list_projects')<Row>`
        select t.org_id, t.list_id, t.project_id, t.added_by, t.added_at
        from demand_list_projects t
        where t.org_id = ${tx.orgId} and ${ofOpenList(tx, tx.fragment`t.list_id`)}
          and (${afterKey(after, 'list_id')}::uuid is null or (t.list_id, t.project_id) > (${afterKey(after, 'list_id')}::uuid, ${afterKey(after, 'project_id')}::uuid))
        order by t.list_id, t.project_id limit ${limit}`,
  },
  demand_sections: {
    columns: [
      'id', 'org_id', 'list_id', 'edition', 'position', 'file_id', 'file_version', 'heading_path', 'title', 'text_hash', 'chars', 'places', 'read_at',
      'read_by', 'read_user_id', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_demand_sections')<Row>`
        select t.id, t.org_id, t.list_id, t.edition, t.position, t.file_id, t.file_version, to_json(t.heading_path) as heading_path, t.title, t.text_hash, t.chars,
          t.places, t.read_at, t.read_by, t.read_user_id, t.created_at
        from demand_sections t
        where t.org_id = ${tx.orgId} and ${ofOpenList(tx, tx.fragment`t.list_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  demands: {
    columns: [
      'id', 'org_id', 'list_id', 'section_id', 'edition', 'position', 'number', 'number_key', 'body', 'text_key', 'kind', 'heading_path', 'file_id',
      'file_version', 'sheet_row', 'status', 'pending', 'replaces', 'change', 'change_edition', 'previous_number', 'previous_body', 'source',
      'created_by', 'decided_by', 'decided_at', 'created_at', 'updated_at', 'deliverable', 'acceptance', 'has_penalty', 'due_on', 'title',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_demands')<Row>`
        select t.id, t.org_id, t.list_id, t.section_id, t.edition, t.position, t.number, t.number_key, t.body, t.text_key, t.kind,
          to_json(t.heading_path) as heading_path, t.file_id, t.file_version, t.sheet_row, t.status, t.pending, t.replaces, t.change, t.change_edition,
          t.previous_number, t.previous_body, t.source, t.created_by, t.decided_by, t.decided_at, t.created_at, t.updated_at, t.deliverable, t.acceptance,
          t.has_penalty, to_char(t.due_on, 'YYYY-MM-DD') as due_on, t.title
        from demands t
        where t.org_id = ${tx.orgId} and ${ofOpenList(tx, tx.fragment`t.list_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  demand_answers: {
    columns: [
      'org_id', 'project_id', 'demand_id', 'state', 'answer', 'reason', 'owner_user_id', 'due_on', 'note', 'note_detail', 'revision', 'updated_by',
      'created_at', 'updated_at', 'reopened_from', 'accepted_on', 'accepted_proof', 'accepted_by', 'accepted_at', 'state_by', 'state_at', 'recheck_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_demand_answers')<Row>`
        select t.org_id, t.project_id, t.demand_id, t.state, t.answer, t.reason, t.owner_user_id, to_char(t.due_on, 'YYYY-MM-DD') as due_on, t.note, t.note_detail,
          t.revision, t.updated_by, t.created_at, t.updated_at, t.reopened_from, to_char(t.accepted_on, 'YYYY-MM-DD') as accepted_on, t.accepted_proof,
          t.accepted_by, t.accepted_at, t.state_by, t.state_at, t.recheck_at
        from demand_answers t
        where t.org_id = ${tx.orgId} and ${ofOpenDemand(tx, tx.fragment`t.demand_id`)}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.demand_id) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'demand_id')}::uuid))
        order by t.project_id, t.demand_id limit ${limit}`,
  },
  demand_requirements: {
    columns: [
      'id', 'org_id', 'project_id', 'demand_id', 'document_id', 'anchor', 'anchor_text', 'anchor_gone_at', 'status', 'reason', 'source', 'created_by',
      'decided_by', 'decided_at', 'created_at', 'quote',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_demand_requirements')<Row>`
        select t.id, t.org_id, t.project_id, t.demand_id, t.document_id, t.anchor, t.anchor_text, t.anchor_gone_at, t.status, t.reason, t.source, t.created_by,
          t.decided_by, t.decided_at, t.created_at, t.quote
        from demand_requirements t
        where t.org_id = ${tx.orgId} and ${ofOpenDemand(tx, tx.fragment`t.demand_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  control_proofs: {
    columns: ['id', 'org_id', 'project_id', 'demand_id', 'kind', 'title', 'url', 'document_id', 'good_until', 'revision', 'created_by', 'updated_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_control_proofs')<Row>`
        select t.id, t.org_id, t.project_id, t.demand_id, t.kind, t.title, t.url, t.document_id, to_char(t.good_until, 'YYYY-MM-DD') as good_until, t.revision,
          t.created_by, t.updated_by, t.created_at, t.updated_at
        from control_proofs t
        where t.org_id = ${tx.orgId} and ${ofOpenDemand(tx, tx.fragment`t.demand_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  contract_scope_marks: {
    columns: ['id', 'org_id', 'project_id', 'spec_id', 'document_id', 'work_item_id', 'mark', 'change_request_id', 'marked_by', 'marked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_contract_scope_marks')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.document_id, t.work_item_id, t.mark, t.change_request_id, t.marked_by, t.marked_at
        from contract_scope_marks t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // which topics the documents speak of (SCP-12), and the quality targets that the organisation wrote itself (SCP-5)
  organization_topics: {
    columns: ['id', 'org_id', 'content', 'revision', 'created_by', 'updated_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_organization_topics')<Row>`
        select t.id, t.org_id, t.content, t.revision, t.created_by, t.updated_by, t.created_at, t.updated_at
        from organization_topics t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  project_topic_checks: {
    columns: ['org_id', 'project_id', 'systems', 'systems_by', 'systems_at', 'checked_by', 'checked_at', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_project_topic_checks')<Row>`
        select t.org_id, t.project_id, to_json(t.systems) as systems, t.systems_by, t.systems_at, t.checked_by, t.checked_at, t.created_at, t.updated_at
        from project_topic_checks t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or t.project_id > ${afterKey(after, 'project_id')}::uuid)
        order by t.project_id limit ${limit}`,
  },
  project_topics: {
    columns: [
      'org_id', 'project_id', 'topic', 'finding', 'note', 'places', 'checked_by', 'checked_at', 'excluded_reason', 'excluded_by', 'excluded_at',
      'point_id', 'created_at', 'updated_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_project_topics')<Row>`
        select t.org_id, t.project_id, t.topic, t.finding, t.note, t.places, t.checked_by, t.checked_at, t.excluded_reason, t.excluded_by, t.excluded_at, t.point_id,
          t.created_at, t.updated_at
        from project_topics t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.topic) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'topic')}::text))
        order by t.project_id, t.topic limit ${limit}`,
  },
  quality_entries: {
    columns: ['org_id', 'entry_id', 'hidden', 'content', 'revision', 'created_by', 'updated_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_quality_entries')<Row>`
        select t.org_id, t.entry_id, t.hidden, t.content, t.revision, t.created_by, t.updated_by, t.created_at, t.updated_at
        from quality_entries t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'entry_id')}::text is null or t.entry_id > ${afterKey(after, 'entry_id')}::text)
        order by t.entry_id limit ${limit}`,
  },
  // one text for several countries or customers (SCP-10), forks of a product (RPO-15), the places it is live in (RPL-7), and products that become one
  // (RPL-8)
  spec_project_variants: {
    columns: ['org_id', 'project_id', 'dimensions', 'version', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_project_variants')<Row>`
        select t.org_id, t.project_id, t.dimensions, t.version, t.created_at, t.updated_at
        from spec_project_variants t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or t.project_id > ${afterKey(after, 'project_id')}::uuid)
        order by t.project_id limit ${limit}`,
  },
  project_forks: {
    columns: ['org_id', 'project_id', 'repository_id', 'base_id', 'name', 'position', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_project_forks')<Row>`
        select t.org_id, t.project_id, t.repository_id, t.base_id, t.name, t.position, t.created_by, t.created_at
        from project_forks t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'repository_id')}::uuid is null or t.repository_id > ${afterKey(after, 'repository_id')}::uuid)
        order by t.repository_id limit ${limit}`,
  },
  project_places: {
    columns: ['id', 'org_id', 'project_id', 'name', 'group_name', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_project_places')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.group_name, t.created_by, t.created_at, t.updated_at
        from project_places t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  product_merges: {
    columns: ['id', 'org_id', 'project_id', 'name', 'version', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_product_merges')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.version, t.created_by, t.created_at, t.updated_at
        from product_merges t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  product_merge_sides: {
    columns: ['id', 'org_id', 'project_id', 'merge_id', 'side', 'plan_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_product_merge_sides')<Row>`
        select t.id, t.org_id, t.project_id, t.merge_id, t.side, t.plan_id
        from product_merge_sides t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  product_merge_rows: {
    columns: [
      'id', 'org_id', 'project_id', 'merge_id', 'version', 'name', 'choice', 'side', 'reason', 'owner_id', 'decided_by', 'decided_at', 'difference',
      'difference_rules', 'difference_from', 'difference_by', 'difference_at', 'proposal', 'feature_id', 'made_at', 'created_at', 'updated_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_product_merge_rows')<Row>`
        select t.id, t.org_id, t.project_id, t.merge_id, t.version, t.name, t.choice, t.side, t.reason, t.owner_id, t.decided_by, t.decided_at, t.difference,
          t.difference_rules, t.difference_from, t.difference_by, t.difference_at, t.proposal, t.feature_id, t.made_at, t.created_at, t.updated_at
        from product_merge_rows t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  product_merge_features: {
    columns: ['id', 'org_id', 'project_id', 'merge_id', 'row_id', 'side', 'item_id', 'customers', 'since', 'risk', 'cost'],
    page: (tx, after, limit) => tx.named('privacy.export_t_product_merge_features')<Row>`
        select t.id, t.org_id, t.project_id, t.merge_id, t.row_id, t.side, t.item_id, t.customers, t.since, t.risk, t.cost
        from product_merge_features t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // between projects: what one asked another one for (SGN-5), and programmes with their releases and weeks (SGN-4)
  project_requests: {
    columns: [
      'id', 'org_id', 'project_id', 'number', 'item_id', 'spec_id', 'to_project_id', 'to_project_name', 'title', 'need', 'needed_by', 'state',
      'accepted_for', 'answer_item_id', 'refusal_reason', 'created_by', 'sent_at', 'answered_by', 'answered_at', 'closed_at', 'unanswered_noticed_at',
      'version', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_project_requests')<Row>`
        select t.id, t.org_id, t.project_id, t.number, t.item_id, t.spec_id, t.to_project_id, t.to_project_name, t.title, t.need,
          to_char(t.needed_by, 'YYYY-MM-DD') as needed_by, t.state, to_char(t.accepted_for, 'YYYY-MM-DD') as accepted_for, t.answer_item_id, t.refusal_reason,
          t.created_by, t.sent_at, t.answered_by, t.answered_at, t.closed_at, t.unanswered_noticed_at, t.version, t.updated_at
        from project_requests t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  programme_projects: {
    columns: ['org_id', 'programme_id', 'project_id', 'publishes', 'published_by', 'added_by', 'added_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_programme_projects')<Row>`
        select t.org_id, t.programme_id, t.project_id, t.publishes, t.published_by, t.added_by, t.added_at, t.updated_at
        from programme_projects t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'programme_id')}::uuid is null or (t.programme_id, t.project_id) > (${afterKey(after, 'programme_id')}::uuid, ${afterKey(after, 'project_id')}::uuid))
        order by t.programme_id, t.project_id limit ${limit}`,
  },
  programme_releases: {
    columns: ['id', 'org_id', 'programme_id', 'name', 'release_date', 'note', 'state', 'version', 'created_by', 'created_at', 'updated_at', 'frozen_at', 'frozen_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_programme_releases')<Row>`
        select t.id, t.org_id, t.programme_id, t.name, to_char(t.release_date, 'YYYY-MM-DD') as release_date, t.note, t.state, t.version, t.created_by, t.created_at,
          t.updated_at, t.frozen_at, t.frozen_by
        from programme_releases t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  programme_release_projects: {
    columns: [
      'id', 'org_id', 'release_id', 'project_id', 'project_release_id', 'ready_version', 'ready_by', 'left_out', 'updated_at', 'project_name',
      'project_release_name', 'numbers', 'listed', 'published',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_programme_release_projects')<Row>`
        select t.id, t.org_id, t.release_id, t.project_id, t.project_release_id, t.ready_version, t.ready_by, t.left_out, t.updated_at, t.project_name,
          t.project_release_name, t.numbers, t.listed, t.published
        from programme_release_projects t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  programme_weeks: {
    columns: ['id', 'org_id', 'programme_id', 'day', 'numbers', 'previous_id', 'markdown', 'written_by', 'version', 'created_by', 'created_at', 'updated_at', 'sent_at', 'sent_by'],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_programme_weeks')<Row>`
        select t.id, t.org_id, t.programme_id, to_char(t.day, 'YYYY-MM-DD') as day, t.numbers, t.previous_id, t.markdown, t.written_by, t.version, t.created_by,
          t.created_at, t.updated_at, t.sent_at, t.sent_by
        from programme_weeks t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // who stands in for whom (SGN-8), and what somebody looked after when they left (SGN-9)
  person_deputies: {
    columns: ['id', 'org_id', 'user_id', 'deputy_user_id', 'starts_on', 'ends_on', 'time_zone', 'starts_at', 'ends_at', 'project_ids', 'set_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_person_deputies')<Row>`
        select t.id, t.org_id, t.user_id, t.deputy_user_id, to_char(t.starts_on, 'YYYY-MM-DD') as starts_on, to_char(t.ends_on, 'YYYY-MM-DD') as ends_on, t.time_zone,
          t.starts_at, t.ends_at, to_json(t.project_ids) as project_ids, t.set_by, t.created_at, t.updated_at
        from person_deputies t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  handover_things: {
    columns: ['id', 'org_id', 'project_id', 'kind', 'object_id', 'state', 'from_user_id', 'from_name', 'asked_user_id', 'owner_user_id', 'changed_by', 'detail', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_handover_things')<Row>`
        select t.id, t.org_id, t.project_id, t.kind, t.object_id, t.state, t.from_user_id, t.from_name, t.asked_user_id, t.owner_user_id, t.changed_by, t.detail,
          t.created_at, t.updated_at
        from handover_things t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // where approved specs are published (SRC-17). The credential of a place is not even read
  publish_targets: {
    // a day, which its name alone would make unreadable
    exact: ['credential_expires_at'],
    columns: ['id', 'org_id', 'kind', 'name', 'config', 'credential_expires_at', 'problem', 'elsewhere', 'last_checked_at', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_publish_targets')<Row>`
        select t.id, t.org_id, t.kind, t.name, t.config, t.credential_expires_at, t.problem, t.elsewhere, t.last_checked_at, t.created_by, t.created_at, t.updated_at
        from publish_targets t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  publish_projects: {
    columns: ['project_id', 'org_id', 'target_id', 'specs', 'time_zone', 'set_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_publish_projects')<Row>`
        select t.project_id, t.org_id, t.target_id, t.specs, t.time_zone, t.set_by, t.created_at, t.updated_at
        from publish_projects t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or t.project_id > ${afterKey(after, 'project_id')}::uuid)
        order by t.project_id limit ${limit}`,
  },
  published_pages: {
    columns: [
      'id', 'org_id', 'system', 'external_id', 'target_id', 'spec_id', 'document_id', 'title', 'url', 'external_version', 'content_hash', 'files',
      'version_id', 'revision', 'approved_at', 'approvals', 'newer_version', 'published_at', 'created_at', 'seen_version',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_published_pages')<Row>`
        select t.id, t.org_id, t.system, t.external_id, t.target_id, t.spec_id, t.document_id, t.title, t.url, t.external_version, t.content_hash,
          to_json(t.files) as files, t.version_id, t.revision::float8 as revision, t.approved_at, t.approvals, t.newer_version, t.published_at, t.created_at,
          t.seen_version
        from published_pages t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // the look of the organisation's Word files (SGN-3): one row; the template itself is among the objects
  org_word_templates: {
    columns: ['org_id', 'object_id', 'name', 'found', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_word_templates')<Row>`
        select t.org_id, t.object_id, t.name, t.found, t.updated_by, t.updated_at
        from org_word_templates t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'org_id')}::uuid is null or t.org_id > ${afterKey(after, 'org_id')}::uuid)
        order by t.org_id limit ${limit}`,
  },
  // the organisation's rules for repositories (BRN-4), those that new ones start from, and what was started from them (SCP-9)
  org_git_settings: {
    columns: ['org_id', 'agent_reads_person_access', 'repository_name_rule', 'commit_identity', 'commit_identity_required', 'approve_own', 'approvals_open', 'approvals_open_by', 'approvals_open_at', 'code_index_scope', 'repositories_by', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_git_settings')<Row>`
        select t.org_id, t.agent_reads_person_access, t.repository_name_rule, t.commit_identity, t.commit_identity_required, t.approve_own, t.approvals_open, t.approvals_open_by, t.approvals_open_at, t.code_index_scope, t.repositories_by, t.updated_by, t.updated_at
        from org_git_settings t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'org_id')}::uuid is null or t.org_id > ${afterKey(after, 'org_id')}::uuid)
        order by t.org_id limit ${limit}`,
  },
  repository_templates: {
    columns: ['id', 'org_id', 'installation_id', 'full_name', 'purpose', 'usable_by', 'revision', 'created_by', 'updated_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_repository_templates')<Row>`
        select t.id, t.org_id, t.installation_id, t.full_name, t.purpose, t.usable_by, t.revision, t.created_by, t.updated_by, t.created_at, t.updated_at
        from repository_templates t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  repository_creations: {
    columns: [
      'id', 'org_id', 'project_id', 'template_id', 'template_name', 'installation_id', 'full_name', 'host_group_id', 'description', 'state',
      'connection_id', 'work_item_id', 'export_id', 'created_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_repository_creations')<Row>`
        select t.id, t.org_id, t.project_id, t.template_id, t.template_name, t.installation_id, t.full_name, t.host_group_id, t.description, t.state,
          t.connection_id, t.work_item_id, t.export_id, t.created_by, t.created_at, t.updated_at
        from repository_creations t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // AGT-6: the copy of a chat that its owner shared on a work item: the project's from then on, and in no export of the person. Without the steps of its
  // answers: they name pages, files and lines of code by their ids, and the item's page says of them only what its reader may open
  spec_work_item_shared_chats: {
    columns: ['id', 'org_id', 'project_id', 'item_id', 'chat_id', 'title', 'message_count', 'text_chars', 'messages', 'shared_by', 'shared_at'],
    pageRows: 25,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_work_item_shared_chats')<Row>`
        select t.id, t.org_id, t.project_id, t.item_id, t.chat_id, t.title, t.message_count, t.text_chars, (
            select coalesce(jsonb_agg(m.v - 'steps' order by m.i), '[]'::jsonb) from jsonb_array_elements(t.messages) with ordinality as m (v, i)) as messages,
          t.shared_by, t.shared_at
        from spec_work_item_shared_chats t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
}
