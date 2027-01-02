/** What an export holds of the drafts of the company map that an agent made (DRF-1): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. The work of the moment (`company_draft_work`) is in no export: it is gone when a run ends. */
export const DRAFT_ORG_COLUMNS = {
  company_draft_runs: ['org_id', 'id', 'person_id', 'about', 'model', 'most_usd', 'usd', 'tokens_in', 'tokens_out', 'asked_model', 'asked_sources', 'state', 'why', 'steps', 'left_out', 'open_points', 'numbers', 'created_at', 'begun_at', 'worked_ms', 'ended_at'],
  company_draft_sources: ['org_id', 'run_id', 'place', 'source_key', 'connection_id'],
  company_draft_papers: ['org_id', 'run_id', 'file_id', 'place', 'state', 'dated', 'used', 'dropped', 'newer'],
  company_draft_questions: ['org_id', 'run_id', 'id', 'place', 'asks', 'question', 'asked_at', 'answer', 'answered_by', 'answered_at'],
  company_draft_entries: ['org_id', 'run_id', 'kind', 'entry_id', 'part', 'title', 'place', 'written_at'],
} as const satisfies Record<string, readonly string[]>
export const DRAFT_PERSONAL_COLUMNS = {
  company_draft_runs: ['org_id', 'id', 'about', 'model', 'most_usd', 'state', 'created_at', 'ended_at'],
  company_draft_questions: ['org_id', 'run_id', 'id', 'answer', 'answered_at'],
} as const satisfies Record<string, readonly string[]>
