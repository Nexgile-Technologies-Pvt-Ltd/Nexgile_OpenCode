/**
 * Take over and give back (BRW-03): who has one of the agent's browser sessions.
 *
 * The user takes a session with Take over in the Browser panel's session bar; the agent asks for
 * it with `browser_request_takeover` (a banner with its reason, the minutes left, Done and Skip);
 * a security check hands the page over the same way. While the user has it, the agent's overlay
 * is off and the page takes their input; the agent's calls wait (the agent side polls
 * `browserTakeover`). Give back, Done, Skip, a chat message or closing the Browser panel hands it
 * back, and `takeoverEnded` keeps how, until the agent's next call reads it.
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

import {
  normalizeBrowserSessionName,
  type BrowserTakeoverAction,
  type BrowserTakeoverRecording,
  type BrowserTakeoverEnd,
  type BrowserTakeoverEndedBy,
  type BrowserTakeoverPanelAction,
  type BrowserTakeoverStatus,
} from '@nexgile/shared/protocol'
import { getBrowserSettings } from '@nexgile/shared/config/storage'
import { agentSessionsOpenInWindow } from '@nexgile/shared/config/browser-settings'
import { mainLog } from '../logger'
import type { BrowserInstance } from './types'
import { gateCall, pauseSession, pauseStateOf, resumeSession, stepSession, unholdCall } from './pause'
import type { BrowserPaneManager } from '../browser-pane-manager'

/**
 * Record test for the agent (BRW-09): `browser_request_takeover` with `record` records what the user
 * does in the tab as a journey test (the same recorder as Record test in the Browser panel) and saves
 * it in the chat's e2e folder when they press Done.
 */
export interface JourneyRecorderHook {
  /** Starts a Record test recording of the tab (one that runs elsewhere stops first). */
  start(instance: BrowserInstance): void
  /** Stops the tab's recording and gives its steps; null when the tab is no longer recorded (stopped in the panel). */
  stop(instance: BrowserInstance): import('@nexgile/app-ui/shared/browser-workflow-types').RecordedStep[] | null
  /** Saves the steps as a journey test in the chat's folder: the file, and its code. */
  save(sessionId: string, name: string | undefined, steps: import('@nexgile/app-ui/shared/browser-workflow-types').RecordedStep[]): { path: string; relative: string; variables: string[]; stepCount: number; code: string }
}

/** Ends the agent's recording of a takeover (BRW-09): saved on Done, dropped on Skip. */
function finishRecording(manager: BrowserPaneManager, instance: BrowserInstance, end: BrowserTakeoverEnd, by: BrowserTakeoverEndedBy): BrowserTakeoverRecording {
  const recorder = manager.journeyRecorder
  if (!recorder) return { notSaved: 'this browser cannot record a test' }
  let steps: ReturnType<JourneyRecorderHook['stop']>
  try {
    steps = recorder.stop(instance)
  } catch (error) {
    return { notSaved: `the recording could not be read (${error instanceof Error ? error.message : String(error)})` }
  }
  if (steps === null) return { notSaved: 'the user stopped the recording with Stop in the Browser panel (if they saved it there, the test is in the e2e folder)' }
  if (by === 'stopped') return { notSaved: 'the user stopped the turn, so the recording was dropped' }
  if (end === 'skipped') return { notSaved: 'the user skipped the request, so the recording was dropped' }
  if (by === 'panel-closed') return { notSaved: 'the Browser panel closed, so the recording was dropped' }
  // A recording is its start page and at least one thing the user did
  if (!steps.some(step => step.type !== 'navigate')) return { notSaved: 'the user did nothing in the page while it recorded' }
  const sessionId = instance.ownerSessionId ?? instance.boundSessionId
  if (!sessionId) return { notSaved: 'the browser belongs to no chat' }
  try {
    const saved = recorder.save(sessionId, instance.takeover?.record?.name, steps)
    manager.noteStep(instance, `Recorded a test: ${saved.relative}`)
    return { saved }
  } catch (error) {
    return { notSaved: error instanceof Error ? error.message : String(error) }
  }
}

/** The browser of a chat session's browser session: the one bound to it first, else the one it last owned. */
export function findBrowserSessionInstance(this: BrowserPaneManager, sessionId: string, browserSession?: string): BrowserInstance | undefined {
  const name = normalizeBrowserSessionName(browserSession)
  const alive = Array.from(this.instances.values()).filter(i => i.browserSession === name && !i.window.isDestroyed())
  return alive.find(i => i.boundSessionId === sessionId) ?? alive.find(i => i.ownerSessionId === sessionId)
}

function statusOf(instance: BrowserInstance | undefined): BrowserTakeoverStatus {
  if (!instance) return { exists: false, takeover: null, ended: null }
  return {
    exists: true,
    takeover: instance.takeover ? { ...instance.takeover } : null,
    ended: instance.takeoverEnded ? { ...instance.takeoverEnded } : null,
    pause: pauseStateOf(instance),
  }
}

