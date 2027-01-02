/**
 * The tables of an organisation's specs in its export (SPC-13's part of OPS-07, #1132): projects with their people and
 * repositories, specs, documents, versions, suggestions, comments, where a requirement comes from, work items, approvals
 * with their signatures, differences between code and documents, open points, change requests, releases, the activity, and the guests. Each is
 * `tables/<table>.jsonl` like the other table files (export-tables.ts, which takes them in); the documents themselves are
 * in the archive as Markdown files too (specs/org-export.ts).
 *
 * Left out: the state an editor continues from (`spec_document_versions.state`; the text of the version is there), and
 * the ids of people's own chats with the agent.
 *
 * SRC-6: what is copied from a document system is for the people who may open it there. A page of rows runs as the
 * person who asked for the export: a knowledge document they may not open is left out, with its versions, suggestions
 * and comments, and of a source or a side of an open point that names such a file only its ids are written.
 */
import type { OrgTx } from '@nexgile/db'
import { recordedListIsOpen } from '../specs/controls/frozen.ts'
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>
type Fragment = ReturnType<OrgTx['fragment']>

export const afterKey = (after: Row | null, key = 'id') => (after ? (after[key] as string | number) : null)

/**
 * SQL: whether the transaction's reader may open the document `id` of the row `t` (only a knowledge document can be closed); a row without one is
 * open. A page that only named people may read is not even seen as a document, so the question is whether it is there, not whether it is closed.
 */
export const ofReadableDocument = (tx: OrgTx, id: Fragment): Fragment => tx.fragment`(${id} is null or exists (
          select 1 from spec_documents kd where kd.org_id = t.org_id and kd.id = ${id}
            and (kd.kind <> 'knowledge' or exists (select 1 from knowledge_files kf where kf.org_id = kd.org_id and kf.document_id = kd.id))))`

