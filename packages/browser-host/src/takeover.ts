/**
 * Who has a cloud browser (RUN-14 step 5): the desktop's Take over and give back (BRW-03,
 * apps/electron `browser-pane-manager/takeover.ts`), with a member as the one who has it.
 *
 * - A member takes a browser with Take over (`take-over`), or takes the agent's request or security
 *   check (`browser_request_takeover`, `challenge`), which waits with no holder until someone does.
 *   The holder (`principal.sub` and display name) is in the takeover state, so the other watchers
 *   see who has it. While someone has it the agent's calls wait (the agent side polls `status`).
 * - Taking it while another member has it is refused (`FORBIDDEN_ROLE`), unless the caller is the
 *   workspace's owner (D11): then it is handed to them. Calls are taken in the order the runner
 *   receives them, so of two takeovers at once exactly one member gets it.
 * - Only the holder, or the owner, gives it back (Give back, Done, Skip); the holder's panel
 *   closing does too. The holder's own chat message hands it back, as on desktop; another member's
 *   message, or one that no member wrote (an automation's), does not, and the agent waits. Stopping
 *   the turn ends the agent's requests, but one that a member took stays that member's. A holder who
 *   sends no input for `BROWSER_TAKEOVER_IDLE_MS` (10 min) hands it back by timeout.
 * - Input comes only from the holder, or, on a manual browser nobody holds, from the member who
 *   opened it. While a member has it after the agent's request or check (often a sign-in), only
 *   that member sees its picture (`privateTo`), also when the request itself has ended meanwhile.
 *
 * Logged as `browser.takeover instance=… holderSub=… reason=…` (request, challenge, manual, owner,
 * timeout, hand_back) and counted by reason (`runner_browser_takeovers_total`).
 */

import {
  CodedError,
  BROWSER_TAKEOVER_IDLE_MS,
  type BrowserHeldCall,
  type BrowserTakeoverAction,
  type BrowserTakeoverEnd,
  type BrowserTakeoverEnded,
  type BrowserTakeoverEndedBy,
  type BrowserTakeoverHolder,
  type BrowserTakeoverPanelAction,
  type BrowserTakeoverState,
  type BrowserTakeoverStatus,
  onlyHolderSeesBrowser,
} from '@nexgile/shared/protocol'
import { hasCloudRight, isTheirWorkspace } from '@nexgile/shared/protocol/cloud-rights'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'
import type { BrowserHostLog } from './log'
import { gateCall, pauseSession, pauseStateOf, resumeSession, stepSession, unholdCall, type PausedBrowser } from './pause'

export type TakeoverReason = 'request' | 'challenge' | 'manual' | 'owner' | 'timeout' | 'hand_back'

/** What the takeover rules need of a browser record. */
export interface TakeoverBrowser extends PausedBrowser {
  id: string
  ownerType: 'session' | 'manual'
  /** The member who opened a manual browser (the panel's +). */
  openedBy: BrowserTakeoverHolder | null
  takeover: BrowserTakeoverState | null
  takeoverEnded: BrowserTakeoverEnded | null
  /** When the holder took it (for the idle hand-back). */
  takeoverHeldAt: number | null
}

export interface TakeoverHost {
  now(): number
  log: BrowserHostLog
  /** The browser's state changed: push it. */
  changed(browser: TakeoverBrowser): void
  /** A step for the step rail (and the agent). */
  noteStep(browser: TakeoverBrowser, text: string): void
  /** Who may see the picture changed. */
  viewersChanged(browser: TakeoverBrowser): void
  /** A takeover ended: the browser is the agent's again (RUN-18: the member may have signed in). */
  ended?(browser: TakeoverBrowser): void
  metrics?: { takeover(reason: TakeoverReason): void }
  /** Default `BROWSER_TAKEOVER_IDLE_MS`. */
  idleMs?: number
}

/** The member a caller with no principal stands for (a server that does not authenticate). */
const LOCAL_CALLER: BrowserPanelCaller = { clientId: '', sub: '', name: '', role: 'owner' }