/** The page is the user's: the agent's overlay and input lock go away. */
function releaseToUser(manager: BrowserPaneManager, instance: BrowserInstance): void {
  if (instance.agentControl) {
    instance.agentControl = null
    manager.applyAgentControlLock(instance, false)
    manager.updateNativeOverlayState(instance)
  }
}

/** Show the session where the user acts on it: its window, or the Browser panel (Settings > Browser). */
function showToUser(manager: BrowserPaneManager, instance: BrowserInstance): void {
  if (agentSessionsOpenInWindow(getBrowserSettings())) {
    manager.focus(instance.id)
    return
  }
  if (instance.dock && !instance.dock.host.isDestroyed()) {
    manager.focus(instance.id)
    return
  }
  instance.panelRequest++
}

/** The step rail's note for how a takeover ended (BRW-05), as the Coding Agent words it. */
export function takeoverEndNote(end: BrowserTakeoverEnd, by: BrowserTakeoverEndedBy): string {
  if (by === 'stopped') return "You stopped the agent: its request ended and the session is the agent's again"
  if (end === 'expired') return "The agent's request timed out: the session is the agent's again"
  if (end === 'skipped') return "You skipped the agent's request: the session is the agent's again"
  if (by === 'panel-closed') return "The Browser panel closed: the session is the agent's again"
  if (by === 'message') return 'Your message to the agent gave the session back'
  return 'You gave the session back'
}

function endTakeover(manager: BrowserPaneManager, instance: BrowserInstance, end: BrowserTakeoverEnd, by: BrowserTakeoverEndedBy): void {
  const takeover = instance.takeover
  if (!takeover) return
  const recording = takeover.record ? finishRecording(manager, instance, end, by) : undefined
  instance.takeover = null
  instance.takeoverEnded = { kind: takeover.kind, end, by, reason: takeover.reason, since: takeover.since, at: Date.now(), ...(recording ? { recording } : {}) }
  manager.noteStep(instance, takeoverEndNote(end, by))
  // The recording goes on now that the agent has the page again (BRW-08)
  manager.setRecordingPaused(instance, false)
  mainLog.info(`[browser-pane] takeover ended id=${instance.id} kind=${takeover.kind} end=${end} by=${by}`)
  manager.emitStateChange(instance)
  // They did something in the page, often a sign-in the agent could not do: offer to keep it (BRW-12)
  if (end !== 'skipped' && by !== 'panel-closed' && takeover.lastUserInputAt !== undefined) manager.noteSignInHandedBack(instance)
}

/** What the Browser panel does with a session: Take over, Give back, Done, Skip, or closing on it. */
export function takeoverPanelAction(this: BrowserPaneManager, id: string, action: BrowserTakeoverPanelAction): void {
  const instance = this.instances.get(id)
  if (!instance) return
  switch (action) {
    case 'take-over':
      if (instance.takeover) return
      instance.takeover = { kind: 'user', since: Date.now() }
      instance.takeoverEnded = null
      releaseToUser(this, instance)
      this.noteStep(instance, 'You took over the session')
      // Nothing the user does is recorded (BRW-08)
      this.setRecordingPaused(instance, true)
      mainLog.info(`[browser-pane] the user took over id=${id} session=${instance.ownerSessionId ?? 'none'} name=${instance.browserSession}`)
      this.emitStateChange(instance)
      return
    case 'give-back':
    case 'done':
      endTakeover(this, instance, 'done', 'panel')
      return
    case 'skip':
      endTakeover(this, instance, instance.takeover?.kind === 'user' ? 'done' : 'skipped', 'panel')
      return
    case 'panel-closed':
      endTakeover(this, instance, 'done', 'panel-closed')
      return
    // Pause, Step and Resume (BRW-04): only the agent's sessions have calls to hold
    case 'pause':
      if (instance.ownerType === 'session' && pauseSession(instance)) this.emitStateChange(instance)
      return
    case 'step':
      if (stepSession(instance)) this.emitStateChange(instance)
      return
    case 'resume':
      if (resumeSession(instance)) this.emitStateChange(instance)
      return
  }
}

