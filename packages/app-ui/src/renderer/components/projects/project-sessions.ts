/**
 * The chats a workstream's page lists while Threads are off: the person's own and the threads' (each an ordinary chat
 * then), newest first. The coordinator's chat is the app's, not a chat to read or write in, so it is left out as in
 * every other list; so are archived chats and the chats an agent opened under one.
 */

import type { SessionMeta } from '@/atoms/sessions'
import { getSessionTitle, isListedChat } from '@/utils/session'

export function projectPageSessions(metas: Iterable<SessionMeta>, projectId: string): Array<{ id: string; name: string }> {
  return [...metas]
    .filter(meta => meta.projectId === projectId && isListedChat(meta) && !meta.isArchived && !meta.parentSessionId)
    .sort((a, b) => (b.lastMessageAt ?? b.createdAt ?? 0) - (a.lastMessageAt ?? a.createdAt ?? 0))
    .map(meta => ({ id: meta.id, name: getSessionTitle(meta) }))
}
