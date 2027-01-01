/** What an export holds of what became of the notes and the terms beside the company map (CMP-6): privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. */
export const NOTES_ORG_COLUMNS = {
  company_map_notes: ['org_id', 'id', 'note_id', 'term_id', 'became', 'reason', 'kind', 'entry_id', 'place', 'differs_by', 'read_version', 'entry_digest', 'by_model', 'read_at', 'decided_by', 'decided_at', 'asked_by', 'asked_at', 'version'],
} as const satisfies Record<string, readonly string[]>
export const NOTES_PERSONAL_COLUMNS = { company_map_notes: ['org_id', 'became', 'decided_by', 'decided_at', 'asked_by', 'asked_at'] } as const satisfies Record<string, readonly string[]>
