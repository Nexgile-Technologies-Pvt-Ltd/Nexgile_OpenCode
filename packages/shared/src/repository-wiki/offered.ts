/**
 * Whether chats get `read_repository_wiki` (WIS-3): only where the host has a wiki to read (it says so with `setRepositoryWikiHost`; the
 * cloud runner does). Apart from the words, because the tool lists of both backends ask.
 */
import { invalidateToolLists } from '../code-graph/index.ts'

/** Asked at each tool list, so that it follows a switch and a wiki that was written meanwhile; null where the host has none. */
let host: (() => boolean) | null = null

export function setRepositoryWikiHost(available: (() => boolean) | null): void {
  host = available
  invalidateToolLists()
}

export function isRepositoryWikiOffered(): boolean {
  return host?.() === true
}
