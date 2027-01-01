/** The columns of the sources of the company map that an export holds (CMP-3): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const SOURCES_ORG_COLUMNS = {
  company_sources: ['id', 'org_id', 'name', 'about', 'system', 'owner_id', 'audience', 'into_id', 'version', 'created_by', 'created_at', 'updated_at'],
  company_source_people: ['org_id', 'source_id', 'user_id'],
  company_source_keys: ['org_id', 'key', 'source_id'],
  company_source_ways: ['id', 'org_id', 'source_id', 'kind', 'connection_id', 'runtime_id', 'area', 'connection', 'name', 'created_by', 'created_at'],
  company_sources_apart: ['org_id', 'one', 'other', 'said_by', 'said_at'],
} as const satisfies Record<string, readonly string[]>

export const SOURCES_PERSONAL_COLUMNS = {
  company_sources: ['org_id', 'name', 'about', 'system', 'owner_id', 'created_by'],
} as const satisfies Record<string, readonly string[]>
