/**
 * Whether chats get the tools `database_*` (WIS-4): only where the host reaches the databases of an organisation, and only while there is one that somebody of
 * its chats may ask (it says so with `setDatabasesHost`; the cloud runner does). The same for the tools of the company map (ACR-3), which are there only together with the others. Apart from
 * the words, because the tool lists of both backends ask.
 *
 * USE-2: a chat on somebody's own computer has neither. It gets `company_map_ask` while the sign-in of the computer to Nexgile Cloud may ask a company map (`setMapQuestionsHost`; the desktop app does).
 */
import { invalidateToolLists } from '../code-graph/index.ts'

/** Asked at each tool list, so that it follows a switch and a database that was connected meanwhile; null where the host has none. */
let host: (() => boolean) | null = null
let map: (() => boolean) | null = null

/** `hasMap`: whether somebody of its chats may ask with the company map. */
export function setDatabasesHost(available: (() => boolean) | null, hasMap: (() => boolean) | null = null): void {
  host = available
  map = hasMap
  invalidateToolLists()
}

export function areDatabasesOffered(): boolean {
  return host?.() === true
}
export function isCompanyMapOffered(): boolean {
  return areDatabasesOffered() && map?.() === true
}

/** Null where the host does not ask in words. */
let questions: (() => boolean) | null = null
export function setMapQuestionsHost(available: (() => boolean) | null): void {
  questions = available
  invalidateToolLists()
}
export function areMapQuestionsOffered(): boolean {
  return questions?.() === true
}
