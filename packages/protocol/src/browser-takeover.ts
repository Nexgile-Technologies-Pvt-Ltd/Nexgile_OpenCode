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
 * Give back does), closing the Browser panel, the agent's wait running out, or the user stopping
 * the turn while the agent waited for its request (`stopped`, which ends the request as skipped).
 */
export type BrowserTakeoverEndedBy = 'panel' | 'message' | 'panel-closed' | 'timeout' | 'stopped'

/**
 * In the cloud (RUN-14), the member who has the browser: their user id (`principal.sub`) and display
 * name, so the other watchers see "<name> has the browser". The desktop has one person and sets none.
 */
export interface BrowserTakeoverHolder {
  sub: string
  name: string
}

/** The user has the session. */
export interface BrowserTakeoverState {
  kind: BrowserTakeoverKind
  /** RUN-14: the member who has it in the cloud; none while the agent's request or check waits for someone. */
  holder?: BrowserTakeoverHolder
  /** What the agent needs done, in its words (a request or a security check). */
  reason?: string
  since: number
  /** When the agent stops waiting for a request. */
  expiresAt?: number
  /** The last time the user typed, clicked or scrolled in the page while they had it. */
  lastUserInputAt?: number
  /**
   * RUN-14: the member took it at the agent's request, which has since run out or ended with the
   * turn, and still has it: only they see the picture until they give it back.
   */
  signingIn?: true
  /** BRW-09: the agent asked them to record a journey test; what they do is recorded until Done. */
  record?: { name?: string }
  /** BRW-13: the agent's call that waits for the session back, named as Pause names its held one. */
  awaiting?: Omit<BrowserHeldCall, 'since'>
}

/**
 * Whether only the member who has the browser sees its picture (RUN-14): they took it at the agent's
 * request or at a security check, which is often a sign-in.
 */
export function onlyHolderSeesBrowser(takeover: Pick<BrowserTakeoverState, 'kind' | 'holder' | 'signingIn'> | null | undefined): boolean {
  if (!takeover?.holder) return false
  return takeover.kind !== 'user' || takeover.signingIn === true
}

/** BRW-09: what came of a recording the agent asked for, when the user pressed Done or Skip. */
export interface BrowserTakeoverRecording {
  /** The journey saved in the chat's e2e folder. */
  saved?: { path: string; relative: string; variables: string[]; stepCount: number; code: string }
  /** Why nothing was saved: skipped, no steps, the user stopped it in the panel, no folder… */
  notSaved?: string
}

/** How the last takeover ended, until the agent reads it. */
export interface BrowserTakeoverEnded {
  kind: BrowserTakeoverKind
  end: BrowserTakeoverEnd
  by: BrowserTakeoverEndedBy
  /** RUN-14: the member who had it in the cloud. */
  holder?: BrowserTakeoverHolder
  reason?: string
  since: number
  at: number
  /** BRW-09: the request was a recording; what came of it. */
  recording?: BrowserTakeoverRecording
}

export interface BrowserTakeoverStatus {
  /** The session's browser exists. */
  exists: boolean
  takeover: BrowserTakeoverState | null
  ended: BrowserTakeoverEnded | null
  /** Pause (BRW-04): whether the user paused the agent's browser actions, and the call it holds. */
  pause?: BrowserPauseState
  /** The answer to a `gate` or `unhold`: the call may run (and why), or it waits as `holdId`. */
  gate?: BrowserPauseGate
}

/**
 * Pause, Step and Resume (BRW-04). Pause in the session bar holds the agent's next browser call in
 * front of the browser (the call under way finishes first); the bar names what it would do. Step
 * runs exactly that one call (or, with none waiting, the next to arrive) and holds the one after
 * it; Resume lets every waiting call run and ends the pause.
 */
export interface BrowserHeldCall {
  /** The browser_tool command that waits ("click", "navigate"…), or `request_takeover`. */
  command: string
  /** What it acts on, in the agent's words: the page it opens, the element it clicks. */
  target?: string
  since: number
}

export interface BrowserPauseState {
  paused: boolean
  /** The call Pause holds right now, oldest first; none when nothing waits. */
  held: BrowserHeldCall | null
}

/** Whether a call passes Pause: it runs (Step let it through, or Resume), or it waits as `holdId`. */
export type BrowserPauseGate =
  | { pass: true; how?: 'step' | 'resume' }
  | { pass: false; holdId: string }

