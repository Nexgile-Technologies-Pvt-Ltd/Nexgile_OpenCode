/** What an entry of the business map can be. Each kind is a folder of the package: `ontology/objects`, `ontology/links` and so on. */
export const ENTRY_KINDS = ['object', 'link', 'number', 'example', 'read', 'rule', 'action'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]
