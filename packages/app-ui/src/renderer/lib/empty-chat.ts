/**
 * Whether an empty chat is deleted when the window leaves it. On the desktop every one is: one person uses the app. In
 * a workspace that several people share, only a chat this window made: somebody else's may be open on their screen, who
 * is about to write in it.
 */
export function discardsWhenLeft(sessionId: string, o: { shared: boolean; createdHere: ReadonlySet<string> }): boolean {
  return !o.shared || o.createdHere.has(sessionId)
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
