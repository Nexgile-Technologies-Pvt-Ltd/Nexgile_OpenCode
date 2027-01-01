/** What an export holds of the models that came into the company map (DRF-4): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const MODELS_ORG_COLUMNS = {
  company_map_models: ['org_id', 'name', 'format', 'came_from', 'repository_id', 'branch', 'path', 'commit_id', 'sources', 'numbers_taken', 'numbers_left', 'choices', 'taken_by', 'taken_at'],
} as const satisfies Record<string, readonly string[]>
export const MODELS_PERSONAL_COLUMNS = { company_map_models: ['org_id', 'format', 'came_from', 'numbers_taken', 'numbers_left', 'taken_by', 'taken_at'] } as const satisfies Record<string, readonly string[]>
