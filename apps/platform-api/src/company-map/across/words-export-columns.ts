/** What an export holds of what words mean for a person (USE-1): words-privacy.ts writes them, and `EXPORTED_COLUMNS` (privacy/export-tables.ts) names them. Only for the person. */
export const MAP_WORDS_PERSONAL_COLUMNS = { company_map_word_choices: ['org_id', 'id', 'person_id', 'word', 'said', 'means', 'chosen_at'] } as const satisfies Record<string, readonly string[]>
