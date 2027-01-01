/** What an export holds of the matches of the company map (ONE-3): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. The keys of a pair are in no export: they are found again in the sources. */
export const MATCH_ORG_COLUMNS = {
  company_match_runs: ['org_id', 'id', 'entry_id', 'from_connection_id', 'to_connection_id', 'why', 'person_id', 'state', 'kind', 'numbers', 'news', 'reason', 'details', 'tries', 'created_at', 'begun_at', 'ended_at'],
  company_match_keeps: ['org_id', 'entry_id', 'from_connection_id', 'to_connection_id', 'person_id', 'since', 'paused', 'numbers', 'matched_at', 'full_at', 'next_at'],
  company_match_pairs: ['org_id', 'id', 'entry_id', 'result', 'pairs'],
} as const satisfies Record<string, readonly string[]>
export const MATCH_PERSONAL_COLUMNS = {
  company_match_runs: ['org_id', 'id', 'entry_id', 'why', 'state', 'created_at', 'ended_at'],
  company_match_keeps: ['org_id', 'entry_id', 'since', 'paused'],
} as const satisfies Record<string, readonly string[]>
