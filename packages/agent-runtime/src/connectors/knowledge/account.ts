/** The names under which the gateway and the connectors speak of a knowledge base and of its documents. Pure. */
import type { BasesAsOne } from '@nexgile/agent-spec/schema'
import { placeFrom, placeText } from '../../knowledge-bases/group/place.ts'

export const KNOWLEDGE = 'knowledge'
/** What stands in the place of an account of the area. No name of a connection has a "/". */
export const baseAccount = (base: string): string => `${KNOWLEDGE}/${base}`
/** Of several bases that are searched as one: no id of a base begins with a sign like theirs (`placeText`). */
export const groupAccount = (group: BasesAsOne): string => `${KNOWLEDGE}/${placeText(group)}`
export const isKnowledgeAccount = (account: string): boolean => account.startsWith(`${KNOWLEDGE}/`)
/** Null: it is of another system, or of several bases. */
export const baseOfAccount = (account: string): string | null => (isKnowledgeAccount(account) && groupOfAccount(account) === null ? account.slice(KNOWLEDGE.length + 1) : null)
export const groupOfAccount = (account: string): BasesAsOne | null => (isKnowledgeAccount(account) ? placeFrom(account.slice(KNOWLEDGE.length + 1)) : null)
/** The number of a document (`FoundDocument.page`): it stays the same with a new text. */
export const numberOfDocument = (base: string, name: string): string => `${baseAccount(base)}/${name}`
/** The base of a document, by this number. Null: it is of another system. */
export const baseOfNumber = (page: string): string | null => /^knowledge\/([^/]+)\//.exec(page)?.[1] ?? null