/** Written as `tables/<table>.jsonl`, in this order. */
export const SPEC_TABLE_FILES: Record<string, TableFile> = {
  spec_projects: {
    columns: [
      'id', 'org_id', 'kind', 'key', 'former_keys', 'name', 'description', 'visibility', 'speaker_names', 'next_item_number', 'created_by', 'archived_at',
      'created_at', 'updated_at', 'settings', 'time_zone', 'places_word', 'scope_settings', 'standards_kinds', 'release_policy', 'figma_ready_only',
      'drift_checks', 'drift_conclusion_on_difference', 'drift_comment', 'drift_fork_prs', 'drift_second_after_days', 'drift_admins_after_days',
      'drift_settings_updated_by', 'new_code_weekly', 'new_code_alert_files', 'new_code_alert_days',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_projects')<Row>`
        select t.id, t.org_id, t.kind, t.key, to_json(t.former_keys) as former_keys, t.name, t.description, t.visibility, t.speaker_names, t.next_item_number,
          t.created_by, t.archived_at, t.created_at, t.updated_at, t.settings, t.time_zone, t.places_word, t.scope_settings,
          to_json(t.standards_kinds) as standards_kinds, t.release_policy, t.figma_ready_only, t.drift_checks, t.drift_conclusion_on_difference,
          t.drift_comment, t.drift_fork_prs, t.drift_second_after_days, t.drift_admins_after_days, t.drift_settings_updated_by, t.new_code_weekly,
          t.new_code_alert_files, t.new_code_alert_days
        from spec_projects t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_project_members: {
    columns: ['org_id', 'project_id', 'user_id', 'role', 'added_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_project_members')<Row>`
        select t.org_id, t.project_id, t.user_id, t.role, t.added_by, t.created_at, t.updated_at
        from spec_project_members t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'project_id')}::uuid is null or (t.project_id, t.user_id) > (${afterKey(after, 'project_id')}::uuid, ${afterKey(after, 'user_id')}::uuid))
        order by t.project_id, t.user_id limit ${limit}`,
  },
  spec_project_repositories: {
    columns: [
      'id', 'org_id', 'project_id', 'git_repository_id', 'specs_root', 'steering_root', 'workspace_id', 'created_by', 'created_at', 'updated_at',
      'code_folders', 'code_areas', 'code_page', 'agent_reads',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_project_repositories')<Row>`
        select t.id, t.org_id, t.project_id, t.git_repository_id, t.specs_root, t.steering_root, t.workspace_id, t.created_by, t.created_at, t.updated_at,
          t.code_folders, t.code_areas, t.code_page, t.agent_reads
        from spec_project_repositories t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  specs: {
    columns: [
      'id', 'org_id', 'project_id', 'slug', 'title', 'type', 'workflow', 'repository_id', 'created_by', 'deleted_at', 'created_at', 'updated_at',
      'approval_policy', 'approval_steps', 'finished_at', 'finish_count',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_specs')<Row>`
        select t.id, t.org_id, t.project_id, t.slug, t.title, t.type, t.workflow, t.repository_id, t.created_by, t.deleted_at, t.created_at, t.updated_at,
          t.approval_policy, t.approval_steps, t.finished_at, t.finish_count
        from specs t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_documents: {
    columns: [
      'id', 'org_id', 'project_id', 'spec_id', 'kind', 'name', 'title', 'markdown', 'markdown_sha256', 'size_bytes', 'revision', 'lock',
      'authors_since_version', 'sources_since_version', 'deleted_at', 'created_at', 'updated_at', 'design_scope', 'export_path', 'repository_id',
      'repository_path', 'approved_version_id', 'skill_source', 'skill_source_version', 'skill_kept_version', 'parent_id', 'position', 'retired_at',
      'reviewed_at', 'design_feature_id', 'text_changed_at', 'former_names', 'behind_since',
    ],
    pageRows: 25,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_documents')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.kind, t.name, t.title, t.markdown, t.markdown_sha256, t.size_bytes, t.revision::float8 as revision, t.lock,
          to_json(t.authors_since_version) as authors_since_version, to_json(t.sources_since_version) as sources_since_version, t.deleted_at, t.created_at,
          t.updated_at, t.design_scope, t.export_path, t.repository_id, t.repository_path, t.approved_version_id, t.skill_source, t.skill_source_version,
          t.skill_kept_version, t.parent_id, t.position, t.retired_at, t.reviewed_at, t.design_feature_id, t.text_changed_at,
          to_json(t.former_names) as former_names, t.behind_since
        from spec_documents t
        where t.org_id = ${tx.orgId} and ${ofReadableDocument(tx, tx.fragment`t.id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_document_shares: {
    columns: ['org_id', 'project_id', 'document_id', 'user_id', 'role', 'shared_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_document_shares')<Row>`
        select t.org_id, t.project_id, t.document_id, t.user_id, t.role, t.shared_by, t.created_at, t.updated_at
        from spec_document_shares t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'document_id')}::uuid is null or (t.document_id, t.user_id) > (${afterKey(after, 'document_id')}::uuid, ${afterKey(after, 'user_id')}::uuid))
        order by t.document_id, t.user_id limit ${limit}`,
  },
  spec_document_versions: {
    columns: [
      'id', 'org_id', 'document_id', 'project_id', 'kind', 'name', 'markdown', 'markdown_sha256', 'created_by', 'source', 'revision', 'size_bytes',
      'authors', 'sources', 'named_by', 'named_at', 'restored_from_version_id', 'created_at', 'requirement_sources', 'text_at',
    ],
    pageRows: 25,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_document_versions')<Row>`
        select t.id, t.org_id, t.document_id, t.project_id, t.kind, t.name, t.markdown, t.markdown_sha256, t.created_by, t.source, t.revision::float8 as revision,
          t.size_bytes, to_json(t.authors) as authors, to_json(t.sources) as sources, t.named_by, t.named_at, t.restored_from_version_id, t.created_at,
          t.requirement_sources, t.text_at
        from spec_document_versions t
        where t.org_id = ${tx.orgId} and ${ofReadableDocument(tx, tx.fragment`t.document_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // PGE-7: `sources` are ids and hashes; the text is the document's
  document_summaries: {
    columns: ['document_id', 'org_id', 'project_id', 'of_kind', 'of_id', 'sources', 'made_by', 'made_at', 'compared_at', 'confirmed_by', 'confirmed_at', 'confirmed_sha256', 'suggesting_since'],
    page: (tx, after, limit) => tx.named('privacy.export_t_document_summaries')<Row>`
        select t.document_id, t.org_id, t.project_id, t.of_kind, t.of_id, t.sources, t.made_by, t.made_at, t.compared_at, t.confirmed_by, t.confirmed_at, t.confirmed_sha256, t.suggesting_since
        from document_summaries t
        where t.org_id = ${tx.orgId} and (${afterKey(after, 'document_id')}::uuid is null or t.document_id > ${afterKey(after, 'document_id')}::uuid)
        order by t.document_id limit ${limit}`,
  },
  // KNW-5: a draft of the agent that nobody kept is for who asked for it alone, and in nobody's export
  spec_drawings: {
    columns: ['id', 'org_id', 'project_id', 'kind', 'title', 'document_id', 'requirement', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_drawings')<Row>`
        select t.id, t.org_id, t.project_id, t.kind, t.title, t.document_id, t.requirement, t.created_by, t.created_at, t.updated_at
        from spec_drawings t
        where t.org_id = ${tx.orgId} and exists (select 1 from spec_drawing_versions v where v.org_id = t.org_id and v.drawing_id = t.id and v.kept_at is not null)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_drawing_versions: {
    columns: ['org_id', 'drawing_id', 'number', 'html', 'is_by_agent', 'note', 'marks', 'reaches', 'slides', 'made_by', 'made_at', 'kept_by', 'kept_at'],
    // a page has at most 2 MB
    pageRows: 10,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_drawing_versions')<Row>`
        select t.org_id, t.drawing_id, t.number, t.html, t.is_by_agent, t.note, t.marks, t.reaches, t.slides, t.made_by, t.made_at, t.kept_by, t.kept_at
        from spec_drawing_versions t
        where t.org_id = ${tx.orgId} and t.kept_at is not null
          and (${afterKey(after, 'drawing_id')}::uuid is null or (t.drawing_id, t.number) > (${afterKey(after, 'drawing_id')}::uuid, ${afterKey(after, 'number')}::int))
        order by t.drawing_id, t.number limit ${limit}`,
  },
  spec_drawing_comments: {
    columns: ['id', 'org_id', 'drawing_id', 'version', 'body', 'place', 'author_id', 'created_at', 'done_by', 'done_at'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_drawing_comments')<Row>`
        select t.id, t.org_id, t.drawing_id, t.version, t.body, t.place, t.author_id, t.created_at, t.done_by, t.done_at
        from spec_drawing_comments t
        where t.org_id = ${tx.orgId} and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_suggestions: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'author_user_id', 'source', 'source_ref', 'source_key', 'kind', 'anchor', 'before_text', 'after_text',
      'after_sha256', 'truncated', 'note', 'decision_note', 'status', 'marks_seen_at', 'decided_by', 'decided_at', 'created_at', 'updated_at',
      'answers_thread_id', 'undo', 'settles_thread_ids', 'accepted_text',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_suggestions')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.author_user_id, t.source, t.source_ref, t.source_key, t.kind, t.anchor, t.before_text, t.after_text,
          t.after_sha256, t.truncated, t.note, t.decision_note, t.status, t.marks_seen_at, t.decided_by, t.decided_at, t.created_at, t.updated_at,
          t.answers_thread_id, t.undo, to_json(t.settles_thread_ids) as settles_thread_ids, t.accepted_text
        from spec_suggestions t
        where t.org_id = ${tx.orgId} and ${ofReadableDocument(tx, tx.fragment`t.document_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_comment_threads: {
    columns: [
      'id', 'project_id', 'document_id', 'org_id', 'anchor', 'status', 'orphaned_at', 'resolved_at', 'created_at', 'updated_at', 'created_by',
      'resolved_by', 'agent_rating', 'rated_at', 'rated_skill_ids', 'rated_by', 'members_only', 'kind', 'kind_set_at', 'offer', 'other',
      'not_a_problem', 'settled_by', 'asked_by', 'asked_at', 'offer_by', 'flag', 'kept',
    ],
    // RVW-1: of the place a finding contradicts only which it is: its words are in a text that the reader may not be able to open. SOU-2: nor what a flag says of it
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_comment_threads')<Row>`
        select t.id, t.project_id, t.document_id, t.org_id, t.anchor, t.status, t.orphaned_at, t.resolved_at, t.created_at, t.updated_at, t.created_by,
          t.resolved_by, t.agent_rating, t.rated_at, to_json(t.rated_skill_ids) as rated_skill_ids, t.rated_by, t.members_only, t.kind, t.kind_set_at, t.offer,
          t.other - '{quote,range,offer}'::text[] as other, t.not_a_problem, t.settled_by,
          t.asked_by, t.asked_at, t.offer_by, case when t.other is null then t.flag else t.flag - '{says,wrote}'::text[] end as flag, t.kept
        from spec_comment_threads t
        where t.org_id = ${tx.orgId} and ${ofReadableDocument(tx, tx.fragment`t.document_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_comments: {
    columns: ['id', 'org_id', 'thread_id', 'author_user_id', 'source', 'source_ref', 'body', 'mentions', 'edited_at', 'deleted_at', 'created_at', 'verdict', 'read_places', 'might_know'],
    // RVW-6: of the places that an answer of the agent rests on only which they are, as above
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_comments')<Row>`
        select t.id, t.org_id, t.thread_id, t.author_user_id, t.source, t.source_ref, t.body, to_json(t.mentions) as mentions, t.edited_at, t.deleted_at,
          t.created_at, t.verdict, (select jsonb_agg(p - '{quote,range,offer}'::text[] order by i) from jsonb_array_elements(t.read_places) with ordinality as x(p, i)) as read_places,
          t.might_know
        from spec_comments t
        where t.org_id = ${tx.orgId} and exists (select 1 from spec_comment_threads h where h.org_id = t.org_id and h.id = t.thread_id and ${ofReadableDocument(tx, tx.fragment`h.document_id`)})
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_attachments: {
    columns: [
      'id', 'org_id', 'project_id', 'target_type', 'target_id', 'document_id', 'content_type', 'size_bytes', 'sha256', 'width', 'height', 'created_at',
      'deleted_at', 'wireframe_id', 'wireframe_version', 'name', 'created_by', 'object_id',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_attachments')<Row>`
        select t.id, t.org_id, t.project_id, t.target_type, t.target_id, t.document_id, t.content_type, t.size_bytes::float8 as size_bytes, t.sha256, t.width,
          t.height, t.created_at, t.deleted_at, t.wireframe_id, t.wireframe_version, t.name, t.created_by, t.object_id
        from spec_attachments t
        where t.org_id = ${tx.orgId} and ${ofReadableDocument(tx, tx.fragment`t.document_id`)}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  requirement_sources: {
    columns: [
      'id', 'org_id', 'project_id', 'document_id', 'anchor', 'anchor_text', 'anchor_gone_at', 'kind', 'file_id', 'file_version', 'missing_file_id',
      'ref_id', 'url', 'label', 'heading_path', 'quote', 'quote_sha256', 'origin', 'suggestion_id', 'text_changed', 'source', 'source_ref', 'created_by',
      'created_at', 'activated_at', 'removed_at', 'removed_by', 'wording_key', 'confirmed_at', 'confirmed_by', 'confirm_note',
      'valid_from', 'valid_to', 'valid_set_at', 'valid_set_by', 'said_by', 'said_at', 'passage_removed_at', 'part',
      'read_as', 'read_as_by', 'read_as_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_sources')<Row>`
        select t.id, t.org_id, t.project_id, t.document_id, t.anchor, t.anchor_text, t.anchor_gone_at, t.kind, t.file_id, t.file_version, t.missing_file_id,
          t.ref_id, case when k.hidden then null else t.url end as url, case when k.hidden then null else t.label end as label,
          case when k.hidden then null else to_json(t.heading_path) end as heading_path, case when k.hidden then null else t.quote end as quote,
          case when k.hidden then null else t.quote_sha256 end as quote_sha256, t.origin, t.suggestion_id, t.text_changed, t.source, t.source_ref, t.created_by,
          t.created_at, t.activated_at, t.removed_at, t.removed_by, t.wording_key, t.confirmed_at, t.confirmed_by, t.confirm_note,
          case when k.hidden then null else to_char(t.valid_from, 'YYYY-MM-DD') end as valid_from,
          case when k.hidden then null else to_char(t.valid_to, 'YYYY-MM-DD') end as valid_to, t.valid_set_at, t.valid_set_by, t.said_by, t.said_at,
          t.passage_removed_at, case when k.hidden then null else t.part end as part, case when k.hidden then null else t.read_as end as read_as, t.read_as_by, t.read_as_at
        from requirement_sources t
        cross join lateral (select t.file_id is not null and not exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id) as hidden) k
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  requirement_source_code: {
    columns: [
      'source_id', 'org_id', 'project_id', 'repository_id', 'repository', 'path', 'line_from', 'line_to', 'commit_sha', 'blob_sha', 'routine', 'part',
      'lines', 'state', 'checked_at', 'created_at', 'updated_at', 'seen_commit_sha', 'now_path', 'now_commit_sha', 'now_line_from', 'now_line_to',
      'now_lines', 'changed_at', 'commit_gone', 'test_state',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_requirement_source_code')<Row>`
        select t.source_id, t.org_id, t.project_id, t.repository_id, t.repository, t.path, t.line_from, t.line_to, t.commit_sha, t.blob_sha, t.routine, t.part,
          t.lines, t.state, t.checked_at, t.created_at, t.updated_at, t.seen_commit_sha, t.now_path, t.now_commit_sha, t.now_line_from, t.now_line_to,
          t.now_lines, t.changed_at, t.commit_gone, t.test_state
        from requirement_source_code t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'source_id')}::uuid is null or t.source_id > ${afterKey(after, 'source_id')}::uuid)
        order by t.source_id limit ${limit}`,
  },
  spec_project_phases: {
    columns: ['id', 'org_id', 'project_id', 'name', 'position', 'start_date', 'target_date', 'note', 'from_past', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_project_phases')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.position, to_char(t.start_date, 'YYYY-MM-DD') as start_date,
          to_char(t.target_date, 'YYYY-MM-DD') as target_date, t.note, t.from_past, t.created_by, t.created_at, t.updated_at
        from spec_project_phases t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_work_item_statuses: {
    columns: ['id', 'org_id', 'project_id', 'category', 'name', 'position', 'is_default', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_work_item_statuses')<Row>`
        select t.id, t.org_id, t.project_id, t.category, t.name, t.position, t.is_default, t.created_at, t.updated_at
        from spec_work_item_statuses t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  work_items: {
    columns: [
      'id', 'org_id', 'project_id', 'spec_id', 'number', 'status', 'priority', 'type', 'parent_id', 'phase_id', 'start_date', 'due_date', 'requirement_ids',
      'blocked_source', 'canceled_from', 'task_ref', 'order_key', 'detached_at', 'pending_link', 'created_at', 'updated_at', 'version', 'title', 'purpose',
      'acceptance', 'out_of_scope', 'blocked_reason', 'assignee_user_id', 'blocked_by', 'created_by', 'status_id', 'canceled_from_status_id', 'model_word', 'from_past',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_items')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.number, t.status, t.priority, t.type, t.parent_id, t.phase_id,
          to_char(t.start_date, 'YYYY-MM-DD') as start_date, to_char(t.due_date, 'YYYY-MM-DD') as due_date, to_json(t.requirement_ids) as requirement_ids,
          t.blocked_source, t.canceled_from, t.task_ref, t.order_key, t.detached_at, t.pending_link, t.created_at, t.updated_at, t.version, t.title, t.purpose,
          t.acceptance, t.out_of_scope, t.blocked_reason, t.assignee_user_id, t.blocked_by, t.created_by, t.status_id, t.canceled_from_status_id, t.model_word, t.from_past
        from work_items t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  work_item_dependencies: {
    columns: ['org_id', 'project_id', 'item_id', 'waits_for_id', 'origin', 'created_at', 'created_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_dependencies')<Row>`
        select t.org_id, t.project_id, t.item_id, t.waits_for_id, t.origin, t.created_at, t.created_by
        from work_item_dependencies t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'item_id')}::uuid is null or (t.item_id, t.waits_for_id) > (${afterKey(after, 'item_id')}::uuid, ${afterKey(after, 'waits_for_id')}::uuid))
        order by t.item_id, t.waits_for_id limit ${limit}`,
  },
  work_item_labels: {
    columns: ['id', 'org_id', 'project_id', 'name', 'colour', 'created_at', 'created_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_labels')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.colour, t.created_at, t.created_by
        from work_item_labels t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  work_item_label_links: {
    columns: ['org_id', 'item_id', 'label_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_label_links')<Row>`
        select t.org_id, t.item_id, t.label_id
        from work_item_label_links t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'item_id')}::uuid is null or (t.item_id, t.label_id) > (${afterKey(after, 'item_id')}::uuid, ${afterKey(after, 'label_id')}::uuid))
        order by t.item_id, t.label_id limit ${limit}`,
  },
  work_item_links: {
    columns: ['id', 'org_id', 'project_id', 'item_id', 'kind', 'ref', 'origin', 'created_at', 'unlinked_at', 'created_by', 'unlinked_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_links')<Row>`
        select t.id, t.org_id, t.project_id, t.item_id, t.kind, t.ref, t.origin, t.created_at, t.unlinked_at, t.created_by, t.unlinked_by
        from work_item_links t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  work_item_comments: {
    columns: ['id', 'org_id', 'project_id', 'item_id', 'source', 'created_at', 'updated_at', 'author_user_id', 'body', 'source_ref'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_comments')<Row>`
        select t.id, t.org_id, t.project_id, t.item_id, t.source, t.created_at, t.updated_at, t.author_user_id, t.body, t.source_ref
        from work_item_comments t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // CWK-2: what people asked cloud runs to change
  work_item_run_changes: {
    columns: ['org_id', 'run_id', 'round', 'text', 'asked_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_run_changes')<Row>`
        select t.org_id, t.run_id, t.round, t.text, t.asked_by, t.created_at
        from work_item_run_changes t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'run_id')}::uuid is null or (t.run_id, t.round) > (${afterKey(after, 'run_id')}::uuid, ${afterKey(after, 'round')}::int))
        order by t.run_id, t.round limit ${limit}`,
  },
  work_item_events: {
    columns: ['id', 'org_id', 'project_id', 'item_id', 'source', 'field', 'old', 'new', 'old_words', 'at', 'source_ref', 'actor_user_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_work_item_events')<Row>`
        select t.id, t.org_id, t.project_id, t.item_id, t.source, t.field, t.old, t.new, t.old_words, t.at, t.source_ref, t.actor_user_id
        from work_item_events t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_phase_approvals: {
    columns: [
      'id', 'org_id', 'project_id', 'spec_id', 'phase', 'source', 'version_id', 'revision', 'step_id', 'step_name', 'created_at', 'withdrawn_at',
      'withdraw_reason', 'changed_told_at', 'contracts', 'guest_domain', 'signed_name', 'for_user_id', 'as_deputy', 'user_id', 'withdrawn_by', 'note',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_phase_approvals')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.phase, t.source, t.version_id, t.revision::float8 as revision, t.step_id, t.step_name, t.created_at,
          t.withdrawn_at, t.withdraw_reason, t.changed_told_at, t.contracts, t.guest_domain, t.signed_name, t.for_user_id, t.as_deputy, t.user_id,
          t.withdrawn_by, t.note
        from spec_phase_approvals t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  approval_signatures: {
    columns: [
      'id', 'org_id', 'project_id', 'spec_id', 'phase', 'approval_id', 'meaning', 'signed_at', 'signed_local', 'time_zone', 'method', 'proved_at',
      'session_id', 'document_id', 'version_id', 'revision', 'text_sha256', 'contracts', 'seal', 'seal_key', 'printed_name', 'guest_domain', 'signed_for',
      'user_id',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_approval_signatures')<Row>`
        select t.id, t.org_id, t.project_id, t.spec_id, t.phase, t.approval_id, t.meaning, t.signed_at, t.signed_local, t.time_zone, t.method, t.proved_at,
          t.session_id, t.document_id, t.version_id, t.revision::float8 as revision, t.text_sha256, t.contracts, encode(t.seal, 'hex') as seal, t.seal_key,
          t.printed_name, t.guest_domain, t.signed_for, t.user_id
        from approval_signatures t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_phase_reopens: {
    columns: [
      'change_request_id', 'urgent_fix_id', 'id', 'org_id', 'project_id', 'spec_id', 'phase', 'source', 'cause', 'step_name', 'thread_id', 'phases',
      'created_at', 'reopened_by', 'for_user_id', 'reason',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_phase_reopens')<Row>`
        select t.change_request_id, t.urgent_fix_id, t.id, t.org_id, t.project_id, t.spec_id, t.phase, t.source, t.cause, t.step_name, t.thread_id,
          to_json(t.phases) as phases, t.created_at, t.reopened_by, t.for_user_id, t.reason
        from spec_phase_reopens t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // LRN-5: who recommended a proposal of Improve our skills that they may not accept
  skill_proposal_recommendations: {
    columns: ['org_id', 'proposal_id', 'user_id', 'project_id', 'created_at'],
    pageRows: 1000,
    page: (tx, after, limit) => tx.named('privacy.export_t_skill_proposal_recommendations')<Row>`
        select t.org_id, t.proposal_id, t.user_id, t.project_id, t.created_at
        from skill_proposal_recommendations t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'proposal_id')}::uuid is null or (t.proposal_id, t.user_id) > (${afterKey(after, 'proposal_id')}::uuid, ${afterKey(after, 'user_id')}::uuid))
        order by t.proposal_id, t.user_id limit ${limit}`,
  },
  // LRN-4: what an agent proposed for the skills and automations, and what became of it
  skill_proposals: {
    columns: [
      'id', 'org_id', 'project_id', 'kind', 'skill_id', 'automation_id', 'run_id', 'for_user_id', 'name', 'saw', 'seen', 'change', 'evidence', 'places', 'people',
      'days', 'state', 'reason', 'decided_by', 'decided_at', 'created_at', 'version_id', 'before_version_id', 'made_skill_id', 'made_automation_id', 'sent_at', 'sent_by', 'helped',
    ],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_skill_proposals')<Row>`
        select t.id, t.org_id, t.project_id, t.kind, t.skill_id, t.automation_id, t.run_id, t.for_user_id, t.name, t.saw, t.seen, t.change, t.evidence, t.places,
          t.people, t.days, t.state, t.reason, t.decided_by, t.decided_at, t.created_at, t.version_id, t.before_version_id, t.made_skill_id, t.made_automation_id, t.sent_at, t.sent_by, t.helped
        from skill_proposals t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // DFT-1: where code and documents say different things, with what was decided
  drift_differences: {
    columns: [
      'id', 'org_id', 'project_id', 'number', 'question', 'state', 'before_merge', 'sides', 'since', 'pr_repository_id', 'pr_number',
      'pr_title', 'pr_author', 'pr_merged_at', 'responsible_user_id', 'responsible_why', 'opinion_side', 'opinion_reason', 'asked_user_id', 'asked_by',
      'asked_at', 'asked_words', 'decided_by', 'decided_at', 'decide_reason', 'right_position', 'work_item_id', 'suggestion_ids', 'ended_at', 'ended_why', 'same_as',
      'ended_repository_id', 'ended_commit', 'ended_document_id', 'ended_revision', 'told_at', 'version', 'created_at', 'updated_at', 'made_item_id',
      'changes_job_id', 'changes_problem', 'reopened_by', 'reopened_at', 'responsible_document_id', 'responsible_at', 'responsible_by', 'responsible_words', 'waits_since', 'open_point_id',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_drift_differences')<Row>`
        select t.id, t.org_id, t.project_id, t.number, t.question, t.state, t.before_merge, to_json(t.sides) as sides, t.since, t.pr_repository_id,
          t.pr_number, t.pr_title, t.pr_author, t.pr_merged_at, t.responsible_user_id, t.responsible_why, t.opinion_side, t.opinion_reason, t.asked_user_id,
          t.asked_by, t.asked_at, t.asked_words, t.decided_by, t.decided_at, t.decide_reason, t.right_position, t.work_item_id, to_json(t.suggestion_ids) as suggestion_ids,
          t.ended_at, t.ended_why, t.same_as, t.ended_repository_id, t.ended_commit, t.ended_document_id, t.ended_revision::int as ended_revision, t.told_at,
          t.version, t.created_at, t.updated_at, t.made_item_id, t.changes_job_id, t.changes_problem, t.reopened_by, t.reopened_at,
          t.responsible_document_id, t.responsible_at, t.responsible_by, t.responsible_words, t.waits_since, t.open_point_id
        from drift_differences t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  drift_difference_places: {
    columns: [
      'org_id', 'project_id', 'difference_id', 'position', 'kind', 'document_id', 'anchor', 'anchor_text', 'repository_id', 'commit_sha', 'path',
      'line_from', 'line_to', 'names', 'shapes', 'says', 'value', 'since', 'by_user_id', 'by_name', 'changed_at', 'gone_at', 'thread_id',
      'change_for', 'change_commit', 'change_author', 'change_words', 'change_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_drift_difference_places')<Row>`
        select t.org_id, t.project_id, t.difference_id, t.position, t.kind, t.document_id, t.anchor, t.anchor_text, t.repository_id, t.commit_sha, t.path,
          t.line_from, t.line_to, to_json(t.names) as names, to_json(t.shapes) as shapes, t.says, t.value, t.since, t.by_user_id, t.by_name, t.changed_at,
          t.gone_at, t.thread_id, t.change_for, t.change_commit, t.change_author, t.change_words, t.change_at
        from drift_difference_places t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'difference_id')}::uuid is null or (t.difference_id, t.position) > (${afterKey(after, 'difference_id')}::uuid, ${afterKey(after, 'position')}::smallint))
        order by t.difference_id, t.position limit ${limit}`,
  },
  drift_difference_asks: {
    columns: ['org_id', 'project_id', 'difference_id', 'user_id', 'why', 'asked_at', 'told_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_drift_difference_asks')<Row>`
        select t.org_id, t.project_id, t.difference_id, t.user_id, t.why, t.asked_at, t.told_at
        from drift_difference_asks t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'difference_id')}::uuid is null or (t.difference_id, t.user_id) > (${afterKey(after, 'difference_id')}::uuid, ${afterKey(after, 'user_id')}::uuid))
        order by t.difference_id, t.user_id limit ${limit}`,
  },
  drift_difference_findings: {
    columns: [
      'id', 'org_id', 'project_id', 'difference_id', 'found_by', 'source_key', 'user_id', 'repository_id', 'commit_sha', 'pr_number', 'found_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_drift_difference_findings')<Row>`
        select t.id, t.org_id, t.project_id, t.difference_id, t.found_by, t.source_key, t.user_id, t.repository_id, t.commit_sha, t.pr_number, t.found_at
        from drift_difference_findings t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  open_points: {
    columns: [
      'id', 'org_id', 'project_id', 'number', 'kind', 'state', 'title', 'note', 'assumed', 'how_to_check', 'if_wrong', 'rule_id', 'rule_ref', 'rule_text',
      'rule_key', 'evidence_keys', 'verdict', 'bug_id', 'wording_suggestion_id', 'owner_user_id', 'due_on', 'due_soon_for', 'overdue_for', 'changes_job_id',
      'relied_on_by', 'test_item_id', 'chosen_side', 'decision', 'reason', 'decided_by', 'decided_at', 'source', 'source_ref', 'created_by', 'created_at',
      'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_open_points')<Row>`
        select t.id, t.org_id, t.project_id, t.number, t.kind, t.state, t.title, t.note, t.assumed, t.how_to_check, t.if_wrong, t.rule_id, t.rule_ref, t.rule_text,
          t.rule_key, to_json(t.evidence_keys) as evidence_keys, t.verdict, t.bug_id, t.wording_suggestion_id, t.owner_user_id,
          to_char(t.due_on, 'YYYY-MM-DD') as due_on, to_char(t.due_soon_for, 'YYYY-MM-DD') as due_soon_for, to_char(t.overdue_for, 'YYYY-MM-DD') as overdue_for,
          t.changes_job_id, t.relied_on_by, t.test_item_id, t.chosen_side, t.decision, t.reason, t.decided_by, t.decided_at, t.source, t.source_ref,
          t.created_by, t.created_at, t.updated_at
        from open_points t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  open_point_sides: {
    columns: [
      'id', 'org_id', 'project_id', 'point_id', 'position', 'kind', 'file_id', 'file_version', 'document_id', 'ref_id', 'url', 'label', 'heading_path',
      'quote', 'quote_sha256', 'passage_keys', 'dated_on', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_open_point_sides')<Row>`
        select t.id, t.org_id, t.project_id, t.point_id, t.position, t.kind, t.file_id, t.file_version, t.document_id, t.ref_id,
          case when k.hidden then null else t.url end as url, case when k.hidden then null else t.label end as label,
          case when k.hidden then null else to_json(t.heading_path) end as heading_path, case when k.hidden then null else t.quote end as quote,
          case when k.hidden then null else t.quote_sha256 end as quote_sha256, to_json(t.passage_keys) as passage_keys,
          to_char(t.dated_on, 'YYYY-MM-DD') as dated_on, t.created_at
        from open_point_sides t
        cross join lateral (select t.file_id is not null and not exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id) as hidden) k
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  open_point_code: {
    columns: [
      'org_id', 'project_id', 'point_id', 'position', 'repository_id', 'repository', 'path', 'line_from', 'line_to', 'commit_sha', 'lines', 'created_at', 'gone_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_open_point_code')<Row>`
        select t.org_id, t.project_id, t.point_id, t.position, t.repository_id, t.repository, t.path, t.line_from, t.line_to, t.commit_sha, t.lines, t.created_at, t.gone_at
        from open_point_code t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'point_id')}::uuid is null or (t.point_id, t.position) > (${afterKey(after, 'point_id')}::uuid, ${afterKey(after, 'position')}::smallint))
        order by t.point_id, t.position limit ${limit}`,
  },
  open_point_links: {
    columns: ['id', 'org_id', 'project_id', 'point_id', 'spec_id', 'document_id', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_open_point_links')<Row>`
        select t.id, t.org_id, t.project_id, t.point_id, t.spec_id, t.document_id, t.created_by, t.created_at
        from open_point_links t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  open_point_events: {
    columns: ['id', 'org_id', 'project_id', 'point_id', 'event', 'body', 'reason', 'side_id', 'person_id', 'due_on', 'source', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_open_point_events')<Row>`
        select t.id, t.org_id, t.project_id, t.point_id, t.event, t.body, t.reason, t.side_id, t.person_id, to_char(t.due_on, 'YYYY-MM-DD') as due_on, t.source,
          t.created_by, t.created_at
        from open_point_events t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  change_requests: {
    columns: [
      'id', 'org_id', 'project_id', 'number', 'state', 'title', 'asked_by', 'why', 'what', 'places', 'suggestion_ids', 'release_id', 'release_name',
      'effort_days', 'cost', 'currency', 'new_date', 'date_stays', 'risk', 'policy', 'effect', 'sent_at', 'decision', 'decided_at', 'done_at',
      'copied_from', 'version', 'source', 'created_at', 'updated_at', 'created_by', 'sent_by', 'done_by', 'outside_user_id', 'outside_name',
      'outside_domain',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_change_requests')<Row>`
        select t.id, t.org_id, t.project_id, t.number, t.state, t.title, t.asked_by, t.why, t.what, t.places, to_json(t.suggestion_ids) as suggestion_ids,
          t.release_id, t.release_name, t.effort_days::float8 as effort_days, t.cost::float8 as cost, t.currency, to_char(t.new_date, 'YYYY-MM-DD') as new_date,
          t.date_stays, t.risk, t.policy, t.effect, t.sent_at, t.decision, t.decided_at, t.done_at, t.copied_from, t.version, t.source, t.created_at,
          t.updated_at, t.created_by, t.sent_by, t.done_by, t.outside_user_id, t.outside_name, t.outside_domain
        from change_requests t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  change_request_decisions: {
    columns: [
      'id', 'org_id', 'project_id', 'request_id', 'step_id', 'step_name', 'decision', 'reason', 'source', 'created_at', 'for_user_id', 'as_deputy',
      'user_id', 'guest_domain', 'signed_name',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_change_request_decisions')<Row>`
        select t.id, t.org_id, t.project_id, t.request_id, t.step_id, t.step_name, t.decision, t.reason, t.source, t.created_at, t.for_user_id, t.as_deputy,
          t.user_id, t.guest_domain, t.signed_name
        from change_request_decisions t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_releases: {
    columns: [
      'id', 'org_id', 'project_id', 'name', 'kind', 'state', 'release_date', 'note', 'scope', 'counts', 'version', 'created_at', 'updated_at', 'frozen_at',
      'specs_root', 'steering_root', 'deleted_at', 'delete_reason', 'created_by', 'frozen_by', 'deleted_by', 'criteria_count', 'criteria_passed',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_releases')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.kind, t.state, to_char(t.release_date, 'YYYY-MM-DD') as release_date, t.note, t.scope, t.counts, t.version,
          t.created_at, t.updated_at, t.frozen_at, t.specs_root, t.steering_root, t.deleted_at, t.delete_reason, t.created_by, t.frozen_by, t.deleted_by,
          t.criteria_count, t.criteria_passed
        from spec_releases t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_release_repositories: {
    columns: ['id', 'org_id', 'release_id', 'repository_id', 'full_name', 'ref_type', 'ref', 'frozen_commit'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_release_repositories')<Row>`
        select t.id, t.org_id, t.release_id, t.repository_id, t.full_name, t.ref_type, t.ref, t.frozen_commit
        from spec_release_repositories t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_release_documents: {
    columns: [
      'org_id', 'release_id', 'document_id', 'version_id', 'revision', 'kind', 'name', 'title', 'parent_id', 'position', 'approved', 'export_path',
      'spec_id', 'spec_slug', 'spec_title', 'spec_type', 'written',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_release_documents')<Row>`
        select t.org_id, t.release_id, t.document_id, t.version_id, t.revision::float8 as revision, t.kind, t.name, t.title, t.parent_id, t.position, t.approved,
          t.export_path, t.spec_id, t.spec_slug, t.spec_title, t.spec_type, t.written
        from spec_release_documents t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'release_id')}::uuid is null or (t.release_id, t.document_id) > (${afterKey(after, 'release_id')}::uuid, ${afterKey(after, 'document_id')}::uuid))
        order by t.release_id, t.document_id limit ${limit}`,
  },
  spec_release_approvals: {
    columns: ['org_id', 'release_id', 'approval_id', 'spec_id', 'phase', 'step_name', 'source', 'revision', 'approved_at', 'user_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_release_approvals')<Row>`
        select t.org_id, t.release_id, t.approval_id, t.spec_id, t.phase, t.step_name, t.source, t.revision::float8 as revision, t.approved_at, t.user_id
        from spec_release_approvals t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'release_id')}::uuid is null or (t.release_id, t.approval_id) > (${afterKey(after, 'release_id')}::uuid, ${afterKey(after, 'approval_id')}::uuid))
        order by t.release_id, t.approval_id limit ${limit}`,
  },
  // SCP-7: of a list of controls for named people the record says nothing to anybody else, as the page of the release does
  spec_release_records: {
    columns: ['org_id', 'release_id', 'section', 'part', 'entries'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_release_records')<Row>`
        select t.org_id, t.release_id, t.section, t.part, case when t.section in ('controlLists', 'controls') then (
            select coalesce(jsonb_agg(c.entry order by c.n), '[]'::jsonb) from jsonb_array_elements(t.entries) with ordinality as c (entry, n)
            where exists (
              select 1 from spec_release_records r cross join lateral jsonb_array_elements(r.entries) as e (entry)
              where r.org_id = t.org_id and r.release_id = t.release_id and r.section = 'controlLists' and ${recordedListIsOpen(tx)}
                and e.entry ->> 'id' = case t.section when 'controls' then c.entry ->> 'listId' else c.entry ->> 'id' end)
          ) else t.entries end as entries
        from spec_release_records t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'release_id')}::uuid is null or (t.release_id, t.section, t.part) > (${afterKey(after, 'release_id')}::uuid, ${afterKey(after, 'section')}::text, ${afterKey(after, 'part')}::integer))
        order by t.release_id, t.section, t.part limit ${limit}`,
  },
  spec_activity: {
    columns: [
      'id', 'org_id', 'project_id', 'actor_user_id', 'source', 'source_ref', 'chain_depth', 'verb', 'object_type', 'object_id', 'spec_id', 'data', 'at',
      'event_type', 'document_id', 'object_name',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_activity')<Row>`
        select t.id::text as id, t.org_id, t.project_id, t.actor_user_id, t.source, t.source_ref, t.chain_depth, t.verb, t.object_type, t.object_id, t.spec_id,
          t.data, t.at, t.event_type, t.document_id, t.object_name
        from spec_activity t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::bigint is null or t.id > ${afterKey(after)}::bigint)
        order by t.id limit ${limit}`,
  },
  org_guests: {
    columns: ['id', 'org_id', 'user_id', 'email_domain', 'invited_by', 'created_at', 'last_seen_at', 'ended_at', 'ended_by', 'end_reason'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_guests')<Row>`
        select t.id, t.org_id, t.user_id, t.email_domain, t.invited_by, t.created_at, t.last_seen_at, t.ended_at, t.ended_by, t.end_reason
        from org_guests t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  org_guest_grants: {
    columns: [
      'id', 'org_id', 'guest_id', 'invitation_id', 'project_id', 'spec_id', 'document_id', 'with_area', 'question_person_id', 'role', 'ends_at',
      'created_by', 'created_at', 'ended_at', 'ended_by', 'ending_told', 'confirmed_at', 'confirmed_by', 'review_asked_at', 'paused_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_guest_grants')<Row>`
        select t.id, t.org_id, t.guest_id, t.invitation_id, t.project_id, t.spec_id, t.document_id, t.with_area, t.question_person_id, t.role, t.ends_at,
          t.created_by, t.created_at, t.ended_at, t.ended_by, t.ending_told, t.confirmed_at, t.confirmed_by, t.review_asked_at, t.paused_at
        from org_guest_grants t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  guest_invitations: {
    columns: ['id', 'org_id', 'project_id', 'email', 'message', 'invited_by', 'created_at', 'expires_at', 'accepted_at', 'accepted_by', 'revoked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_guest_invitations')<Row>`
        select t.id, t.org_id, t.project_id, t.email, t.message, t.invited_by, t.created_at, t.expires_at, t.accepted_at, t.accepted_by, t.revoked_at
        from guest_invitations t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  org_guest_settings: {
    columns: ['org_id', 'enabled', 'allowed_domains', 'allow_with_sso', 'review_months', 'ai_enabled', 'ai_answers', 'updated_by', 'updated_at'],
    page: async (tx, after) =>
      after
        ? []
        : tx.named('privacy.export_t_org_guest_settings')<Row>`
        select t.org_id, t.enabled, to_json(t.allowed_domains) as allowed_domains, t.allow_with_sso, t.review_months, t.ai_enabled, t.ai_answers, t.updated_by,
          t.updated_at
        from org_guest_settings t where t.org_id = ${tx.orgId}`,
  },
}
