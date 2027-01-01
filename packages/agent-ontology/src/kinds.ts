/** Each of these kinds is a folder of the package: `ontology/objects`, `ontology/links` and so on, with one file for each entry. */
export const FILE_KINDS = ['object', 'link', 'thing', 'word', 'number', 'example', 'read', 'rule', 'action'] as const
export type FileKind = (typeof FILE_KINDS)[number]
/**
 * What an entry of the business map can be: what has a file of its own, and a variant of a decision table (`entry/variants.ts`). It stands in the
 * file of its rule, and somebody else approves it.
 */
export const ENTRY_KINDS = [...FILE_KINDS, 'variant'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]
/** Two lists whose records are matched without a common number: only the company map has such an entry, and no package (`@nexgile/data-across/match` has its shape). */
export type AnyKind = EntryKind | 'match'
