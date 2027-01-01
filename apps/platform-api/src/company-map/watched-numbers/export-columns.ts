/** What an export holds of the numbers that somebody watches (USE-6): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
const SET = ['days', 'rule', 'rule_limit', 'least_rows', 'twice', 'quiet_days', 'hourly', 'week_days', 'month_day', 'minute', 'time_zone', 'tells_me'] as const
export const WATCHED_ORG_COLUMNS = {
  company_map_number_watches: ['org_id', 'id', 'person_id', 'number_id', ...SET, 'last_value', 'told_at', 'answered_at', 'paused', 'next_at', 'version', 'created_at', 'updated_at', 'rule_at'],
  company_map_number_hears: ['org_id', 'id', 'watch_id', 'user_id', 'room_id'],
  company_map_number_looks: ['org_id', 'id', 'watch_id', 'due_at', 'state', 'from_day', 'to_day', 'value', 'before', 'behind', 'sources', 'message', 'tries', 'ended_at', 'created_at'],
} as const satisfies Record<string, readonly string[]>
export const WATCHED_PERSONAL_COLUMNS = {
  company_map_number_watches: ['org_id', 'id', 'person_id', 'number_id', ...SET, 'paused', 'created_at', 'updated_at'],
  company_map_number_looks: ['org_id', 'id', 'watch_id', 'due_at', 'state', 'from_day', 'to_day', 'value', 'before', 'behind', 'sources', 'message', 'ended_at'],
  // that somebody else tells them about a number: the watch is that person's
  company_map_number_hears: ['org_id', 'user_id'],
} as const satisfies Record<string, readonly string[]>
