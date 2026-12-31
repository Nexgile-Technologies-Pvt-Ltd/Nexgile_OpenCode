/**
 * Whether chats get the tools `database_*` (WIS-4): only where the host reaches the databases of an organisation, and only while there is one that somebody of
 * its chats may ask (it says so with `setDatabasesHost`; the cloud runner does). Apart from the words, because the tool lists of both backends ask.
 */
import { invalidateToolLists } from '../code-graph/index.ts'

/** Asked at each tool list, so that it follows a switch and a database that was connected meanwhile; null where the host has none. */
let host: (() => boolean) | null = null

export function setDatabasesHost(available: (() => boolean) | null): void {
  host = available
  invalidateToolLists()
}

export function areDatabasesOffered(): boolean {
  return host?.() === true
}
