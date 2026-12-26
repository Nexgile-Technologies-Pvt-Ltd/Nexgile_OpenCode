/**
 * Whether an empty chat is deleted when the window leaves it. On the desktop every one is: one person uses the app. In
 * a workspace that several people share, only a chat this window made: somebody else's may be open on their screen, who
 * is about to write in it.
 */
export function discardsWhenLeft(sessionId: string, o: { shared: boolean; createdHere: Pick<ChatsMadeHere, 'has'> }): boolean {
  return !o.shared || o.createdHere.has(sessionId)
}

const MADE_HERE_KEY = 'nexgile-chats-made-here'
/** The newest chats that are remembered over a reload. */
const MADE_HERE = 200

/** The chats a window made. */
export interface ChatsMadeHere {
  has(sessionId: string): boolean
  add(sessionId: string): void
}

/**
 * The chats this window made. In a browser they are kept for the tab, over a reload too: an empty chat that was open
 * then would otherwise stay in everybody's list for good. Where the browser refuses the storage they are known until
 * the next reload.
 */
export function chatsMadeHere(storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => window.sessionStorage): ChatsMadeHere {
  const made = new Set<string>()
  try {
    const kept: unknown = JSON.parse(storage().getItem(MADE_HERE_KEY) ?? '[]')
    if (Array.isArray(kept)) for (const id of kept) if (typeof id === 'string') made.add(id)
  } catch {
    // refused, or not ours: nothing is known of the time before
  }
  return {
    has: sessionId => made.has(sessionId),
    add: sessionId => {
      made.add(sessionId)
      try {
        storage().setItem(MADE_HERE_KEY, JSON.stringify([...made].slice(-MADE_HERE)))
      } catch {
        // refused, or full: known until the next reload
      }
    },
  }
}

/** Whether something waits in a chat's box that was not sent: words, or only files without a word. */
export function holdsDraft(text: string, files: readonly unknown[]): boolean {
  return text.trim() !== '' || files.length > 0
}

/** Chats whose dictated words are being transcribed, each with how many recordings. */
const dictated = new Map<string, number>()

/** Words are on their way into this chat's box: it is not empty until the returned function is called. */
export function awaitDictation(sessionId: string): () => void {
  dictated.set(sessionId, (dictated.get(sessionId) ?? 0) + 1)
  let done = false
  return () => {
    if (done) return
    done = true
    const left = (dictated.get(sessionId) ?? 1) - 1
    if (left > 0) dictated.set(sessionId, left)
    else dictated.delete(sessionId)
  }
}

export function awaitsDictation(sessionId: string): boolean {
  return dictated.has(sessionId)
}
