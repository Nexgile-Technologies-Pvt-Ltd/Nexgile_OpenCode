/** The columns of the check of public code that an export holds (SCN-7): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. The key of an outside service is never among them. */
export const PUBLIC_CODE_ORG_COLUMNS = {
  public_code_settings: [
    'org_id', 'is_on', 'rules', 'waits_for_check', 'allowed', 'service_address', 'service_agreed_by', 'service_agreed_at', 'service_problem', 'version', 'changed_by', 'changed_at',
  ],
  public_code_checks: [
    'org_id', 'id', 'repository_id', 'workspace_id', 'branch', 'commit_sha', 'pr_number', 'pr_url', 'state', 'whys', 'outcome', 'hits', 'lines', 'files', 'set_made', 'service', 'created_at', 'updated_at',
  ],
} as const satisfies Record<string, readonly string[]>
