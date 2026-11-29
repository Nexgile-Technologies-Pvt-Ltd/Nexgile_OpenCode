/**
 * The agent's named browser sessions (BRW-02).
 *
 * A task may open several sessions in the built-in browser (`browser_tool`'s `session` argument,
 * default "main"), each with its own cookies, storage and tabs. "main" shares the browser's
 * persistent profile with the user's own browsing (its imported cookies and sign-ins); every other
 * session starts empty in a profile of its own that is gone when the session ends.
 */

/** The session a call uses when it names none. */
export const DEFAULT_BROWSER_SESSION = 'main'

/** A session name: a letter, then up to 31 letters, digits, "-" or "_". */
export const BROWSER_SESSION_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/

export function isValidBrowserSessionName(name: string): boolean {
  return BROWSER_SESSION_NAME_PATTERN.test(name)
}

/** The session a call means: its name, or "main" when it names none (or an empty one). */
export function normalizeBrowserSessionName(name: string | null | undefined): string {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  return trimmed || DEFAULT_BROWSER_SESSION
}

/** The in-memory Electron partition of a named session's browser (no `persist:`: nothing is kept). */
export function namedSessionPartition(instanceId: string): string {
  return `nexgile-browser-session-${instanceId}`
}

/** Why a session ended before the agent's call: the user closed it in the Browser panel, or the browser closed unexpectedly. */
export type BrowserSessionEndReason = 'closed' | 'lost'

/** What the agent's next call on an ended session is told, ahead of its result. */
export function browserSessionStartsOverNote(name: string, reason: BrowserSessionEndReason): string {
  if (reason === 'closed') {
    return name === DEFAULT_BROWSER_SESSION
      ? `The user closed session "${name}" in the Browser panel; this call starts it again with no pages open. The browser's saved sign-ins and imported cookies are still there.`
      : `The user closed session "${name}" in the Browser panel; this call starts it again, empty.`
  }
  return name === DEFAULT_BROWSER_SESSION
    ? `This session starts over in a new browser: the browser closed unexpectedly, so the pages and tabs it had are gone. Check that you are still signed in before you check anything that needs it.`
    : `This session starts over in a new browser: the browser closed unexpectedly, so the pages, cookies, storage and tabs it had are gone. Sign in or set things up again before you check anything that needs them.`
}

/** The error of a call whose session was lost while it ran. */
export function browserSessionLostError(name: string, detail: string): string {
  return `The browser session "${name}" was lost (${detail}). Call the tool again to start a new one.`
}
