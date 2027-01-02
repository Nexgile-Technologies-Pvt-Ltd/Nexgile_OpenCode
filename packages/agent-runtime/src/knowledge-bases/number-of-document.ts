/** What the record of a run calls a document of a knowledge base (`FoundDocument.page`): it stays the same with a new text. The gateway and the connectors use it too (`connectors/knowledge/account.ts`). Pure. */
export const KNOWLEDGE = 'knowledge'
export const numberOfDocument = (base: string, name: string): string => `${KNOWLEDGE}/${base}/${name}`