const nameOf = (holder: BrowserTakeoverHolder | undefined | null): string => holder?.name.trim() || 'A member'

export function forbidden(message: string): CodedError {
  return new CodedError('FORBIDDEN_ROLE', message)
}

export function statusOf(browser: TakeoverBrowser | undefined): BrowserTakeoverStatus {
  if (!browser) return { exists: false, takeover: null, ended: null }
  return {
    exists: true,
    takeover: browser.takeover ? copyState(browser.takeover) : null,
    ended: browser.takeoverEnded ? { ...browser.takeoverEnded, ...(browser.takeoverEnded.holder ? { holder: { ...browser.takeoverEnded.holder } } : {}) } : null,
    pause: pauseStateOf(browser),
  }
}

function copyState(state: BrowserTakeoverState): BrowserTakeoverState {
  return {
    ...state,
    ...(state.holder ? { holder: { ...state.holder } } : {}),
    ...(state.awaiting ? { awaiting: { ...state.awaiting } } : {}),
  }
}

function logTakeover(host: TakeoverHost, browser: TakeoverBrowser, holder: BrowserTakeoverHolder | undefined, reason: TakeoverReason): void {
  host.log.info(`browser.takeover instance=${browser.id} holderSub=${holder?.sub || '-'} reason=${reason}`)
  host.metrics?.takeover(reason)
}

/** The step rail's note for how a takeover ended, naming the member who had it. */
export function cloudTakeoverEndNote(end: BrowserTakeoverEnd, by: BrowserTakeoverEndedBy, holder: BrowserTakeoverHolder | undefined): string {
  const who = holder ? nameOf(holder) : 'Nobody'
  if (by === 'stopped') return "The turn was stopped: the agent's request ended and the session is the agent's again"
  if (by === 'timeout' && end === 'expired' && !holder) return "The agent's request timed out: the session is the agent's again"
  if (by === 'timeout') return `${who} did nothing in the session for a while: it is the agent's again`
  if (end === 'skipped') return "The agent's request was skipped: the session is the agent's again"
  if (by === 'panel-closed') return `${who} closed the Browser panel: the session is the agent's again`
  if (by === 'message') return "A message to the agent gave the session back"
  return holder ? `${who} gave the session back` : "The agent's request was answered: the session is the agent's again"
}

function endTakeover(host: TakeoverHost, browser: TakeoverBrowser, end: BrowserTakeoverEnd, by: BrowserTakeoverEndedBy): void {
  const takeover = browser.takeover
  if (!takeover) return
  const holder = takeover.holder
  browser.takeover = null
  browser.takeoverHeldAt = null
  browser.takeoverEnded = {
    kind: takeover.kind,
    end,
    by,
    ...(takeover.reason ? { reason: takeover.reason } : {}),
    since: takeover.since,
    at: host.now(),
    ...(holder ? { holder: { ...holder } } : {}),
  }
  host.noteStep(browser, cloudTakeoverEndNote(end, by, holder))
  logTakeover(host, browser, holder, by === 'timeout' ? 'timeout' : 'hand_back')
  host.changed(browser)
  host.viewersChanged(browser)
  host.ended?.(browser)
}

function holderOf(caller: BrowserPanelCaller): BrowserTakeoverHolder {
  return { sub: caller.sub, name: caller.name }
}

/** Whether the caller may give the browser back: its holder, or the owner; anyone with editor while nobody holds it. */
function mayHandBack(takeover: BrowserTakeoverState, caller: BrowserPanelCaller): boolean {
  if (!takeover.holder) return true
  return takeover.holder.sub === caller.sub || isTheirWorkspace(caller)
}

/**
 * What the Browser panel does: Take over, Give back, Done, Skip, the panel closing, Pause, Step,
 * Resume. Throws `FORBIDDEN_ROLE` when the caller may not.
 */
