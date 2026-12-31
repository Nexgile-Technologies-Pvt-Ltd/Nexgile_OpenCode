/** What an export of a person's data holds of the pull requests that they read and wrote about here (PRQ-4, PRQ-5): privacy.ts writes it, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names it. */
export const PULL_REQUEST_PERSONAL_COLUMNS = {
  pull_request_read_files: ['org_id', 'user_id', 'path', 'read_at'],
  pull_request_explanations: ['org_id', 'asked_by', 'asked_at'],
  pull_request_own_reviews: ['org_id', 'user_id', 'body', 'state', 'decision', 'as_person', 'head_sha', 'problem', 'part', 'words', 'total', 'there', 'asked_at', 'done_at', 'updated_at'],
  pull_request_drafts: ['org_id', 'user_id', 'path', 'side', 'line_from', 'line_to', 'reply_to', 'head_sha', 'body', 'words', 'created_at', 'updated_at'],
  pull_request_questions: ['org_id', 'user_id', 'head_sha', 'question', 'place', 'answer', 'model', 'asked_at', 'answered_at'],
  pull_request_repairs: ['org_id', 'about', 'thread_id', 'asked_by', 'asked_at'],
  pull_requests: ['repository_id', 'number', 'url'],
} as const satisfies Record<string, readonly string[]>