/** The agent's side of a session's takeover state (see BrowserTakeoverAction). */
export function browserTakeover(this: BrowserPaneManager, sessionId: string, browserSession: string | undefined, action: BrowserTakeoverAction): BrowserTakeoverStatus {
  if (action.op === 'request' || action.op === 'challenge') {
    const id = this.createForSession(sessionId, { show: false, browserSession })
    const instance = this.instances.get(id)
    if (!instance) return statusOf(undefined)
    const since = instance.takeover?.since ?? Date.now()
    const wasRecording = instance.takeover?.record
    if (action.op === 'request') this.noteStep(instance, action.record ? `The agent asked you to record a test: ${action.reason}` : `The agent asked you to take over: ${action.reason}`)
    else if (instance.takeover?.kind !== 'challenge') this.noteStep(instance, 'A security check needs you: the session is yours until you finish it')
    instance.takeover = action.op === 'request'
      ? { kind: 'request', reason: action.reason, since, expiresAt: action.expiresAt, ...(action.record ? { record: action.record } : {}) }
      : { kind: 'challenge', reason: action.reason, since, ...(wasRecording ? { record: wasRecording } : {}) }
    instance.takeoverEnded = null
    releaseToUser(this, instance)
    this.setRecordingPaused(instance, true)
    // Record test for the agent (BRW-09): what the user does from here on is recorded
    if (action.op === 'request' && action.record && !wasRecording) {
      if (this.journeyRecorder) {
        try {
          this.journeyRecorder.start(instance)
        } catch (error) {
          mainLog.warn(`[browser-pane] could not record a test id=${id}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    showToUser(this, instance)
    mainLog.info(`[browser-pane] the agent hands the browser to the user id=${id} kind=${instance.takeover.kind}`)
    this.emitStateChange(instance)
    return statusOf(instance)
  }

  const instance = this.findBrowserSessionInstance(sessionId, browserSession)
  if (action.op === 'gate') {
    // No browser yet: nothing to pause, the call opens it. A held call whose browser went away
    // (Close this session) learns it from `exists: false`.
    if (!instance) return action.holdId ? statusOf(undefined) : { ...statusOf(undefined), gate: { pass: true } }
    const { gate, changed } = gateCall(instance, action.call, action.holdId)
    if (changed) this.emitStateChange(instance)
    return { ...statusOf(instance), gate }
  }
  if (action.op === 'unhold') {
    if (instance && unholdCall(instance, action.holdId)) this.emitStateChange(instance)
    return statusOf(instance)
  }
  if (action.op === 'expire' && instance?.takeover?.kind === 'request') {
    if (action.keep) {
      // The user is still working in it: it stays theirs, as if they had pressed Take over
      instance.takeover = { kind: 'user', since: instance.takeover.since, lastUserInputAt: instance.takeover.lastUserInputAt }
      this.emitStateChange(instance)
    } else {
      endTakeover(this, instance, 'expired', 'timeout')
    }
  }
  // A call that waits for the session back names itself, for the panel's status (BRW-13)
  if (action.op === 'status' && action.awaiting && instance?.takeover) {
    const before = instance.takeover.awaiting
    if (before?.command !== action.awaiting.command || before?.target !== action.awaiting.target) {
      instance.takeover.awaiting = { command: action.awaiting.command, ...(action.awaiting.target ? { target: action.awaiting.target } : {}) }
      this.emitStateChange(instance)
    }
  }
  const status = statusOf(instance)
  if (action.op === 'consume' && instance?.takeoverEnded) instance.takeoverEnded = null
  return status
}

/** The user sent the chat a message: every session of it they have goes back to the agent. */
export function handBackBrowserForSession(this: BrowserPaneManager, sessionId: string): void {
  for (const instance of this.instances.values()) {
    if (instance.takeover && (instance.boundSessionId === sessionId || instance.ownerSessionId === sessionId)) {
      endTakeover(this, instance, 'done', 'message')
    }
  }
}

/**
 * The user stopped the session's turn (BRW03-021): the agent no longer waits for its requests to
 * take over, so each one ends as skipped and its banner goes. A session the user took over
 * themselves (Take over), and a security check, stay theirs.
 */
export function endTakeoverRequestsForSession(this: BrowserPaneManager, sessionId: string): void {
  for (const instance of this.instances.values()) {
    if (instance.takeover?.kind === 'request' && (instance.boundSessionId === sessionId || instance.ownerSessionId === sessionId)) {
      endTakeover(this, instance, 'skipped', 'stopped')
    }
  }
}

/** A press, tap or key: what touching a browser window means (pointer moves and wheel do not). */
const TOUCH_INPUT_TYPES = new Set(['mouseDown', 'pointerDown', 'touchStart', 'gestureTapDown', 'keyDown', 'rawKeyDown'])

/**
 * BRW-13: the user touched one of the agent's sessions in its own browser window (Open window, or
 * Settings > Browser opening them there): the session is theirs, as with Take over. The agent's
 * calls wait until they give it back or send a message. True when it took the session over.
 */
export function takeOverOnTouch(this: BrowserPaneManager, instance: BrowserInstance, inputType: string | undefined): boolean {
  if (!inputType || !TOUCH_INPUT_TYPES.has(inputType)) return false
  // One of the agent's sessions: bound to its chat now, or kept for its next turn (unbound after one)
  const agentSession = instance.ownerType === 'session' || !!instance.ownerSessionId
  if (instance.dock || !agentSession || instance.takeover) return false
  if (instance.window.isDestroyed() || !instance.isVisible) return false
  this.takeoverPanelAction(instance.id, 'take-over')
  return !!instance.takeover
}

/** The user typed, clicked or scrolled in the page: a request that runs out now stays theirs. */
export function noteUserInput(instance: BrowserInstance): void {
  if (instance.takeover) instance.takeover.lastUserInputAt = Date.now()
}
