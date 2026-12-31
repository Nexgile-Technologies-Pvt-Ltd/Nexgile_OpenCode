/** The columns of the wikis that an export holds (WIS-3): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const WIKI_ORG_COLUMNS = {
  repository_wikis: [
    'org_id', 'repository_id', 'is_on', 'is_automatic', 'pace', 'monthly_usd', 'audience', 'language', 'left_out', 'model', 'version', 'file', 'folder', 'commit_sha', 'checked_at', 'unread', 'pr_number', 'pr_url',
    'pr_branch', 'pr_state', 'pr_commit', 'created_by', 'created_at', 'updated_at',
  ],
  repository_wiki_pages: ['id', 'org_id', 'repository_id', 'slug', 'parent', 'kind', 'title', 'about', 'position', 'files', 'commit_sha', 'checked_at', 'written_at', 'version'],
  repository_wiki_sections: ['id', 'org_id', 'page_id', 'position', 'heading', 'body', 'by_hand', 'written_by', 'written_at', 'is_removed', 'look_commit', 'look_at', 'offer'],
  repository_wiki_runs: [
    'id', 'org_id', 'repository_id', 'kind', 'state', 'problem', 'commit_sha', 'pages', 'written', 'model', 'calls', 'tokens_in', 'tokens_out', 'cost_usd', 'requested_by', 'started_at', 'ended_at',
  ],
  org_wiki_settings: ['org_id', 'is_automatic', 'automatic_from', 'monthly_usd', 'version', 'updated_by', 'updated_at'],
} as const satisfies Record<string, readonly string[]>

export const WIKI_PERSONAL_COLUMNS = {
  repository_wiki_sections: ['org_id', 'heading', 'body', 'is_removed', 'written_by', 'written_at'],
  repository_wiki_pages: ['repository_id', 'slug', 'title'],
} as const satisfies Record<string, readonly string[]>
