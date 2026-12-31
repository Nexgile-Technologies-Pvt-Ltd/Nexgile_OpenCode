/** The columns of the findings that an export holds (SCN-1): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const SECURITY_ORG_COLUMNS = {
  security_findings: [
    'org_id', 'id', 'repository_id', 'area', 'kind', 'cwe', 'severity', 'is_severity_set', 'confidence', 'title', 'description', 'steps', 'proposal', 'told_by', 'path', 'start_line', 'end_line', 'code',
    'dependency', 'advisories', 'state', 'open_state', 'state_reason', 'state_by', 'state_at', 'accepted_until', 'accepted_ends_at', 'assignee_id', 'first_seen_at', 'last_seen_at', 'opened_at', 'closed_at',
    'version', 'changed_at',
  ],
  security_finding_places: [
    'org_id', 'finding_id', 'source_kind', 'source_name', 'branch', 'source_ref', 'source_key', 'source_rule', 'source_url', 'severity', 'path', 'start_line', 'end_line', 'commit_sha', 'first_seen_at',
    'last_seen_at', 'gone_at', 'gone_why',
  ],
  security_finding_events: ['org_id', 'id', 'finding_id', 'at', 'what', 'from_state', 'to_state', 'details', 'reason', 'by_user'],
  security_takes: ['org_id', 'id', 'repository_id', 'source_kind', 'source_name', 'branch', 'commit_sha', 'is_whole', 'found', 'added', 'back', 'gone', 'seen_at', 'taken_at', 'taken_by'],
  security_repairs: ['org_id', 'id', 'repository_id', 'thread_id', 'branch', 'asked_by', 'asked_at', 'pr_number', 'pr_url', 'ended_at', 'ended_why'],
  security_repair_findings: ['org_id', 'repair_id', 'finding_id'],
  security_settings: ['org_id', 'accept_needs_admin', 'tell_from', 'version', 'changed_by', 'changed_at'],
} as const satisfies Record<string, readonly string[]>

export const SECURITY_PERSONAL_COLUMNS = {
  security_finding_events: ['org_id', 'finding_id', 'at', 'what', 'from_state', 'to_state', 'reason', 'by_user'],
} as const satisfies Record<string, readonly string[]>
