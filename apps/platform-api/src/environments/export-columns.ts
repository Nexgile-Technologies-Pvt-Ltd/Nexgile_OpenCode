/** The columns of the environments that an export holds (MCH-3): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const ENVIRONMENT_ORG_COLUMNS = {
  environments: ['org_id', 'id', 'name', 'folder', 'description', 'resource_class', 'time_zone', 'rebuild', 'watch', 'next_night_at', 'pinned_number', 'pinned_by', 'pinned_at', 'version', 'created_by', 'created_at', 'changed_at'],
  environment_repositories: ['org_id', 'environment_id', 'repository_id', 'position'],
  environment_builds: [
    'org_id', 'id', 'environment_id', 'number', 'state', 'cause', 'cause_repository', 'cause_path', 'cause_commit', 'asked_by', 'asked_at', 'resource_class', 'commits', 'reading', 'steps', 'times', 'error_code',
    'error_message', 'error_step', 'started_at', 'ended_at', 'bytes', 'packages',
  ],
  environment_proposals: [
    'org_id', 'id', 'repository_id', 'folder', 'resource_class', 'time_zone', 'state', 'commit_sha', 'tries', 'text', 'reasons', 'model', 'questions', 'usd', 'tokens_in', 'tokens_out', 'error_code', 'error_message', 'hosts',
    'pr_number', 'pr_url', 'pr_state', 'added_id', 'asked_by', 'asked_at', 'ended_at',
  ],
} as const satisfies Record<string, readonly string[]>

export const ENVIRONMENT_PERSONAL_COLUMNS = {
  environments: ['org_id', 'id', 'name', 'created_by', 'created_at'],
  environment_builds: ['org_id', 'environment_id', 'number', 'state', 'cause', 'asked_by', 'asked_at'],
  environment_proposals: ['org_id', 'id', 'repository_id', 'folder', 'state', 'asked_by', 'asked_at', 'ended_at'],
} as const satisfies Record<string, readonly string[]>
