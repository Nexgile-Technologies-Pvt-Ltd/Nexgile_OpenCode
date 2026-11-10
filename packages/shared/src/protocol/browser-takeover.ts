/**
 * Taking over one of the agent's browser sessions (BRW-03).
 *
 * The user has control of a session when they press Take over in the Browser panel's session bar,
 * when the agent asks them to (`browser_request_takeover`: a banner with the agent's reason, the
 * minutes left, Done and Skip), or when a page shows a security check only they can solve. While
 * they have it, the agent's browser calls wait; Give back (or Done, or Skip), sending the agent a
 * message, or closing the Browser panel hands it back, and the agent's next result says so.
 */

/** Why the user has the session: they took it, the agent asked, or a security check needs them. */
export type BrowserTakeoverKind = 'user' | 'request' | 'challenge'

/** How a takeover ended. */
export type BrowserTakeoverEnd = 'done' | 'skipped' | 'expired'

/**
 * What ended it: a button in the Browser panel, a chat message (which hands the browser back as
 * Give back does), closing the Browser panel, or the agent's wait running out.
 */
export type BrowserTakeoverEndedBy = 'panel' | 'message' | 'panel-closed' | 'timeout'

/** The user has the session. */
export interface BrowserTakeoverState {
  kind: BrowserTakeoverKind
  /** What the agent needs done, in its words (a request or a security check). */
  reason?: string
  since: number
  /** When the agent stops waiting for a request. */
  expiresAt?: number
  /** The last time the user typed, clicked or scrolled in the page while they had it. */
  lastUserInputAt?: number
}

/** How the last takeover ended, until the agent reads it. */
export interface BrowserTakeoverEnded {
  kind: BrowserTakeoverKind
  end: BrowserTakeoverEnd
  by: BrowserTakeoverEndedBy
  reason?: string
  since: number
  at: number
}

export interface BrowserTakeoverStatus {
  /** The session's browser exists. */
  exists: boolean
  takeover: BrowserTakeoverState | null
  ended: BrowserTakeoverEnded | null
}

/** What the agent's side asks of a session's takeover state. */
export type BrowserTakeoverAction =
  | { op: 'status' }
  /** The status, and `ended` is cleared: only one result is told how it ended. */
  | { op: 'consume' }
  /** The agent asks the user to take over (`browser_request_takeover`). */
  | { op: 'request'; reason: string; expiresAt: number }
  /** A security check only the user can solve: the session is theirs until they hand it back. */
  | { op: 'challenge'; reason: string }
  /** The agent's wait for a request ran out: it ends, or (`keep`) stays the user's as if they took it. */
  | { op: 'expire'; keep: boolean }

/** What the Browser panel does: Take over, Give back, Done, Skip, or the panel closing on it. */
export type BrowserTakeoverPanelAction = 'take-over' | 'give-back' | 'done' | 'skip' | 'panel-closed'

/** Longest reason shown on the banner; the model wrote it. */
export const BROWSER_TAKEOVER_REASON_MAX_CHARS = 300
/** How long the agent waits for a request when it names no time. */
export const BROWSER_TAKEOVER_DEFAULT_MINUTES = 10
export const BROWSER_TAKEOVER_MIN_MINUTES = 1
/** The ceiling, and how long an agent call waits after the user pressed Take over themselves. */
export const BROWSER_TAKEOVER_MAX_MINUTES = 30
/** A request that runs out while the user acted in the page this recently stays theirs. */
export const BROWSER_TAKEOVER_STILL_DRIVING_MS = 60_000

/** The model's reason as the user sees it: one line, clamped. Undefined when there is none. */
export function normalizeBrowserTakeoverReason(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const flat = raw.replace(/\s+/g, ' ').trim()
  if (!flat) return undefined
  return flat.length > BROWSER_TAKEOVER_REASON_MAX_CHARS ? `${flat.slice(0, BROWSER_TAKEOVER_REASON_MAX_CHARS - 1)}…` : flat
}

