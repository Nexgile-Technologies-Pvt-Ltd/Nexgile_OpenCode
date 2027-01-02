/** The columns of the company map that an export holds (CMP-1): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const COMPANY_MAP_ORG_COLUMNS = {
  company_maps: ['org_id', 'version', 'version_at', 'people_for_final', 'other_tools'],
  company_map_entries: ['org_id', 'kind', 'entry_id', 'state', 'revision', 'content', 'digest', 'about', 'counts_from', 'title', 'owner', 'area', 'risk', 'rank', 'alone', 'counts', 'leaving', 'beside', 'sources', 'updated_at'],
  company_map_texts: [
    'org_id', 'kind', 'entry_id', 'from_version', 'to_version', 'state', 'revision', 'content', 'digest', 'about', 'valid_from', 'valid_until', 'title', 'owner', 'area', 'risk', 'rank', 'alone', 'sources', 'updated_at',
  ],
  company_map_uses: ['org_id', 'part', 'target_id', 'kind', 'entry_id', 'version_at', 'used_at'],
  company_map_versions: ['org_id', 'version', 'decision', 'made_by', 'made_at', 'entries', 'note'],
  company_map_decisions: ['id', 'org_id', 'kind', 'entry_id', 'decision', 'digest', 'digest_after', 'revision', 'person_id', 'decided_at', 'note', 'version'],
  company_map_papers: ['org_id', 'ref', 'file_id', 'read_version', 'looked_at', 'dated'],
  company_map_watched: ['org_id', 'kind', 'entry_id', 'source', 'digest', 'right_at', 'state', 'until', 'found_at', 'changes', 'answers'],
  company_map_key_counts: ['org_id', 'kind', 'entry_id', 'digest', 'pairs', 'words', 'counted_at', 'fields', 'fields_at'],
  company_map_homes: ['org_id', 'repository_id', 'branch', 'folder', 'chosen_by', 'chosen_at', 'commit_id', 'came_at', 'looked_at', 'request'],
  api_token_numbers: ['org_id', 'token_id', 'number_id', 'split_by', 'named_by', 'named_at'],
} as const satisfies Record<string, readonly string[]>

export const COMPANY_MAP_PERSONAL_COLUMNS = {
  company_map_decisions: ['org_id', 'kind', 'entry_id', 'decision', 'person_id', 'decided_at', 'note', 'version'],
  api_token_numbers: ['org_id', 'token_id', 'number_id', 'split_by', 'named_at'],
} as const satisfies Record<string, readonly string[]>
