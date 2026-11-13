/**
 * Computer use wiring: gives each session a {@link ComputerUseController} bound to the desktop
 * app's {@link ComputerUseHost}, and routes its per-app prompts through the normal permission
 * prompt (Allow = this session, Always Allow = saved in Settings, Deny).
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import { getThreadApprovals, mergeSessionScopedToolCallbacks, threadAutoModeRefusal } from '@nexgile/shared/agent'
import {
  COMPUTER_USE_PERMISSION_ID_PREFIX,
  COMPUTER_USE_PERMISSION_TYPE,
  ComputerUseController,
  ENTIRE_SCREEN_APP,
  addComputerUseAllowedApp,
  getComputerUseSettings,
  type ComputerUsePermissionAnswer,
  type ComputerUsePermissionPrompt,
} from '@nexgile/shared/computer-use'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/**
 * An unanswered prompt is closed after this long, so a forgotten prompt never blocks forever. It is
 * not taken as a "no": the next use asks again.
 */
const PROMPT_TIMEOUT_MS = 10 * 60_000

/**
 * One session uses the computer at a time. A session that has not acted for this long, or whose
 * turn ended, gives the computer up.
 */
const CLAIM_STALE_MS = 2 * 60_000

export interface PendingComputerUsePrompt {
  sessionId: string
  workspaceId: string
  /** What the prompt asks, for a thread's asks (THR-22). */
  appName: string
  description: string
  at: string
  resolve: (answer: ComputerUsePermissionAnswer) => void
}

export interface ComputerUseClaim {
  sessionId: string
  at: number
}

function describePrompt(prompt: ComputerUsePermissionPrompt): string {
  if (prompt.app === ENTIRE_SCREEN_APP) {
    return 'The agent wants to see your entire screen (once for this session).'
  }
  const window = prompt.windowTitle ? ` (window "${prompt.windowTitle}")` : ''
  return `The agent wants to use ${prompt.app}${window}: ${prompt.action.replace(/_/g, ' ')}.`
}

