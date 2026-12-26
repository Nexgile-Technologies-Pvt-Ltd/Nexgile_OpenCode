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
