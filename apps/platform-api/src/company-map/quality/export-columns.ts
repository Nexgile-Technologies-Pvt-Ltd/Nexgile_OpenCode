/** What an export holds of the questions with known answers (PRV-2): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. A known answer is a value of a source: it is in the export of the organisation alone. */
export const QUALITY_ORG_COLUMNS = {
  company_map_questions: ['org_id', 'id', 'question', 'known', 'page_id', 'needs', 'revision', 'added_by', 'added_at', 'changed_at'],
  company_map_measures: ['org_id', 'id', 'why', 'person_id', 'state', 'ended', 'version', 'version_at', 'model', 'time_zone', 'created_at', 'ended_at'],
  company_map_measured: ['org_id', 'measure_id', 'question_id', 'question_revision', 'verdict', 'is_warned', 'is_worse', 'why', 'connection_id', 'plan', 'usd', 'rounds', 'measured_at'],
  company_map_gates: ['org_id', 'state', 'counts_version', 'model', 'person_id', 'measure_id', 'since', 'touched_at', 'not_measured', 'not_measured_at'],
} as const satisfies Record<string, readonly string[]>
export const QUALITY_PERSONAL_COLUMNS = {
  company_map_questions: ['org_id', 'id', 'question', 'added_at', 'changed_at'],
  company_map_measures: ['org_id', 'id', 'why', 'state', 'model', 'created_at', 'ended_at'],
} as const satisfies Record<string, readonly string[]>
