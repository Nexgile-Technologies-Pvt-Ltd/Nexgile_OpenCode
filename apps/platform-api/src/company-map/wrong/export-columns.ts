/** What an export holds of the answers that somebody called wrong (DRF-5): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const WRONG_ORG_COLUMNS = {
  company_wrong_answers: ['org_id', 'id', 'question', 'connection_id', 'plan', 'needs', 'state', 'cause', 'reason', 'sentence', 'entry', 'change', 'time_zone', 'looker_id', 'model', 'usd', 'rounds', 'created_at', 'looked_at', 'proposed_at', 'ended_at', 'ended_by'],
  company_wrong_said: ['org_id', 'id', 'wrong_id', 'person_id', 'about_kind', 'about_id', 'question', 'said', 'right_is', 'right_row', 'at'],
} as const satisfies Record<string, readonly string[]>
export const WRONG_PERSONAL_COLUMNS = {
  company_wrong_said: ['org_id', 'id', 'about_kind', 'about_id', 'question', 'said', 'right_is', 'right_row', 'at'],
} as const satisfies Record<string, readonly string[]>