export function panelAction(host: TakeoverHost, browser: TakeoverBrowser, action: BrowserTakeoverPanelAction, callerOrNone?: BrowserPanelCaller): void {
  const caller = callerOrNone ?? LOCAL_CALLER
  // A watcher's panel closing never ends anything of someone else's
  if (action === 'panel-closed') {
    const takeover = browser.takeover
    if (takeover?.holder && takeover.holder.sub === caller.sub) endTakeover(host, browser, 'done', 'panel-closed')
    return
  }
  if (!hasCloudRight(caller, 'cowork.browser.use')) throw forbidden('A viewer can watch this browser but not take it over, give it back or pause it.')
  const now = host.now()
  switch (action) {
    case 'take-over': {
      const takeover = browser.takeover
      if (!takeover) {
        browser.takeover = { kind: 'user', since: now, holder: holderOf(caller) }
        browser.takeoverEnded = null
        browser.takeoverHeldAt = now
        host.noteStep(browser, `${nameOf(caller)} took over the session`)
        logTakeover(host, browser, browser.takeover.holder, 'manual')
        break
      }
      if (!takeover.holder) {
        // The agent's request or security check: the first member to take it has it
        takeover.holder = holderOf(caller)
        browser.takeoverHeldAt = now
        host.noteStep(browser, `${nameOf(caller)} took over the session`)
        logTakeover(host, browser, takeover.holder, takeover.kind === 'challenge' ? 'challenge' : takeover.kind === 'request' ? 'request' : 'manual')
        break
      }
      if (takeover.holder.sub === caller.sub) return
      if (caller.role !== 'owner') {
        throw forbidden(`${nameOf(takeover.holder)} has this browser. Only the workspace's owner can take it from them.`)
      }
      const from = takeover.holder
      takeover.holder = holderOf(caller)
      delete takeover.lastUserInputAt
      browser.takeoverHeldAt = now
      host.noteStep(browser, `${nameOf(caller)} took the session from ${nameOf(from)}`)
      logTakeover(host, browser, takeover.holder, 'owner')
      break
    }
    case 'give-back':
    case 'done':
    case 'skip': {
      const takeover = browser.takeover
      if (!takeover) return
      if (!mayHandBack(takeover, caller)) {
        throw forbidden(`${nameOf(takeover.holder)} has this browser: only they or the workspace's owner can give it back.`)
      }
      const end: BrowserTakeoverEnd = action === 'skip' && takeover.kind !== 'user' ? 'skipped' : 'done'
      endTakeover(host, browser, end, 'panel')
      return
    }
    // Pause, Step and Resume (BRW-04): only the agent's sessions have calls to hold
    case 'pause':
      if (browser.ownerType === 'session' && pauseSession(browser, host.log)) host.changed(browser)
      return
    case 'step':
      if (stepSession(browser, now, host.log)) host.changed(browser)
      return
    case 'resume':
      if (resumeSession(browser, host.log)) host.changed(browser)
      return
  }
  host.changed(browser)
  host.viewersChanged(browser)
}

/**
 * The agent's side of a session's takeover state (BrowserTakeoverAction). `request` and `challenge`
 * need the browser (the manager opens one for the session first).
 */
