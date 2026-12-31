/** What an export of a person's data holds of the pull requests that they read here (PRQ-4): privacy.ts writes it, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names it. */
export const PULL_REQUEST_PERSONAL_COLUMNS = {
  pull_request_read_files: ['org_id', 'user_id', 'path', 'read_at'],
  pull_request_explanations: ['org_id', 'asked_by', 'asked_at'],
  pull_requests: ['repository_id', 'number', 'url'],
} as const satisfies Record<string, readonly string[]>
