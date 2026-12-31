/**
 * Knowledge and what comes from outside, in an organisation's export (QAL-4, #2107): the files of Knowledge with what people
 * decided about each, the places they come from, what was read out of meetings, Figma, measurements, the trackers, exports to
 * repositories, how feedback arrives, and what automations did. Each is `tables/<table>.jsonl` like the other table files
 * (export-tables.ts, which takes them in). The bytes of the files and the pages of Knowledge are in the archive themselves.
 *
 * Why a table of these is not here stands in the last column of docs/privacy/data-inventory.md.
 *
 * SRC-6, KNW-3: a page of rows runs as the person who asked. What belongs to a file that they may not open, to somebody's
 * private area or to a project that is only theirs is left out: the database hides these files and projects, and each
 * query below asks for the one that its row is about.
 */
import { hiddenFolders } from '../knowledge/readers/folders.ts'
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>

const afterKey = (after: Row | null, key = 'id') => (after ? (after[key] as string | number) : null)

/** Written as `tables/<table>.jsonl`, in this order. */
export const KNOWLEDGE_TABLE_FILES: Record<string, TableFile> = {
  // Knowledge: its folders, files and versions, and what people decided about each (the bytes are under `objects/knowledge/`). A deleted file
  // is not here while it can still be brought back; a scanned page is, when somebody corrected what was read of it
  knowledge_folders: {
    columns: ['id', 'org_id', 'project_id', 'parent_id', 'name', 'page_id', 'position', 'created_by', 'created_at', 'updated_at'],
    page: async (tx, after, limit) => {
      const told: Row[] = []
      for (let last = after; ; ) {
        const rows = await tx.named('privacy.export_t_knowledge_folders')<Row>`
          select t.id, t.org_id, t.project_id, t.parent_id, t.name, t.page_id, t.position, t.created_by, t.created_at, t.updated_at
          from knowledge_folders t
          where t.org_id = ${tx.orgId}
            and (t.project_id is null or exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id))
            and (${afterKey(last)}::uuid is null or t.id > ${afterKey(last)}::uuid)
          order by t.id limit ${limit}`
        // a name can say as much as a file: the folder of a page that only others may read, and one from a source whose files they may not read
        for (const place of new Set(rows.map((r) => r.project_id as string | null))) {
          const hidden = await hiddenFolders(tx, place)
          told.push(...rows.filter((r) => r.project_id === place && !hidden.has(r.id as string)))
        }
        if (rows.length < limit || told.length >= limit) return told.sort((a, b) => ((a.id as string) < (b.id as string) ? -1 : 1))
        last = rows.at(-1)!
      }
    },
  },
  knowledge_files: {
    columns: [
      'id', 'org_id', 'project_id', 'folder_id', 'position', 'kind', 'name', 'added_as', 'description', 'language', 'status', 'refused_reason', 'failed_reason',
      'current_version', 'document_id', 'attached_to', 'source_id', 'external_id', 'source_url', 'source_state', 'created_by', 'created_at',
      'updated_at', 'document_state', 'state_set', 'state_set_version', 'state_set_by', 'state_set_at', 'superseded_by', 'superseded_at',
      'withdrawn_at', 'withdrawn_reason', 'withdrawn_by', 'withdrawn_note', 'valid_from', 'valid_to', 'valid_set_by', 'valid_set_at', 'owner_user_id',
      'owner_label', 'owner_set_by', 'owner_set_at', 'owner_source_label', 'trust_set', 'trust_set_version', 'trust_set_by', 'trust_set_at',
      'label_id', 'label_set_by', 'label_set_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_files')<Row>`
        select t.id, t.org_id, t.project_id, t.folder_id, t.position, t.kind, t.name, t.added_as, t.description, t.language, t.status, t.refused_reason,
          t.failed_reason, t.current_version, t.document_id, t.attached_to, t.source_id, t.external_id, t.source_url, t.source_state, t.created_by,
          t.created_at, t.updated_at, t.document_state, t.state_set, t.state_set_version, t.state_set_by, t.state_set_at, t.superseded_by,
          t.superseded_at, t.withdrawn_at, t.withdrawn_reason, t.withdrawn_by, t.withdrawn_note, t.valid_from::text as valid_from,
          t.valid_to::text as valid_to, t.valid_set_by, t.valid_set_at, t.owner_user_id, t.owner_label, t.owner_set_by, t.owner_set_at,
          t.owner_source_label, t.trust_set, t.trust_set_version, t.trust_set_by, t.trust_set_at, t.label_id, t.label_set_by, t.label_set_at
        from knowledge_files t
        where t.org_id = ${tx.orgId}
          and t.status <> 'deleted'
          and (t.project_id is null or exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  knowledge_versions: {
    columns: [
      'org_id', 'file_id', 'version', 'object_id', 'content_type', 'size_bytes', 'sha256', 'uploaded_by', 'uploaded_at', 'source_version',
      'source_modified_by', 'source_modified_at', 'original_ref', 'personal_data', 'personal_data_decision', 'personal_data_by', 'personal_data_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_versions')<Row>`
        select t.org_id, t.file_id, t.version, t.object_id, t.content_type, t.size_bytes, t.sha256, t.uploaded_by, t.uploaded_at, t.source_version,
          t.source_modified_by, t.source_modified_at, t.original_ref, t.personal_data, t.personal_data_decision, t.personal_data_by,
          t.personal_data_at
        from knowledge_versions t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id and f.status <> 'deleted')
          and (${afterKey(after, 'file_id')}::uuid is null or (t.file_id, t.version) > (${afterKey(after, 'file_id')}::uuid, ${afterKey(after, 'version')}::int))
        order by t.file_id, t.version limit ${limit}`,
  },
  knowledge_pages: {
    columns: ['org_id', 'file_id', 'version', 'page', 'corrected_text', 'corrected_by', 'corrected_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_pages')<Row>`
        select t.org_id, t.file_id, t.version, t.page, t.corrected_text, t.corrected_by, t.corrected_at
        from knowledge_pages t
        where t.org_id = ${tx.orgId}
          and t.corrected_text is not null
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id and f.status <> 'deleted')
          and (${afterKey(after, 'file_id')}::uuid is null or (t.file_id, t.version, t.page) > (${afterKey(after, 'file_id')}::uuid, ${afterKey(after, 'version')}::int, ${afterKey(after, 'page')}::int))
        order by t.file_id, t.version, t.page limit ${limit}`,
  },
  library_skills: {
    columns: ['id', 'org_id', 'name', 'description', 'state', 'for_everyone', 'last_version', 'target', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_library_skills')<Row>`
        select t.id, t.org_id, t.name, t.description, t.state, t.for_everyone, t.last_version, t.target, t.created_by, t.created_at
        from library_skills t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // Knowledge: where files come from, and what people decided about it
  knowledge_connections: {
    columns: [
      'id', 'org_id', 'kind', 'name', 'config', 'state_map', 'valid_from_column', 'valid_to_column', 'owner_column', 'created_by', 'created_at',
      'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_connections')<Row>`
        select t.id, t.org_id, t.kind, t.name, t.config, t.state_map, t.valid_from_column, t.valid_to_column, t.owner_column, t.created_by, t.created_at,
          t.updated_at
        from knowledge_connections t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  knowledge_connection_tools: {
    columns: ['org_id', 'connection_id', 'name', 'title', 'does', 'is_on'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_connection_tools')<Row>`
        select t.org_id, t.connection_id, t.name, t.title, t.does, t.is_on
        from knowledge_connection_tools t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'connection_id')}::uuid is null or (t.connection_id, t.name) > (${afterKey(after, 'connection_id')}::uuid, ${afterKey(after, 'name')}::text))
        order by t.connection_id, t.name limit ${limit}`,
  },
  knowledge_sources: {
    columns: [
      'id', 'org_id', 'project_id', 'connection_id', 'kind', 'name', 'trust', 'settings', 'top_folder', 'filters', 'place', 'originals',
      'delete_after_days', 'readers_rule', 'shared', 'created_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_sources')<Row>`
        select t.id, t.org_id, t.project_id, t.connection_id, t.kind, t.name, t.trust, t.settings, t.top_folder, t.filters, t.place, t.originals,
          t.delete_after_days, t.readers_rule, t.shared, t.created_by, t.created_at, t.updated_at
        from knowledge_sources t
        where t.org_id = ${tx.orgId}
          and (t.project_id is null or exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  knowledge_source_projects: {
    columns: ['org_id', 'source_id', 'project_id', 'shared_by', 'shared_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_source_projects')<Row>`
        select t.org_id, t.source_id, t.project_id, t.shared_by, t.shared_at
        from knowledge_source_projects t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after, 'source_id')}::uuid is null or (t.source_id, t.project_id) > (${afterKey(after, 'source_id')}::uuid, ${afterKey(after, 'project_id')}::uuid))
        order by t.source_id, t.project_id limit ${limit}`,
  },
  knowledge_source_asks: {
    columns: ['org_id', 'project_id', 'note', 'asked_by', 'asked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_source_asks')<Row>`
        select t.org_id, t.project_id, t.note, t.asked_by, t.asked_at
        from knowledge_source_asks t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after, 'project_id')}::uuid is null or t.project_id > ${afterKey(after, 'project_id')}::uuid)
        order by t.project_id limit ${limit}`,
  },
  knowledge_threads: {
    columns: ['id', 'org_id', 'source_id', 'external_id', 'url', 'saved_by', 'saved_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_threads')<Row>`
        select t.id, t.org_id, t.source_id, t.external_id, t.url, t.saved_by, t.saved_at
        from knowledge_threads t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.source_id = t.source_id and f.external_id = t.external_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  knowledge_meetings: {
    columns: [
      'id', 'org_id', 'source_id', 'external_id', 'url', 'name', 'series', 'started_at', 'ended_at', 'agreed_by', 'agreed_at', 'outside_knew',
      'brought_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_meetings')<Row>`
        select t.id, t.org_id, t.source_id, t.external_id, t.url, t.name, t.series, t.started_at, t.ended_at, t.agreed_by, t.agreed_at, t.outside_knew,
          t.brought_at
        from knowledge_meetings t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.source_id = t.source_id and f.external_id = t.external_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  knowledge_recordings: {
    columns: ['org_id', 'file_id', 'version', 'content_type', 'size_bytes', 'seconds', 'agreed_by', 'agreed_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_recordings')<Row>`
        select t.org_id, t.file_id, t.version, t.content_type, t.size_bytes, t.seconds, t.agreed_by, t.agreed_at, t.created_at
        from knowledge_recordings t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id)
          and (${afterKey(after, 'file_id')}::uuid is null or (t.file_id, t.version) > (${afterKey(after, 'file_id')}::uuid, ${afterKey(after, 'version')}::int))
        order by t.file_id, t.version limit ${limit}`,
  },
  knowledge_picture_descriptions: {
    columns: ['org_id', 'file_id', 'picture_key', 'state', 'by_agent', 'description', 'in_text', 'decided_by', 'decided_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_picture_descriptions')<Row>`
        select t.org_id, t.file_id, t.picture_key, t.state, t.by_agent, t.description, t.in_text, t.decided_by, t.decided_at, t.created_at
        from knowledge_picture_descriptions t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id)
          and (${afterKey(after, 'file_id')}::uuid is null or (t.file_id, t.picture_key) > (${afterKey(after, 'file_id')}::uuid, ${afterKey(after, 'picture_key')}::text))
        order by t.file_id, t.picture_key limit ${limit}`,
  },
  knowledge_similar_files: {
    columns: ['org_id', 'file_id', 'other_id', 'kept_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_similar_files')<Row>`
        select t.org_id, t.file_id, t.other_id, t.kept_at
        from knowledge_similar_files t
        where t.org_id = ${tx.orgId}
          and t.kept_at is not null
          and (${afterKey(after, 'file_id')}::uuid is null or (t.file_id, t.other_id) > (${afterKey(after, 'file_id')}::uuid, ${afterKey(after, 'other_id')}::uuid))
        order by t.file_id, t.other_id limit ${limit}`,
  },
  knowledge_links: {
    columns: ['id', 'org_id', 'file_id', 'target_type', 'target_id', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_links')<Row>`
        select t.id, t.org_id, t.file_id, t.target_type, t.target_id, t.created_by, t.created_at
        from knowledge_links t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  knowledge_labels: {
    columns: [
      'id', 'org_id', 'name', 'origin', 'external_id', 'rule', 'asks', 'position', 'added', 'created_by', 'created_at', 'decided_by', 'decided_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_labels')<Row>`
        select t.id, t.org_id, t.name, t.origin, t.external_id, t.rule, t.asks, t.position, t.added, t.created_by, t.created_at, t.decided_by, t.decided_at
        from knowledge_labels t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  knowledge_label_settings: {
    columns: ['org_id', 'default_rule', 'every_confluence_label', 'updated_by', 'updated_at'],
    page: async (tx, after) =>
      after
        ? []
        : tx.named('privacy.export_t_knowledge_label_settings')<Row>`
            select t.org_id, t.default_rule, t.every_confluence_label, t.updated_by, t.updated_at
            from knowledge_label_settings t where t.org_id = ${tx.orgId}`,
  },
  document_mark_removals: {
    columns: ['org_id', 'document_id', 'reason', 'removed_by', 'removed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_document_mark_removals')<Row>`
        select t.org_id, t.document_id, t.reason, t.removed_by, t.removed_at
        from document_mark_removals t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_documents d where d.org_id = t.org_id and d.id = t.document_id and (d.kind <> 'knowledge' or exists (select 1 from knowledge_files f where f.org_id = d.org_id and f.document_id = d.id)))
          and (${afterKey(after, 'document_id')}::uuid is null or t.document_id > ${afterKey(after, 'document_id')}::uuid)
        order by t.document_id limit ${limit}`,
  },
  knowledge_removals: {
    columns: [
      'id', 'org_id', 'project_id', 'file_id', 'reason', 'source_id', 'source_kind', 'with_file_id', 'gone_at', 'after_days', 'asked_by', 'asked_at',
      'versions', 'bytes', 'quotes_cleared', 'state', 'removed_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_removals')<Row>`
        select t.id, t.org_id, t.project_id, t.file_id, t.reason, t.source_id, t.source_kind, t.with_file_id, t.gone_at, t.after_days, t.asked_by,
          t.asked_at, t.versions, t.bytes, t.quotes_cleared, t.state, t.removed_at
        from knowledge_removals t
        where t.org_id = ${tx.orgId}
          and (t.project_id is null or exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  knowledge_removal_places: {
    columns: ['org_id', 'removal_id', 'kind', 'object_id', 'project_id', 'document_id', 'passages', 'chars', 'current_text'],
    page: (tx, after, limit) => tx.named('privacy.export_t_knowledge_removal_places')<Row>`
        select t.org_id, t.removal_id, t.kind, t.object_id, t.project_id, t.document_id, t.passages, t.chars, t.current_text
        from knowledge_removal_places t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_removals r where r.org_id = t.org_id and r.id = t.removal_id)
          and (${afterKey(after, 'removal_id')}::uuid is null or (t.removal_id, t.kind, t.object_id) > (${afterKey(after, 'removal_id')}::uuid, ${afterKey(after, 'kind')}::text, ${afterKey(after, 'object_id')}::text))
        order by t.removal_id, t.kind, t.object_id limit ${limit}`,
  },
  // Meetings that were read (KNW-4). Who said it is left out where the project keeps no names
  spec_meeting_readings: {
    columns: [
      'id', 'org_id', 'project_id', 'file_id', 'file_version', 'parts', 'parts_read', 'until_second', 'of_second', 'left_out', 'started_by',
      'started_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_meeting_readings')<Row>`
        select t.id, t.org_id, t.project_id, t.file_id, t.file_version, t.parts, t.parts_read, t.until_second, t.of_second, t.left_out, t.started_by,
          t.started_at, t.updated_at
        from spec_meeting_readings t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  spec_meeting_points: {
    columns: [
      'id', 'org_id', 'project_id', 'reading_id', 'file_id', 'part', 'position', 'kind', 'document_id', 'at', 'title', 'folder', 'found', 'was',
      'text', 'short', 'not_before', 'phase_id', 'quote', 'heading', 'second', 'ticked', 'state', 'dropped_second', 'result_type', 'result_id',
      'problem', 'speaker', 'who', 'done_by', 'done_at', 'asked_user_id', 'asked_by', 'asked_at', 'decision_id', 'case_id', 'question_id', 'why',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_meeting_points')<Row>`
        select t.id, t.org_id, t.project_id, t.reading_id, t.file_id, t.part, t.position, t.kind, t.document_id, t.at, t.title, t.folder, t.found, t.was,
          t.text, t.short, t.not_before, t.phase_id, t.quote, t.heading, t.second, t.ticked, t.state, t.dropped_second, t.result_type, t.result_id,
          t.problem, case when p.speaker_names then t.speaker end as speaker, case when p.speaker_names then t.who end as who, t.done_by, t.done_at,
          t.asked_user_id, t.asked_by, t.asked_at, t.decision_id, t.case_id, t.question_id, t.why
        from spec_meeting_points t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // What a decision left open, and what people answered (SOU-4)
  spec_meeting_questions: {
    columns: [
      'id', 'org_id', 'project_id', 'reading_id', 'file_id', 'decision_id', 'position', 'case_id', 'document_id', 'at', 'text', 'answers', 'own', 'state',
      'words', 'answered_by', 'answered_at', 'set_id',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_meeting_questions')<Row>`
        select t.id, t.org_id, t.project_id, t.reading_id, t.file_id, t.decision_id, t.position, t.case_id, t.document_id, t.at, t.text, t.answers, t.own, t.state,
          t.words, t.answered_by, t.answered_at, t.set_id
        from spec_meeting_questions t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // Requirements from Figma, and what was measured of the system of today
  figma_files: {
    columns: ['id', 'org_id', 'project_id', 'connection_id', 'file_key', 'name', 'removed_at', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_figma_files')<Row>`
        select t.id, t.org_id, t.project_id, t.connection_id, t.file_key, t.name, t.removed_at, t.created_by, t.created_at
        from figma_files t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  figma_frames: {
    columns: ['id', 'org_id', 'project_id', 'file_id', 'node_id', 'name', 'state', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_figma_frames')<Row>`
        select t.id, t.org_id, t.project_id, t.file_id, t.node_id, t.name, t.state, t.created_at
        from figma_frames t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  measurement_imports: {
    columns: ['id', 'org_id', 'project_id', 'row_count', 'first_day', 'last_day', 'imported_by', 'imported_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_measurement_imports')<Row>`
        select t.id, t.org_id, t.project_id, t.row_count, t.first_day::text as first_day, t.last_day::text as last_day, t.imported_by, t.imported_at
        from measurement_imports t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  measurement_series: {
    columns: ['id', 'org_id', 'project_id', 'import_id', 'place', 'name_key', 'summary', 'last_day', 'imported_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_measurement_series')<Row>`
        select t.id, t.org_id, t.project_id, t.import_id, t.place, t.name_key, t.summary, t.last_day::text as last_day, t.imported_at
        from measurement_series t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // Jira and Azure DevOps Boards: what is followed, by which rules, and which ticket belongs to what. The tickets themselves are there
  tracker_projects: {
    columns: [
      'id', 'org_id', 'project_id', 'connection_id', 'kind', 'address', 'external_id', 'key', 'name', 'state', 'config', 'comments_read',
      'created_by', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_tracker_projects')<Row>`
        select t.id, t.org_id, t.project_id, t.connection_id, t.kind, t.address, t.external_id, t.key, t.name, t.state, t.config, t.comments_read,
          t.created_by, t.created_at, t.updated_at
        from tracker_projects t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  tracker_mappings: {
    columns: ['id', 'org_id', 'tracker_id', 'name', 'mapping', 'saved_by', 'saved_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_tracker_mappings')<Row>`
        select t.id, t.org_id, t.tracker_id, t.name, t.mapping, t.saved_by, t.saved_at
        from tracker_mappings t
        where t.org_id = ${tx.orgId}
          and (t.tracker_id is null or exists (select 1 from tracker_projects r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.tracker_id))
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  tracker_sync: {
    columns: [
      'org_id', 'tracker_id', 'state', 'owners', 'priorities', 'statuses', 'new_tickets', 'new_since', 'sending', 'ticket_fields', 'updated_by',
      'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_tracker_sync')<Row>`
        select t.org_id, t.tracker_id, t.state, t.owners, t.priorities, t.statuses, t.new_tickets, t.new_since, t.sending, t.ticket_fields, t.updated_by,
          t.updated_at
        from tracker_sync t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from tracker_projects r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.tracker_id)
          and (${afterKey(after, 'tracker_id')}::uuid is null or t.tracker_id > ${afterKey(after, 'tracker_id')}::uuid)
        order by t.tracker_id limit ${limit}`,
  },
  tracker_links: {
    columns: ['id', 'org_id', 'tracker_id', 'project_id', 'item_id', 'external_id', 'key', 'state', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_tracker_links')<Row>`
        select t.id, t.org_id, t.tracker_id, t.project_id, t.item_id, t.external_id::text as external_id, t.key, t.state, t.created_at
        from tracker_links t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // DOR-7: which tickets start the agent, what it did in them, and which comments are its own. What a webhook said is ids on the way
  ticket_agent_settings: {
    columns: ['org_id', 'writes_status', 'writes_questions', 'writes_report', 'version', 'updated_by', 'updated_at'],
    page: (tx, after) => tx.named('privacy.export_t_ticket_agent_settings')<Row>`
        select t.org_id, t.writes_status, t.writes_questions, t.writes_report, t.version, t.updated_by, t.updated_at
        from ticket_agent_settings t where t.org_id = ${tx.orgId} and ${after === null}`,
  },
  ticket_agent_projects: {
    columns: [
      'org_id', 'tracker_id', 'assigned', 'mentioned', 'started_by', 'repository_id', 'accounts', 'accounts_at', 'problem', 'problem_at', 'version',
      'updated_by', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_ticket_agent_projects')<Row>`
        select t.org_id, t.tracker_id, t.assigned, t.mentioned, t.started_by, t.repository_id, t.accounts, t.accounts_at, t.problem, t.problem_at, t.version,
          t.updated_by, t.updated_at
        from ticket_agent_projects t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from tracker_projects r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.tracker_id)
          and (${afterKey(after, 'tracker_id')}::uuid is null or t.tracker_id > ${afterKey(after, 'tracker_id')}::uuid)
        order by t.tracker_id limit ${limit}`,
  },
  ticket_agent_runs: {
    columns: [
      'id', 'org_id', 'tracker_id', 'address', 'ticket_id', 'ticket_key', 'item_id', 'thread_id', 'how', 'asked_by', 'round', 'state', 'ended_as',
      'ended_by', 'text_told_at', 'text_waits', 'follows_status', 'asides', 'round_at', 'created_at', 'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_ticket_agent_runs')<Row>`
        select t.id, t.org_id, t.tracker_id, t.address, t.ticket_id, t.ticket_key, t.item_id, t.thread_id, t.how, t.asked_by, t.round, t.state, t.ended_as,
          t.ended_by, t.text_told_at, t.text_waits, t.follows_status, t.asides, t.round_at, t.created_at, t.updated_at
        from ticket_agent_runs t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from tracker_projects r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.tracker_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  ticket_agent_comments: {
    columns: [
      'id', 'org_id', 'tracker_id', 'address', 'ticket_id', 'run_id', 'round', 'kind', 'n', 'account', 'account_name', 'words', 'answered', 'external_id',
      'state', 'said', 'written_at', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_ticket_agent_comments')<Row>`
        select t.id, t.org_id, t.tracker_id, t.address, t.ticket_id, t.run_id, t.round, t.kind, t.n, t.account, t.account_name, t.words, t.answered, t.external_id,
          t.state, t.said, t.written_at, t.created_at
        from ticket_agent_comments t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from tracker_projects r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.tracker_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  tracker_people: {
    columns: ['org_id', 'address', 'account_id', 'name', 'user_id', 'confirmed_by', 'confirmed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_tracker_people')<Row>`
        select t.org_id, t.address, t.account_id, t.name, t.user_id, t.confirmed_by, t.confirmed_at
        from tracker_people t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'address')}::text is null or (t.address, t.account_id) > (${afterKey(after, 'address')}::text, ${afterKey(after, 'account_id')}::text))
        order by t.address, t.account_id limit ${limit}`,
  },
  plan_tickets: {
    columns: ['id', 'org_id', 'tracker_id', 'spec_id', 'level', 'story_id', 'title', 'external_id', 'key'],
    page: (tx, after, limit) => tx.named('privacy.export_t_plan_tickets')<Row>`
        select t.id, t.org_id, t.tracker_id, t.spec_id, t.level, t.story_id, t.title, t.external_id::text as external_id, t.key
        from plan_tickets t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from tracker_projects r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.tracker_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  plan_ticket_runs: {
    columns: ['org_id', 'tracker_id', 'spec_id', 'types', 'fields', 'state', 'made', 'asked_by', 'asked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_plan_ticket_runs')<Row>`
        select t.org_id, t.tracker_id, t.spec_id, t.types, t.fields, t.state, t.made, t.asked_by, t.asked_at
        from plan_ticket_runs t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from tracker_projects r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id where r.org_id = t.org_id and r.id = t.tracker_id)
          and (${afterKey(after, 'tracker_id')}::uuid is null or (t.tracker_id, t.spec_id) > (${afterKey(after, 'tracker_id')}::uuid, ${afterKey(after, 'spec_id')}::uuid))
        order by t.tracker_id, t.spec_id limit ${limit}`,
  },
  // Specs that went to a repository
  spec_exports: {
    columns: [
      'id', 'org_id', 'project_id', 'repository_id', 'spec_ids', 'include_project_documents', 'include_knowledge', 'title', 'base_branch', 'branch',
      'pr_number', 'pr_url', 'commit_sha', 'status', 'created_by', 'created_at', 'finished_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_spec_exports')<Row>`
        select t.id, t.org_id, t.project_id, t.repository_id, t.spec_ids, t.include_project_documents, t.include_knowledge, t.title, t.base_branch,
          t.branch, t.pr_number, t.pr_url, t.commit_sha, t.status, t.created_by, t.created_at, t.finished_at
        from spec_exports t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // Feedback: how people can write, and what goes with it. A key or a token of theirs is left out
  feedback_forms: {
    columns: ['org_id', 'project_id', 'enabled', 'allow_anonymous', 'intro', 'tell_by_itself', 'updated_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feedback_forms')<Row>`
        select t.org_id, t.project_id, t.enabled, t.allow_anonymous, t.intro, t.tell_by_itself, t.updated_by, t.created_at, t.updated_at
        from feedback_forms t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after, 'project_id')}::uuid is null or t.project_id > ${afterKey(after, 'project_id')}::uuid)
        order by t.project_id limit ${limit}`,
  },
  feedback_senders: {
    columns: ['id', 'org_id', 'project_id', 'name', 'addresses', 'enabled', 'look', 'work_item_id', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feedback_senders')<Row>`
        select t.id, t.org_id, t.project_id, t.name, t.addresses, t.enabled, t.look, t.work_item_id, t.created_by, t.created_at, t.updated_at
        from feedback_senders t
        where t.org_id = ${tx.orgId}
          and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  feedback_theme_labels: {
    columns: ['org_id', 'theme_id', 'label_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feedback_theme_labels')<Row>`
        select t.org_id, t.theme_id, t.label_id
        from feedback_theme_labels t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'theme_id')}::uuid is null or (t.theme_id, t.label_id) > (${afterKey(after, 'theme_id')}::uuid, ${afterKey(after, 'label_id')}::uuid))
        order by t.theme_id, t.label_id limit ${limit}`,
  },
  feedback_attachments: {
    columns: ['id', 'org_id', 'item_id', 'name', 'content_type', 'size_bytes', 'sha256', 'object_id', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_feedback_attachments')<Row>`
        select t.id, t.org_id, t.item_id, t.name, t.content_type, t.size_bytes, t.sha256, t.object_id, t.created_by, t.created_at
        from feedback_attachments t
        where t.org_id = ${tx.orgId}
          and t.status = 'ready'
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  theme_proposals: {
    columns: ['id', 'org_id', 'item_id', 'theme_id', 'new_theme', 'state', 'decided_by', 'decided_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_theme_proposals')<Row>`
        select t.id, t.org_id, t.item_id, t.theme_id, t.new_theme, t.state, t.decided_by, t.decided_at, t.created_at
        from theme_proposals t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  // Automations: what they did, their notes, and what people let them do
  automation_runs: {
    columns: [
      'id', 'org_id', 'automation_id', 'trigger_summary', 'status', 'skipped_reason', 'cost_usd', 'error_code', 'test', 'requested_by', 'created_at',
      'started_at', 'finished_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_automation_runs')<Row>`
        select t.id, t.org_id, t.automation_id, t.trigger_summary, t.status, t.skipped_reason, t.cost_usd, t.error_code, t.test, t.requested_by,
          t.created_at, t.started_at, t.finished_at
        from automation_runs t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  automation_note_versions: {
    columns: ['org_id', 'automation_id', 'version', 'kind', 'run_id', 'changed_by', 'restored_version', 'notes', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_automation_note_versions')<Row>`
        select t.org_id, t.automation_id, t.version, t.kind, t.run_id, t.changed_by, t.restored_version, t.notes, t.created_at
        from automation_note_versions t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after, 'automation_id')}::uuid is null or (t.automation_id, t.version) > (${afterKey(after, 'automation_id')}::uuid, ${afterKey(after, 'version')}::int))
        order by t.automation_id, t.version limit ${limit}`,
  },
  automation_pending_calls: {
    columns: ['id', 'org_id', 'run_id', 'tool', 'status', 'note', 'decided_by', 'created_at', 'decided_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_automation_pending_calls')<Row>`
        select t.id, t.org_id, t.run_id, t.tool, t.status, t.note, t.decided_by, t.created_at, t.decided_at
        from automation_pending_calls t
        where t.org_id = ${tx.orgId}
          and (${afterKey(after)}::uuid is null or t.id > ${afterKey(after)}::uuid)
        order by t.id limit ${limit}`,
  },
  library_settings: {
    columns: ['org_id', 'review_required', 'scan_level', 'updated_by', 'updated_at'],
    page: async (tx, after) =>
      after
        ? []
        : tx.named('privacy.export_t_library_settings')<Row>`
            select t.org_id, t.review_required, t.scan_level, t.updated_by, t.updated_at
            from library_settings t where t.org_id = ${tx.orgId}`,
  },
}