/** What the agent's side asks of a session's takeover state. */
export type BrowserTakeoverAction =
  /** The status; a call waiting for the session back names itself (`awaiting`) for the panel (BRW-13). */
  | { op: 'status'; awaiting?: Omit<BrowserHeldCall, 'since'> }
  /** The status, and `ended` is cleared: only one result is told how it ended. */
  | { op: 'consume' }
  /** The agent asks the user to take over (`browser_request_takeover`). */
  | { op: 'request'; reason: string; expiresAt: number; record?: { name?: string } }
  /** A security check only the user can solve: the session is theirs until they hand it back. */
  | { op: 'challenge'; reason: string }
  /** The agent's wait for a request ran out: it ends, or (`keep`) stays the user's as if they took it. */
  | { op: 'expire'; keep: boolean }
  /**
   * A call asks to pass Pause (BRW-04): it runs at once when nothing is paused, else it waits as
   * the `holdId` the answer gives; the call asks again with that id until Step or Resume lets it go.
   */
  | { op: 'gate'; call: Omit<BrowserHeldCall, 'since'>; holdId?: string }
  /** A held call gave up (it waited too long, or the turn stopped): it stops waiting at Pause. */
  | { op: 'unhold'; holdId: string }

/** What the Browser panel does: Take over, Give back, Done, Skip, or the panel closing on it. */
export type BrowserTakeoverPanelAction = 'take-over' | 'give-back' | 'done' | 'skip' | 'panel-closed' | 'pause' | 'step' | 'resume'

/** How long an agent call waits at Pause for Step or Resume before it fails and says so. */
export const BROWSER_PAUSE_WAIT_MINUTES = 30

/**
 * A waiting call asks again every few hundred milliseconds; one that has not asked for this long
 * went away (its turn was stopped), and Pause no longer lists it.
 */
export const BROWSER_PAUSE_HOLD_STALE_MS = 15_000

/** The note on a call that ran because the user pressed Step, or waited for Resume. */
export function browserPausePassNote(name: string, how: 'step' | 'resume'): string {
  return how === 'step'
    ? `The user is stepping through your browser actions on session "${name}" in the Browser panel: this call ran when they pressed Step, and the next one waits for them too.`
    : `The user had paused your browser actions on session "${name}" in the Browser panel and pressed Resume: this call waited for that.`
}

/** The error of a call that waited at Pause the whole time. */
export function browserPauseWaitTimeoutError(name: string, minutes: number): string {
  return `The user paused your browser actions on session "${name}" in the Browser panel and has not pressed Step or Resume for ${minutesText(minutes)}, so this call did not run. Ask them in the chat to press Step or Resume, then try again.`
}

/** The error of a call that waited at Pause while the user closed its session. */
export function browserPauseClosedError(name: string): string {
  return `The user closed browser session "${name}" in the Browser panel while this call waited at Pause, so nothing ran. Call the tool again to start a new session.`
}

/** How far the target of a held call is shown. */
const HELD_TARGET_MAX_CHARS = 80

/**
 * The call Pause holds, from a browser_tool command (the first of a batch): its command and what it
 * acts on ("click" @e5, "navigate" localhost:3000/). Values typed into fields are never shown: a
 * field may be a password.
 */
export function describeBrowserHeldCommand(parts: string[]): Omit<BrowserHeldCall, 'since'> {
  const command = (parts[0] ?? '').toLowerCase()
  const args = parts.slice(1).filter(part => !part.startsWith('--'))
  let target: string | undefined
  switch (command) {
    case 'navigate':
    case 'open':
      target = args[0] ? displayUrl(args[0]) : undefined
      break
    case 'fill':
    case 'type':
    case 'clipboard':
    case 'evaluate':
    case 'fill-form':
    case 'verify-value':
      // The element only: what is typed or run may be a secret
      target = command === 'fill' || command === 'verify-value' ? args[0] : undefined
      break
    default:
      target = args.length > 0 ? args.join(' ') : undefined
  }
  if (target && target.length > HELD_TARGET_MAX_CHARS) target = `${target.slice(0, HELD_TARGET_MAX_CHARS - 1)}…`
  return { command: command || 'help', ...(target ? { target } : {}) }
}

