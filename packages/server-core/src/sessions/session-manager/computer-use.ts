/**
 * Computer use wiring: gives each session a {@link ComputerUseController} bound to the desktop
 * app's {@link ComputerUseHost}, and routes its per-app prompts through the normal permission
 * prompt (Allow = this session, Always Allow = saved in Settings, Deny).
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import { mergeSessionScopedToolCallbacks } from '@nexgile/shared/agent'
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

/** An unanswered prompt is denied after this long, so a forgotten prompt never blocks forever. */
const PROMPT_TIMEOUT_MS = 10 * 60_000

export interface PendingComputerUsePrompt {
  sessionId: string
  resolve: (answer: ComputerUsePermissionAnswer) => void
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
  const requestId = `${COMPUTER_USE_PERMISSION_ID_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return new Promise<ComputerUsePermissionAnswer>((resolve) => {
    const timer = setTimeout(() => {
      if (this.pendingComputerUsePrompts.delete(requestId)) resolve('deny')
    }, PROMPT_TIMEOUT_MS)
    timer.unref?.()
    this.pendingComputerUsePrompts.set(requestId, {
      sessionId: managed.id,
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
        description: describePrompt(prompt),
        canRemember: true,
      },
    }, managed.workspace.id)
  })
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
  const answer: ComputerUsePermissionAnswer = !allowed ? 'deny' : alwaysAllow ? 'always' : 'once'
  sessionLog.info(`[computer-use] answer for ${requestId}: ${answer}`)
  pending.resolve(answer)
  return true
}

/** Deny the session's open prompts (the user stopped the turn or the session went away). */
export function denyPendingComputerUsePrompts(this: SessionManager, sessionId: string): void {
  for (const [requestId, pending] of this.pendingComputerUsePrompts) {
    if (pending.sessionId !== sessionId) continue
    this.pendingComputerUsePrompts.delete(requestId)
    pending.resolve('deny')
  }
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
  this.computerUseControllers.delete(sessionId)
}
