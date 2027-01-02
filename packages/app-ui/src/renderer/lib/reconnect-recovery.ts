import type { SessionMeta } from '@/atoms/sessions'

export function getSessionsToRefreshAfterStaleReconnect(
  metaMap: Map<string, SessionMeta>,
  activeSessionId: string | null
): string[] {
  const refreshIds = new Set<string>()

  if (activeSessionId) {
    refreshIds.add(activeSessionId)
  }

  for (const [sessionId, meta] of metaMap) {
    if (meta.isProcessing) {
      refreshIds.add(sessionId)
    }
  }

  return [...refreshIds]
}

/** So many chats are asked for at once. */
const AT_ONCE = 20

/**
 * Of the chats that the list after a long loss of the connection left out: those that somebody deleted meanwhile. The
 * list alone does not say so, as it may come before the server knows which workspace this window shows: each chat is
 * asked for by itself (`ask` gives null for one that is not there), and a list without a single chat proves nothing.
 */
export async function deletedMeanwhile(missing: readonly string[], listed: number, ask: (sessionId: string) => Promise<unknown>): Promise<string[]> {
  const gone: string[] = []
  if (listed === 0) return gone
  for (let i = 0; i < missing.length; i += AT_ONCE) {
    const some = missing.slice(i, i + AT_ONCE)
    const isGone = await Promise.all(some.map((id) => ask(id).then((found) => found === null, () => false)))
    gone.push(...some.filter((_, n) => isGone[n]))
  }
  return gone
}