function displayUrl(raw: string): string {
  return raw.replace(/^https?:\/\//i, '').replace(/^www\./i, '')
}

/** Longest reason shown on the banner; the model wrote it. */
export const BROWSER_TAKEOVER_REASON_MAX_CHARS = 300
/** How long the agent waits for a request when it names no time. */
export const BROWSER_TAKEOVER_DEFAULT_MINUTES = 10
export const BROWSER_TAKEOVER_MIN_MINUTES = 1
/** The ceiling, and how long an agent call waits after the user pressed Take over themselves. */
export const BROWSER_TAKEOVER_MAX_MINUTES = 30
/** A request that runs out while the user acted in the page this recently stays theirs. */
export const BROWSER_TAKEOVER_STILL_DRIVING_MS = 60_000
/**
 * RUN-14: in the cloud, a member who has the browser and sends no input for this long hands it back
 * (their tab may have closed without Give back), and the agent's waiting call goes on.
 */
export const BROWSER_TAKEOVER_IDLE_MS = 10 * 60_000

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
  /** `holder`: in the cloud (RUN-14), the member who took the request. */
  outcome: { end: BrowserTakeoverEnd; by: BrowserTakeoverEndedBy; holder?: BrowserTakeoverHolder } | 'still-driving' | 'closed'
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
      if (outcome.by === 'stopped') {
        return `The user stopped the turn while you waited for them to take over browser session "${name}" (${reason}), which ended the request. Do not ask again unless they ask you to.`
      }
      return `The user skipped your request to take over browser session "${name}" (${reason}). Do not ask again for the same thing: mark what needed it as NOT VERIFIED and go on with what does not need it.`
    case 'expired':
      // RUN-14: a member took it in the cloud, then did nothing in it for a while
      if (outcome.by === 'timeout' && outcome.holder) {
        return `The user who took over browser session "${name}" did nothing in it for ${minutesText(Math.round(BROWSER_TAKEOVER_IDLE_MS / 60_000))}, so it is yours again. What you asked: ${reason}\n\nThe snapshot below is current: mark what needed the user as NOT VERIFIED unless the page shows it was done.`
      }
      return `Nobody took over browser session "${name}" within ${minutesText(minutes)} (${reason}). The session is back with you; the snapshot below is current. Mark what needed the user as NOT VERIFIED unless the page shows it was done.`
  }
}

/** BRW-09: what a recording request's result adds, after the request's own text. */
export function browserTakeoverRecordingResult(recording: BrowserTakeoverRecording | undefined): string {
  if (!recording) return 'Nothing was recorded (this browser cannot record a test).'
  if (recording.saved) {
    const { relative, stepCount, variables, code } = recording.saved
    const reads = variables.length ? ` It reads ${variables.join(', ')} from the environment, never a password.` : ''
    return [
      `Recorded ${stepCount} step${stepCount === 1 ? '' : 's'} and saved them as the journey test ${relative}.${reads} Name the file in your answer; rerun it with run_journeys (files: ["${relative}"]).`,
      '',
      '```ts',
      code.trimEnd(),
      '```',
    ].join('\n')
  }
  return `No journey test was saved: ${recording.notSaved ?? 'nothing was recorded'}.`
}

/** What the agent's next browser call on a session is told after the user had it. */
export function browserTakeoverHandBackNote(name: string, ended: BrowserTakeoverEnded): string {
  if (ended.kind === 'challenge') {
    // RUN-14: the member who took the check in the cloud did nothing in it for a while
    if (ended.by === 'timeout') {
      return `The user who had browser session "${name}" for the security check did nothing in it for ${minutesText(Math.round(BROWSER_TAKEOVER_IDLE_MS / 60_000))}, so it is yours again: the page may still ask for it. Do not try to solve it yourself; mark what needs it as NOT VERIFIED.`
    }
    return ended.end === 'skipped'
      ? `The user skipped the security check in browser session "${name}": the page may still ask for it. Do not try to solve it yourself; mark what needs it as NOT VERIFIED.`
      : `The user finished the security check in browser session "${name}" and gave it back. Take a fresh snapshot to continue.`
  }
  if (ended.by === 'stopped') {
    return `The user stopped the turn while you waited for them in browser session "${name}", which ended your request to take over. Take a fresh snapshot before you use earlier refs.`
  }
  if (ended.by === 'message') {
    return `The user sent you a message while they had browser session "${name}", which hands it back to you. Read their message; the page may have changed, so take a fresh snapshot before you use earlier refs.`
  }
  if (ended.by === 'panel-closed') {
    return `The user closed the Browser panel while they had browser session "${name}", which hands it back to you. The page may have changed: take a fresh snapshot before you use earlier refs.`
  }
  // RUN-14: in the cloud, a member who had the browser and did nothing in it for a while
  if (ended.by === 'timeout' && (ended.kind === 'user' || ended.holder)) {
    return `The user who had browser session "${name}" did nothing in it for ${minutesText(Math.round(BROWSER_TAKEOVER_IDLE_MS / 60_000))}, so it is yours again. The page may have changed: take a fresh snapshot before you use earlier refs.`
  }
  return `The user took over browser session "${name}" and gave it back. The page may have changed while they had it: take a fresh snapshot before you use earlier refs.`
}

/** The error of a call that waited the whole time while the user kept the session. */
export function browserTakeoverWaitTimeoutError(name: string, minutes: number): string {
  return `The user still has browser session "${name}" after ${minutesText(minutes)}, so this call did not run. Ask them in the chat to give it back (Give back in the Browser panel), or go on without the browser.`
}
