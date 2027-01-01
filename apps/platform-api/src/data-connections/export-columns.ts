/** The columns of the databases that a chat can ask that an export holds (WIS-4): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const DATA_ORG_COLUMNS = {
  data_connections: [
    'id', 'org_id', 'name', 'about', 'system', 'way', 'settings', 'account', 'secret_set_at', 'relay_system_id', 'seen', 'hidden', 'trusted_views', 'row_rules', 'max_seconds', 'max_rows', 'max_bytes', 'person_day_bytes', 'asks_without_estimate',
    'max_calls', 'day_calls', 'at_once', 'hour_minutes', 'people_only', 'reading_confirmed_by', 'reading_confirmed_at', 'usd_per_terabyte', 'usd_per_hour', 'audience', 'is_paused', 'proof', 'proven_at', 'catalogue_at', 'catalogue_is_cut', 'version', 'created_by', 'created_at', 'updated_at',
  ],
  data_connection_people: ['org_id', 'connection_id', 'user_id'],
  data_people: ['org_id', 'user_id', 'fields', 'version', 'updated_by', 'updated_at'],
  data_person_accounts: ['org_id', 'connection_id', 'user_id', 'account', 'set_at'],
  data_questions: [
    'id', 'org_id', 'connection_id', 'connection_name', 'user_id', 'workspace_id', 'session_id', 'chat_id', 'own_rows', 'is_program', 'title', 'statement', 'state', 'reason', 'message', 'tables', 'row_count', 'stated_bytes', 'read_bytes', 'usd', 'calls', 'ms', 'asked_at', 'across_id', 'part',
  ],
  data_questions_across: ['id', 'org_id', 'user_id', 'workspace_id', 'session_id', 'chat_id', 'title', 'question', 'state', 'reason', 'message', 'map_version_at', 'uses', 'parts', 'together', 'row_count', 'ms', 'asked_at'],
  data_notes: ['id', 'org_id', 'connection_id', 'schema_name', 'table_name', 'term', 'note', 'state', 'person_id', 'is_from_agent', 'kept_by', 'workspace_id', 'session_id', 'version', 'created_at', 'updated_at'],
  data_pages: ['id', 'org_id', 'connection_id', 'title', 'statement', 'check_statement', 'look', 'note_ids', 'opens_with', 'kept', 'kept_at', 'created_by', 'workspace_id', 'session_id', 'version', 'created_at', 'updated_at', 'source_ids', 'kept_asked', 'map_version_at'],
  data_page_changes_read: ['org_id', 'page_id', 'person_id', 'map_version_at', 'read_at'],
  data_schedules: ['id', 'org_id', 'page_id', 'person_id', 'days', 'month_day', 'minute', 'time_zone', 'goes_to', 'program_id', 'room_id', 'when_away', 'paused', 'next_at', 'version', 'created_at', 'updated_at', 'map_told_at'],
  data_schedule_runs: ['id', 'org_id', 'schedule_id', 'due_at', 'state', 'reason', 'message', 'tries', 'question_id', 'check_question_id', 'map_version_at', 'ended_at', 'created_at', 'away_source'],
} as const satisfies Record<string, readonly string[]>

export const DATA_PERSONAL_COLUMNS = {
  // beside each page that the person kept
  data_connections: ['name'],
  data_pages: ['org_id', 'title', 'statement', 'check_statement', 'opens_with', 'kept_at', 'created_by'],
  data_schedules: ['org_id', 'person_id', 'days', 'month_day', 'minute', 'time_zone', 'goes_to', 'when_away', 'paused'],
  data_people: ['org_id', 'user_id', 'fields', 'updated_at'],
  data_person_accounts: ['org_id', 'connection_id', 'user_id', 'account', 'set_at'],
  data_notes: ['org_id', 'schema_name', 'table_name', 'term', 'note', 'state', 'person_id', 'is_from_agent', 'created_at', 'updated_at'],
  data_questions_across: ['org_id', 'user_id', 'workspace_id', 'title', 'question', 'state', 'reason', 'message', 'row_count', 'asked_at'],
  data_questions: ['org_id', 'connection_name', 'user_id', 'workspace_id', 'title', 'statement', 'state', 'reason', 'message', 'tables', 'row_count', 'asked_at'],
} as const satisfies Record<string, readonly string[]>