/** Ask the user in the session's permission prompt; resolves with their answer. */
export function requestComputerUsePermission(
  this: SessionManager,
  managed: ManagedSession,
  prompt: ComputerUsePermissionPrompt,
): Promise<ComputerUsePermissionAnswer> {
  const description = describePrompt(prompt)
  // A thread in auto mode asks nobody: refuse at once instead of waiting for a prompt no one sees.
  const refusal = threadAutoModeRefusal(getThreadApprovals(managed.id), managed.permissionMode ?? 'ask', `computer use needs the person's OK. ${description.replace(/\.+$/, '')}`)
  if (refusal) {
    sessionLog.info(`[computer-use] auto-mode thread ${managed.id}: refused "${prompt.app}" without asking`)
    return Promise.reject(new Error(`${refusal.reason} The person can let threads use an app without asking by adding it under Settings > App > Computer use > Always allowed apps.`))
  }

  const requestId = `${COMPUTER_USE_PERMISSION_ID_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const workspaceId = managed.workspace.id
  return new Promise<ComputerUsePermissionAnswer>((resolve) => {
    const timer = setTimeout(() => {
      if (this.pendingComputerUsePrompts.delete(requestId)) {
        sessionLog.info(`[computer-use] ${requestId} timed out: dismissed`)
        promptClosed.call(this, managed.id, workspaceId, requestId)
        resolve('dismissed')
      }
    }, PROMPT_TIMEOUT_MS)
    timer.unref?.()
    this.pendingComputerUsePrompts.set(requestId, {
      sessionId: managed.id,
      workspaceId,
      appName: prompt.app,
      description,
      at: new Date().toISOString(),
      resolve: (answer) => {
        clearTimeout(timer)
        resolve(answer)
      },
    })
    sessionLog.info(`[computer-use] asking to use "${prompt.app}" in session ${managed.id} (${requestId})`)
    this.sendEvent({
      type: 'permission_request',
      sessionId: managed.id,
      request: {
        requestId,
        sessionId: managed.id,
        toolName: 'computer_use',
        type: COMPUTER_USE_PERMISSION_TYPE,
        appName: prompt.app,
        description,
        // Seeing the entire screen is only ever allowed for this session.
        canRemember: prompt.app !== ENTIRE_SCREEN_APP,
      },
    }, workspaceId)
    // A thread shows the prompt as one of its asks (THR-22).
    this.notifySessionActivity(managed.id)
  })
}

/** Every window drops the prompt's card, and a thread's asks are read again. */
function promptClosed(this: SessionManager, sessionId: string, workspaceId: string, requestId: string): void {
  this.sendEvent({ type: 'permission_answered', sessionId, requestId }, workspaceId)
  this.notifySessionActivity(sessionId)
}

/**
 * Deliver the user's answer to a computer-use prompt. Returns false when `requestId` is not one
 * (the caller then forwards the answer to the agent as usual).
 */
export function resolveComputerUsePermission(
  this: SessionManager,
  requestId: string,
  allowed: boolean,
  alwaysAllow: boolean,
): boolean {
  if (!requestId.startsWith(COMPUTER_USE_PERMISSION_ID_PREFIX)) return false
  const pending = this.pendingComputerUsePrompts.get(requestId)
  if (!pending) return true
  this.pendingComputerUsePrompts.delete(requestId)
  const answer: ComputerUsePermissionAnswer = !allowed ? 'deny' : alwaysAllow && pending.appName !== ENTIRE_SCREEN_APP ? 'always' : 'once'
  sessionLog.info(`[computer-use] answer for ${requestId}: ${answer}`)
  pending.resolve(answer)
  promptClosed.call(this, pending.sessionId, pending.workspaceId, requestId)
  return true
}

/**
 * Close the session's open prompts (the user stopped the turn or the session went away). Nobody
 * answered them, so they are dismissed, not denied: the next use asks again.
 */
export function denyPendingComputerUsePrompts(this: SessionManager, sessionId: string): void {
  for (const [requestId, pending] of this.pendingComputerUsePrompts) {
    if (pending.sessionId !== sessionId) continue
    this.pendingComputerUsePrompts.delete(requestId)
    pending.resolve('dismissed')
    promptClosed.call(this, sessionId, pending.workspaceId, requestId)
  }
}

/** The session's open computer-use prompts, oldest first, as permission asks (THR-22). */
export function pendingComputerUseAsks(this: SessionManager, sessionId: string): Array<{ requestId: string; type: string; toolName: string; description: string; at: string }> {
  const asks: Array<{ requestId: string; type: string; toolName: string; description: string; at: string }> = []
  for (const [requestId, pending] of this.pendingComputerUsePrompts) {
    if (pending.sessionId !== sessionId) continue
    asks.push({ requestId, type: COMPUTER_USE_PERMISSION_TYPE, toolName: 'computer_use', description: pending.description, at: pending.at })
  }
  return asks
}

/**
 * One session uses the computer at a time: claim it for `sessionId`, or throw while another
 * session that is still working has used it in the last two minutes, or is waiting for the person
 * to answer its computer-use prompt (however long that takes: it acts as soon as it is answered).
 */
export function claimComputer(this: SessionManager, sessionId: string): void {
  const now = Date.now()
  const owner = this.computerUseClaim
  const ownerWaiting = !!owner && [...this.pendingComputerUsePrompts.values()].some(p => p.sessionId === owner.sessionId)
  if (owner && owner.sessionId !== sessionId && this.sessions.get(owner.sessionId)?.isProcessing && (ownerWaiting || now - owner.at < CLAIM_STALE_MS)) {
    throw new Error('Another chat is using the computer right now. Wait for it to finish, then try again; do not work around this.')
  }
  this.computerUseClaim = { sessionId, at: now }
}

/**
 * Register the session's `computerUseFns` (when the desktop app provides a host). The controller
 * lives as long as the session, so "Allow" answers last for the session, across agent rebuilds.
 */
export function registerComputerUseFns(this: SessionManager, managed: ManagedSession): void {
  const host = this.computerUseHost
  if (!host) return
  const sid = managed.id
  let controller = this.computerUseControllers.get(sid)
  if (!controller) {
    controller = new ComputerUseController({
      host,
      getSettings: getComputerUseSettings,
      requestPermission: (prompt) => this.requestComputerUsePermission(managed, prompt),
      rememberAllowedApp: (app) => {
        addComputerUseAllowedApp(app)
      },
      claim: () => claimComputer.call(this, sid),
    })
    this.computerUseControllers.set(sid, controller)
  }
  const bound = controller
  mergeSessionScopedToolCallbacks(sid, {
    computerUseFns: { execute: (request) => bound.execute(request) },
  })
}

export function disposeComputerUse(this: SessionManager, sessionId: string): void {
  this.denyPendingComputerUsePrompts(sessionId)
  this.cancelPendingMcpElicitations(sessionId)
  this.cancelPendingUserQuestions(sessionId)
  this.computerUseControllers.delete(sessionId)
  if (this.computerUseClaim?.sessionId === sessionId) this.computerUseClaim = null
}
