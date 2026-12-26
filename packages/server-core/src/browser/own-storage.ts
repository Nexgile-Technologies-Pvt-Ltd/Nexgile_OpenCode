/**
 * #1743: chat sessions whose browser starts empty and leaves nothing behind.
 *
 * The `main` browser of a chat nobody started uses the workspace's own profile, whose cookies and local storage are kept
 * on disk for the next one (a scheduled task signs in once). A test run by the agent must not: what an earlier run left
 * behind (who is signed in, what is in the basket) would decide its results, and an account whose approval was taken back
 * would still be signed in. Whoever makes such a session names it here before its browser opens
 * (`handlers/rpc/spec-test-execution.ts`); the browser host reads it when it makes the session's browser and keeps that
 * browser's storage in memory, for as long as the session lives.
 */
const sessions = new Set<string>()

export function keepBrowserStorageToSession(sessionId: string, own: boolean): void {
  if (own) sessions.add(sessionId)
  else sessions.delete(sessionId)
}

export function browserStorageIsSessions(sessionId: string): boolean {
  return sessions.has(sessionId)
}
