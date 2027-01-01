/** The columns of the searches that an export holds (SCN-2): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const SEARCH_ORG_COLUMNS = {
  code_searches: [
    'org_id', 'id', 'repository_id', 'search', 'scope', 'trigger', 'requested_by', 'branch', 'commit_sha', 'since_sha', 'status', 'step', 'reason', 'limit_usd', 'estimate_usd', 'expected_usd', 'cost_usd',
    'input_tokens', 'output_tokens', 'model', 'facts', 'picture', 'notes', 'counts', 'not_read', 'worked_ms', 'created_at', 'started_at', 'updated_at', 'finished_at',
  ],
  code_search_settings: [
    'org_id', 'repository_id', 'search', 'at_night', 'each_month', 'before_version', 'version_branches', 'time_zone', 'limit_usd', 'night_limit_usd', 'notes', 'next_at', 'version_due_at', 'version_due_branch', 'version',
    'changed_by', 'changed_at',
  ],
} as const satisfies Record<string, readonly string[]>

export const SEARCH_PERSONAL_COLUMNS = {
  code_searches: [
    'org_id', 'id', 'repository_id', 'search', 'scope', 'trigger', 'requested_by', 'branch', 'commit_sha', 'since_sha', 'status', 'step', 'reason', 'limit_usd', 'estimate_usd', 'expected_usd', 'cost_usd',
    'input_tokens', 'output_tokens', 'model', 'worked_ms', 'created_at', 'started_at', 'updated_at', 'finished_at',
  ],
} as const satisfies Record<string, readonly string[]>
