/** The columns of the findings that an export holds (SCN-1): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const SECURITY_ORG_COLUMNS = {
  security_findings: [
    'org_id', 'id', 'repository_id', 'area', 'kind', 'cwe', 'severity', 'is_severity_set', 'confidence', 'title', 'description', 'steps', 'proposal', 'told_by', 'path', 'start_line', 'end_line', 'code',
    'dependency', 'advisories', 'state', 'open_state', 'state_reason', 'state_by', 'state_at', 'accepted_until', 'accepted_ends_at', 'assignee_id', 'first_seen_at', 'last_seen_at', 'opened_at', 'closed_at',
    'version', 'changed_at', 'reach', 'reach_by', 'reach_from', 'reach_at', 'amount',
  ],
  security_finding_places: [
    'org_id', 'finding_id', 'source_kind', 'source_name', 'branch', 'source_ref', 'source_key', 'source_rule', 'source_url', 'severity', 'path', 'start_line', 'end_line', 'commit_sha', 'first_seen_at',
    'last_seen_at', 'gone_at', 'gone_why',
  ],
  security_finding_events: ['org_id', 'id', 'finding_id', 'at', 'what', 'from_state', 'to_state', 'details', 'reason', 'by_user'],
  security_takes: ['org_id', 'id', 'repository_id', 'source_kind', 'source_name', 'branch', 'commit_sha', 'is_whole', 'found', 'added', 'back', 'gone', 'seen_at', 'taken_at', 'taken_by', 'area'],
  security_repairs: ['org_id', 'id', 'repository_id', 'thread_id', 'branch', 'asked_by', 'asked_at', 'pr_number', 'pr_url', 'ended_at', 'ended_why', 'measured'],
  security_repair_findings: ['org_id', 'repair_id', 'finding_id', 'n'],
  security_settings: ['org_id', 'accept_needs_admin', 'tell_from', 'repairs_at_once', 'version', 'changed_by', 'changed_at'],
  security_sources: [
    'org_id', 'id', 'kind', 'name', 'address', 'account', 'settings', 'takes_new', 'writes_back', 'is_paused', 'problem', 'problem_at', 'last_read_at', 'next_read_at', 'version', 'created_by', 'created_at', 'changed_at',
  ],
  security_source_projects: ['org_id', 'id', 'source_id', 'key', 'name', 'branch', 'path', 'url', 'repository_id', 'is_chosen', 'is_on', 'is_there', 'problem', 'last_read_at', 'open'],
  security_source_entries: ['org_id', 'project_id', 'key', 'finding_id', 'number', 'url', 'state', 'said', 'fixed_in', 'first_seen_at', 'last_seen_at', 'wants', 'wants_at', 'written_at', 'refused'],
  security_batches: ['org_id', 'id', 'kind', 'group_key', 'area', 'finding_kind', 'rule', 'note', 'asked_by', 'asked_at', 'stopped_by', 'stopped_at', 'ended_at'],
  security_batch_pieces: ['org_id', 'batch_id', 'n', 'repository_id', 'packages', 'findings', 'state', 'outcome', 'why', 'repair_id', 'changed_at'],
  security_package_places: ['org_id', 'id', 'repository_id', 'kind', 'ref_type', 'ref_name', 'commit_sha', 'read_at', 'first_read_at', 'problem', 'problem_at', 'is_cut', 'marked_by', 'created_at'],
  security_package_files: ['org_id', 'id', 'place_id', 'path', 'ecosystem', 'problem', 'is_whole', 'packages', 'owners', 'needs', 'read_at'],
  security_packages: ['org_id', 'file_id', 'ecosystem', 'name', 'version', 'asks', 'is_direct', 'is_dev', 'through', 'git_commit', 'is_git', 'since_at', 'is_since_least'],
  security_package_notices: ['org_id', 'advisory_id', 'severity', 'found_at', 'told_at'],
} as const satisfies Record<string, readonly string[]>

export const SECURITY_PERSONAL_COLUMNS = {
  security_finding_events: ['org_id', 'finding_id', 'at', 'what', 'from_state', 'to_state', 'reason', 'by_user'],
} as const satisfies Record<string, readonly string[]>
