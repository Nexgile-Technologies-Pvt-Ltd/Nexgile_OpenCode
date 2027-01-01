/** The columns of the numbers that an export holds (CTL-11): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const BENEFIT_ORG_COLUMNS = {
  benefit_orgs: ['org_id', 'request_minutes', 'look_minutes', 'people_shown', 'people_shown_at', 'version', 'updated_by', 'updated_at', 'time_zone', 'began_on', 'counted_until', 'counted_at'],
  benefit_requests: ['org_id', 'repository_id', 'number', 'state', 'made_by', 'work', 'threads', 'opened_at', 'ended_at', 'is_changed', 'takes_back', 'takes_back_commits', 'merge_commit', 'cost_microusd'],
} as const satisfies Record<string, readonly string[]>

export const BENEFIT_PERSONAL_COLUMNS = {
  benefit_days: ['org_id', 'day', 'user_id', 'place', 'thread', 'work', 'microusd'],
  benefit_requests: ['org_id', 'repository_id', 'number', 'state', 'made_by', 'work', 'user_id', 'place', 'opened_at', 'ended_at'],
  benefit_threads: ['org_id', 'workspace_id', 'thread', 'ended_at', 'user_id', 'place', 'repository_id', 'work'],
} as const satisfies Record<string, readonly string[]>