export function agentAction(host: TakeoverHost, browser: TakeoverBrowser | undefined, action: BrowserTakeoverAction): BrowserTakeoverStatus {
  const now = host.now()
  if (action.op === 'request' || action.op === 'challenge') {
    if (!browser) return statusOf(undefined)
    const before = browser.takeover
    const since = before?.since ?? now
    const holder = before?.holder
    if (action.op === 'request') host.noteStep(browser, `The agent asked for someone to take over: ${action.reason}`)
    else if (before?.kind !== 'challenge') host.noteStep(browser, 'A security check needs a person: the session is theirs until they finish it')
    // Recording a test (BRW-09) is RUN-18's: the agent's result says nothing was recorded
    browser.takeover = action.op === 'request'
      ? { kind: 'request', reason: action.reason, since, expiresAt: action.expiresAt, ...(holder ? { holder } : {}) }
      : { kind: 'challenge', reason: action.reason, since, ...(holder ? { holder } : {}) }
    browser.takeoverEnded = null
    if (!holder) browser.takeoverHeldAt = null
    logTakeover(host, browser, holder, action.op)
    host.changed(browser)
    host.viewersChanged(browser)
    return statusOf(browser)
  }
  if (action.op === 'gate') {
    // No browser yet: nothing to pause, the call opens it. A held call whose browser went away learns it from `exists: false`.
    if (!browser) return action.holdId ? statusOf(undefined) : { ...statusOf(undefined), gate: { pass: true } }
    const { gate, changed } = gateCall(browser, action.call, action.holdId, now, host.log)
    if (changed) host.changed(browser)
    return { ...statusOf(browser), gate }
  }
  if (action.op === 'unhold') {
    if (browser && unholdCall(browser, action.holdId)) host.changed(browser)
    return statusOf(browser)
  }
  if (action.op === 'expire' && browser?.takeover?.kind === 'request') {
    if (action.keep && browser.takeover.holder) {
      // The member is still working in it: it stays theirs, as if they had pressed Take over
      keepForHolder(host, browser)
    } else {
      endTakeover(host, browser, 'expired', 'timeout')
    }
  }
  // A call that waits for the session back names itself, for the panel's status (BRW-13)
  if (action.op === 'status' && action.awaiting && browser?.takeover) {
    const before = browser.takeover.awaiting
    if (before?.command !== action.awaiting.command || before?.target !== action.awaiting.target) {
      browser.takeover.awaiting = { command: action.awaiting.command, ...(action.awaiting.target ? { target: action.awaiting.target } : {}) } as Omit<BrowserHeldCall, 'since'>
      host.changed(browser)
    }
  }
  const status = statusOf(browser)
  if (action.op === 'consume' && browser?.takeoverEnded) browser.takeoverEnded = null
  return status
}

/** The agent's request is over, but the member who took it stays in the browser, still alone with its picture. */
function keepForHolder(host: TakeoverHost, browser: TakeoverBrowser): void {
  const takeover = browser.takeover
  if (!takeover?.holder) return
  const { since, lastUserInputAt, holder } = takeover
  browser.takeover = { kind: 'user', since, holder, signingIn: true, ...(lastUserInputAt !== undefined ? { lastUserInputAt } : {}) }
  host.changed(browser)
  host.viewersChanged(browser)
}

/**
 * The chat got a message: the session goes back to the agent, unless a member has it who did not
 * write it. `from` is the member who wrote it (`principal.sub`), absent for a message of no member.
 */
export function handBackForMessage(host: TakeoverHost, browser: TakeoverBrowser, from?: string): void {
  const takeover = browser.takeover
  if (!takeover) return
  if (takeover.holder?.sub && takeover.holder.sub !== from) return
  endTakeover(host, browser, 'done', 'message')
}

/**
 * The turn was stopped, by any member, or it failed: the agent no longer waits for its requests. One
 * that a member took stays theirs, as their own takeover and a security check do.
 */
export function endRequestForStop(host: TakeoverHost, browser: TakeoverBrowser): void {
  if (browser.takeover?.kind !== 'request') return
  if (browser.takeover.holder?.sub) keepForHolder(host, browser)
  else endTakeover(host, browser, 'skipped', 'stopped')
}

/** Whether the caller's input goes to the page: null, or why not. */
export function inputRefusal(browser: TakeoverBrowser, caller: BrowserPanelCaller): 'not-holder' | null {
  const holder = browser.takeover?.holder
  if (holder) return holder.sub === caller.sub ? null : 'not-holder'
  if (browser.ownerType === 'manual' && browser.openedBy?.sub === caller.sub && !browser.takeover) return null
  return 'not-holder'
}

/** The holder typed, clicked or scrolled: a request that runs out now stays theirs, and the idle clock starts again. */
export function noteHolderInput(browser: TakeoverBrowser, caller: BrowserPanelCaller, now: number): void {
  const takeover = browser.takeover
  if (takeover?.holder && takeover.holder.sub === caller.sub) takeover.lastUserInputAt = now
}

