/**
 * Which chats stand on the screen of this window, and when the others stood there last. The atom of a chat tells it
 * (`sessionAtomFamily`): a chat is shown while some part of the page listens to it. What is not shown may let go of
 * its messages after a while (`letGoOfMessagesAtom`).
 */
const parts = new Map<string, number>()
const seenAt = new Map<string, number>()

/** A part of the page shows this chat, until the function it gets is called. */
export function sessionShown(sessionId: string): () => void {
  parts.set(sessionId, (parts.get(sessionId) ?? 0) + 1)
  seenAt.delete(sessionId)
  return () => {
    const left = (parts.get(sessionId) ?? 1) - 1
    if (left > 0) {
      parts.set(sessionId, left)
      return
    }
    parts.delete(sessionId)
    seenAt.set(sessionId, Date.now())
  }
}

/** Somebody is about to look at this chat: its messages were just asked for. */
export function sessionAskedFor(sessionId: string): void {
  if (!parts.has(sessionId)) seenAt.set(sessionId, Date.now())
}

export const isSessionShown = (sessionId: string): boolean => parts.has(sessionId)

/** When somebody looked at this chat last; 0 for one that nobody looked at since the page was opened. */
export const sessionSeenAt = (sessionId: string): number => seenAt.get(sessionId) ?? 0

export function forgetSessionSeen(sessionId: string): void {
  seenAt.delete(sessionId)
}
