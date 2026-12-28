/** The names under which the gateway and the connectors speak of a knowledge base and of its documents. Pure. */
export const KNOWLEDGE = 'knowledge'
/** What stands in the place of an account of the area. No name of a connection has a "/". */
export const baseAccount = (base: string): string => `${KNOWLEDGE}/${base}`
export const baseOfAccount = (account: string): string | null => (account.startsWith(`${KNOWLEDGE}/`) ? account.slice(KNOWLEDGE.length + 1) : null)
/** The number of a document (`FoundDocument.page`): it stays the same with a new text. */
export const numberOfDocument = (base: string, name: string): string => `${baseAccount(base)}/${name}`