/** Refuses a new page size from someone other than the holder while a member has the browser, and of a tab another member opened. */
export function assertMayResize(browser: TakeoverBrowser, caller: BrowserPanelCaller): void {
  if (!hasCloudRight(caller, 'cowork.browser.use')) throw forbidden('A viewer can watch this browser but not change its page size.')
  const holder = browser.takeover?.holder
  if (holder && holder.sub !== caller.sub) throw forbidden(`${nameOf(holder)} has this browser: only they can change its page size now.`)
  if (!holder && browser.ownerType === 'manual' && browser.openedBy && browser.openedBy.sub !== caller.sub) {
    throw forbidden(`${nameOf(browser.openedBy)} opened this browser: take it over to change its page size.`)
  }
}

/**
 * The panel's own page calls (navigate, back, forward, reload, stop, click, fill, select, scroll,
 * evaluate) are input too: refused, as input is, unless the caller has the browser (or opened this
 * manual browser and nobody has it).
 */
export function assertMayControl(browser: TakeoverBrowser, caller: BrowserPanelCaller): void {
  if (!hasCloudRight(caller, 'cowork.browser.use')) throw forbidden('A viewer can watch this browser but not use it.')
  if (inputRefusal(browser, caller) === null) return
  const holder = browser.takeover?.holder
  if (holder) throw forbidden(`${nameOf(holder)} has this browser: only they can use it now.`)
  if (browser.ownerType === 'manual' && browser.openedBy && browser.openedBy.sub !== caller.sub) {
    throw forbidden(`${nameOf(browser.openedBy)} opened this browser: take it over to use it.`)
  }
  throw forbidden('Take over this browser to use it: the agent drives it until then.')
}

/** A page card (dialog, file chooser, print, field) or the element picker: not while another member has the browser. */
export function assertMayAnswerCard(browser: TakeoverBrowser, caller: BrowserPanelCaller): void {
  if (!hasCloudRight(caller, 'cowork.browser.use')) throw forbidden('A viewer can watch this browser but not answer its page.')
  const holder = browser.takeover?.holder
  if (holder && holder.sub !== caller.sub) throw forbidden(`${nameOf(holder)} has this browser: only they can answer its page now.`)
}

/** Closing a browser: not while another member has it, unless the caller is the workspace's owner. */
export function assertMayClose(browser: TakeoverBrowser, caller: BrowserPanelCaller): void {
  if (!hasCloudRight(caller, 'cowork.browser.use')) throw forbidden('A viewer can watch this browser but not close it.')
  const holder = browser.takeover?.holder
  if (holder && holder.sub !== caller.sub && caller.role !== 'owner') {
    throw forbidden(`${nameOf(holder)} has this browser: only they or the workspace's owner can close it now.`)
  }
}

/** A picture or a part of the page (screenshot, Annotate, element at a point): not while another member signs in. */
export function assertMayView(browser: TakeoverBrowser, caller: BrowserPanelCaller): void {
  const only = privateTo(browser)
  if (only !== null && only !== caller.sub) {
    throw forbidden(`${nameOf(browser.takeover?.holder)} is signing in here: only they see this browser until they give it back.`)
  }
}

/**
 * While a member has the browser after the agent's request or security check (often a sign-in),
 * only they see its picture: their sub, else null (everyone may).
 */
export function privateTo(browser: TakeoverBrowser): string | null {
  return onlyHolderSeesBrowser(browser.takeover) ? browser.takeover?.holder?.sub ?? null : null
}

/** Hands back each browser whose holder sent no input for the idle time. */
export function endIdleTakeovers(host: TakeoverHost, browsers: Iterable<TakeoverBrowser>): void {
  const idleMs = host.idleMs ?? BROWSER_TAKEOVER_IDLE_MS
  const now = host.now()
  for (const browser of browsers) {
    const takeover = browser.takeover
    if (!takeover?.holder) continue
    const lastActive = Math.max(takeover.lastUserInputAt ?? 0, browser.takeoverHeldAt ?? takeover.since)
    if (now - lastActive >= idleMs) endTakeover(host, browser, 'expired', 'timeout')
  }
}
