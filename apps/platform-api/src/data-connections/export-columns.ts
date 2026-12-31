/** The columns of the databases that a chat can ask that an export holds (WIS-4): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const DATA_ORG_COLUMNS = {
  data_connections: [
    'id', 'org_id', 'name', 'about', 'system', 'way', 'settings', 'account', 'secret_set_at', 'relay_system_id', 'seen', 'hidden', 'trusted_views', 'max_seconds', 'max_rows', 'max_bytes', 'person_day_bytes', 'asks_without_estimate',
    'usd_per_terabyte', 'usd_per_hour', 'audience', 'is_paused', 'proof', 'proven_at', 'catalogue_at', 'catalogue_is_cut', 'version', 'created_by', 'created_at', 'updated_at',
  ],
  data_connection_people: ['org_id', 'connection_id', 'user_id'],
  data_questions: [
    'id', 'org_id', 'connection_id', 'connection_name', 'user_id', 'workspace_id', 'session_id', 'title', 'statement', 'state', 'reason', 'message', 'tables', 'row_count', 'stated_bytes', 'read_bytes', 'usd', 'ms', 'asked_at',
  ],
  data_notes: ['id', 'org_id', 'connection_id', 'schema_name', 'table_name', 'term', 'note', 'state', 'person_id', 'is_from_agent', 'kept_by', 'workspace_id', 'session_id', 'version', 'created_at', 'updated_at'],
} as const satisfies Record<string, readonly string[]>

export const DATA_PERSONAL_COLUMNS = {
  data_notes: ['org_id', 'schema_name', 'table_name', 'term', 'note', 'state', 'person_id', 'is_from_agent', 'created_at', 'updated_at'],
  data_questions: ['org_id', 'connection_name', 'user_id', 'workspace_id', 'title', 'statement', 'state', 'reason', 'message', 'tables', 'row_count', 'asked_at'],
} as const satisfies Record<string, readonly string[]>
