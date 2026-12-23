/**
 * Whether chats get `code_history` (DBR-3): the host answers it (it says so with `setCodeHistoryHost`; the work is in
 * packages/server-core/src/services/code-history). Here, apart from the work, because the tool lists of both backends ask.
 */
import { invalidateToolLists } from '../code-graph/index.ts'

/** Asked at each tool list, so that it follows a switch; null where the host does not answer the tool. */
let host: (() => boolean) | null = null

export function setCodeHistoryHost(available: (() => boolean) | null): void {
  host = available
  invalidateToolLists()
}

export function isCodeHistoryOffered(): boolean {
  return host?.() === true
}