/** The minutes a request waits: the default when none is named, else clamped to 1–30. */
export function browserTakeoverMinutes(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return BROWSER_TAKEOVER_DEFAULT_MINUTES
  return Math.min(BROWSER_TAKEOVER_MAX_MINUTES, Math.max(BROWSER_TAKEOVER_MIN_MINUTES, Math.round(raw)))
}

const minutesText = (minutes: number) => `${minutes} minute${minutes === 1 ? '' : 's'}`

/** The result of `browser_request_takeover`, by how the request ended. */
export function browserTakeoverRequestResult(args: {
  name: string
  reason: string
  minutes: number
  outcome: { end: BrowserTakeoverEnd; by: BrowserTakeoverEndedBy } | 'still-driving' | 'closed'
}): string {
  const { name, reason, minutes, outcome } = args
  if (outcome === 'closed') {
    return `Browser session "${name}" was closed while the user had it (from the Browser panel, or the task ended). Your next call on it starts a new, empty session.`
  }
  if (outcome === 'still-driving') {
    return `No answer within ${minutesText(minutes)}, but the user is still working in browser session "${name}" (they acted in it less than a minute ago), so it stays theirs. Your next call on this session waits until they give it back, up to ${BROWSER_TAKEOVER_MAX_MINUTES} minutes.`
  }
  switch (outcome.end) {
    case 'done':
      if (outcome.by === 'panel-closed') {
        return `The user closed the Browser panel while they had browser session "${name}", which hands it back to you. What you asked: ${reason}\n\nThe snapshot below is current: check it to see whether that was done before going on.`
      }
      if (outcome.by === 'message') {
        return `The user sent you a message instead of pressing Done, which hands browser session "${name}" back to you. What you asked: ${reason}\n\nTheir message comes with this result, or right after it: read it before going on. The snapshot below is current: check it to see whether that was done.`
      }
      return `The user took over browser session "${name}" and pressed Done. What you asked: ${reason}\n\nThe page may have changed while they drove it; the snapshot below is current. Continue from it.`
    case 'skipped':
      return `The user skipped your request to take over browser session "${name}" (${reason}). Do not ask again for the same thing: mark what needed it as NOT VERIFIED and go on with what does not need it.`
    case 'expired':
      return `Nobody took over browser session "${name}" within ${minutesText(minutes)} (${reason}). The session is back with you; the snapshot below is current. Mark what needed the user as NOT VERIFIED unless the page shows it was done.`
  }
}

/** What the agent's next browser call on a session is told after the user had it. */
export function browserTakeoverHandBackNote(name: string, ended: BrowserTakeoverEnded): string {
  if (ended.kind === 'challenge') {
    return ended.end === 'skipped'
      ? `The user skipped the security check in browser session "${name}": the page may still ask for it. Do not try to solve it yourself; mark what needs it as NOT VERIFIED.`
      : `The user finished the security check in browser session "${name}" and gave it back. Take a fresh snapshot to continue.`
  }
  if (ended.by === 'message') {
    return `The user sent you a message while they had browser session "${name}", which hands it back to you. Read their message; the page may have changed, so take a fresh snapshot before you use earlier refs.`
  }
  if (ended.by === 'panel-closed') {
    return `The user closed the Browser panel while they had browser session "${name}", which hands it back to you. The page may have changed: take a fresh snapshot before you use earlier refs.`
  }
  return `The user took over browser session "${name}" and gave it back. The page may have changed while they had it: take a fresh snapshot before you use earlier refs.`
}

/** The error of a call that waited the whole time while the user kept the session. */
export function browserTakeoverWaitTimeoutError(name: string, minutes: number): string {
  return `The user still has browser session "${name}" after ${minutesText(minutes)}, so this call did not run. Ask them in the chat to give it back (Give back in the Browser panel), or go on without the browser.`
}
