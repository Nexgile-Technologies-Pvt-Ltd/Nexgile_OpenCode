/**
 * @nexgile/agent-ontology: the business map. It drafts objects, links, rules and actions from databases, descriptions of services and
 * documents, tests them on data, and compares them with their sources.
 *
 * It imports only @nexgile/agent-spec, and no `node:` or `bun` module, so that Studio shows the same answer as the Runtime
 * (scripts/__tests__/agent-packages-scope.test.ts). What reads a file, a database or the network gets it handed in. Each part is a
 * folder with an `index.ts`, and is imported as `@nexgile/agent-ontology/<folder>`.
 */

/** What an entry of the business map can be. */
export const ENTRY_KINDS = ['object', 'link', 'rule', 'action'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]
