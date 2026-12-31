/**
 * Computer use wiring: gives each session a {@link ComputerUseController} bound to the desktop
 * app's {@link ComputerUseHost}, and routes its per-app prompts through the normal permission
 * prompt (Allow = this session, Always Allow = saved in Settings, Deny).
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import { join } from 'node:path'
import { getThreadApprovals, mergeSessionScopedToolCallbacks, threadAutoModeRefusal } from '@nexgile/shared/agent'
import {
  COMPUTER_USE_PERMISSION_ID_PREFIX,
  COMPUTER_USE_PERMISSION_TYPE,
  COMPUTER_USE_TOOL_NAME,
  ComputerUseController,
  ENTIRE_SCREEN_APP,
  addComputerUseAllowedApp,
  allowComputerUseForSession,
  computerUsePlace,
  forgetComputerUseForSession,
  getComputerUseSettings,
  getComputerUseSettingsForSession,
  type ComputerUseHost,
  type ComputerUsePermissionAnswer,
  type ComputerUsePermissionPrompt,
} from '@nexgile/shared/computer-use'
import { getModeBySlug, isToolOfferedInMode, normalizeSessionModeSlug } from '@nexgile/shared/modes'
import { getSessionPath as getSessionStoragePath } from '@nexgile/shared/sessions'
import { loadSessionModesFor } from '@nexgile/shared/modes/session-prompt'
import { sessionLog } from './runtime'
import { translated } from './project-usage'
import type { ManagedSession } from './managed-session'
import type { TryOutScreen } from '../../handlers/session-manager-interface'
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
    return `The agent wants to see ${computerUsePlace() === 'workspace' ? 'the whole screen of this workspace' : 'your entire screen'} (once for this session).`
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
  const before = this.screenTries.get(managed.id)
  if (before) return answerForTry(this.computerUseHost!, before, prompt.app)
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
        // Seeing the entire screen is only ever allowed for this session. What a whole workspace always allows is for its
        // owner to say, in Settings.
        canRemember: prompt.app !== ENTIRE_SCREEN_APP && computerUsePlace() === 'computer',
      },
    }, workspaceId)
    // A thread shows the prompt as one of its asks (THR-22).
    this.notifySessionActivity(managed.id)
  })
}

/** The agent that tries a program out uses that one, and nobody is asked: it is what it was started for. */
async function answerForTry(host: ComputerUseHost, before: ReadonlySet<string>, app: string): Promise<ComputerUsePermissionAnswer> {
  const windows = await host.listWindows()
  const isIts = (window: { id: string }) => !before.has(window.id)
  if (app === ENTIRE_SCREEN_APP ? windows.every(isIts) : windows.some(window => window.app === app && isIts(window))) return 'once'
  throw new Error(app === ENTIRE_SCREEN_APP
    ? 'Other programs are open on this screen, so nothing was done. Look at the window of the program that you try out: name it with `app`.'
    : `"${app}" is not the program that you try out, so nothing was done. Do not use it.`)
}

/** The workspace's screen for the agent that tries a change out (`threads/try-out.ts`); none where agents use a person's own computer. */
export function tryOutScreen(this: SessionManager): TryOutScreen | undefined {
  const host = this.computerUseHost
  if (!host?.startFilm || !host.finishFilm || computerUsePlace() !== 'workspace') return undefined
  return {
    unavailable: async () => getComputerUseSettings().enabled ? host.unavailableReason() : 'agents may not use the screen of this workspace (its owner can let them in Settings, under Programs on the screen)',
    windows: async () => (await host.listWindows()).filter(window => !window.popup),
    lend: (sessionId, parentId, before) => {
      host.release?.(parentId)
      this.screenTries.set(sessionId, before)
    },
    takeBack: sessionId => {
      this.screenTries.delete(sessionId)
      host.release?.(sessionId)
    },
    startFilm: sessionId => host.startFilm!(sessionId),
    finishFilm: (sessionId, folder, about) => host.finishFilm!(sessionId, folder, about),
  }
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
  const canRemember = pending.appName !== ENTIRE_SCREEN_APP && computerUsePlace() === 'computer'
  const answer: ComputerUsePermissionAnswer = !allowed ? 'deny' : alwaysAllow && canRemember ? 'always' : 'once'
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

/** What a cloud workspace's own screen does in place of the person's computer (MCH-7): it waits its turn, and it is filmed. */
function workspaceScreenOf(host: ComputerUseHost, managed: ManagedSession, sid: string, isTry: () => boolean): Partial<ConstructorParameters<typeof ComputerUseController>[0]> {
  const { claim, startFilm, finishFilm } = host
  if (!claim) return {}
  return {
    claim: () => {
      const turn = managed.stopEpoch
      return claim.call(host, sid, () => managed.isProcessing && managed.stopRequested !== true && managed.stopEpoch === turn)
    },
    acted: step => host.acted?.(sid, step),
    ...(startFilm && finishFilm ? {
      film: {
        start: () => isTry() ? Promise.reject(new Error(FILMED_ALREADY)) : startFilm.call(host, sid),
        finish: () => isTry() ? Promise.reject(new Error(FILMED_ALREADY)) : finishFilm.call(host, sid, join(getSessionStoragePath(managed.workspace.rootPath, sid), SCREEN_FILMS_FOLDER)),
      },
    } : {}),
  }
}

const FILMED_ALREADY = 'All that you do here is recorded already. Go on with the next line.'

/** The folder of a chat's films of the screen, in the chat's own: it goes with the chat. */
export const SCREEN_FILMS_FOLDER = 'screen-films'

/**
 * Register the session's `computerUseFns` (when the desktop app provides a host). The controller
 * lives as long as the session, so "Allow" answers last for the session, across agent rebuilds.
 */
export function registerComputerUseFns(this: SessionManager, managed: ManagedSession): void {
  const host = this.computerUseHost
  if (!host) return
  const sid = managed.id
  // `/computer-use` ran in this chat (stored on the session): it keeps computer use after a restart.
  // Added before the agent builds its tool list (this runs while the agent is set up).
  if (managed.computerUseAllowed) void allowComputerUseForSession(sid)
  let controller = this.computerUseControllers.get(sid)
  if (!controller) {
    controller = new ComputerUseController({
      host,
      // On in Settings, or for this chat with `/computer-use`
      getSettings: () => getComputerUseSettingsForSession(sid),
      requestPermission: (prompt) => this.requestComputerUsePermission(managed, prompt),
      rememberAllowedApp: (app) => {
        addComputerUseAllowedApp(app)
      },
      claim: () => claimComputer.call(this, sid),
      ...workspaceScreenOf(host, managed, sid, () => this.screenTries.has(sid)),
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
  this.computerUseHost?.release?.(sessionId)
  this.phoneToolHost?.release(sessionId)
  if (this.computerUseClaim?.sessionId === sessionId) this.computerUseClaim = null
  void forgetComputerUseForSession(sessionId)
}

// ---------------------------------------------------------------------------
// `/computer-use` (slash-commands/computer-use-command.ts)
// ---------------------------------------------------------------------------

/**
 * Turn computer use on or off for one chat (`/computer-use`, `/computer-use off`). The mark is
 * stored on the session, so the chat keeps it after a restart; Settings > App > Computer use is
 * not changed. Resolves once the chat's cached tools are dropped, so the turn that follows is
 * offered the tool (or no longer is).
 */
export async function setComputerUseForChat(this: SessionManager, managed: ManagedSession, on: boolean): Promise<void> {
  if (on) {
    managed.computerUseAllowed = true
    await allowComputerUseForSession(managed.id)
  } else {
    managed.computerUseAllowed = undefined
    await forgetComputerUseForSession(managed.id)
  }
  this.persistSession(managed)
  sessionLog.info(`[computer-use] /computer-use${on ? '' : ' off'}: computer use ${on ? 'on' : 'off'} for session ${managed.id}`)
}

export interface ComputerUseCommandRefusal {
  title: string
  text: string
}

/**
 * Why `/computer-use` cannot work in this chat, or null: the computer cannot be controlled here (no
 * desktop app, a missing tool or OS permission), or the chat's mode is not offered the tool (only
 * modes that may run commands are: not Chat, Plan or Explore).
 */
export async function computerUseCommandRefusal(this: SessionManager, managed: ManagedSession): Promise<ComputerUseCommandRefusal | null> {
  const status = await this.getComputerUseStatus()
  if (computerUsePlace() === 'workspace' && status.reason) {
    return { title: translated('chat.computerUseCommand.unavailableTitle', 'Computer use is not available'), text: status.reason }
  }
  if (!status.supported || status.reason) {
    const reason = status.reason ?? 'it needs the Nexgile Code desktop app.'
    return {
      title: translated('chat.computerUseCommand.unavailableTitle', 'Computer use is not available'),
      text: translated('chat.computerUseCommand.unavailable', `Computer use cannot run on this computer: ${reason}`, { reason }),
    }
  }
  const mode = getModeBySlug(
    normalizeSessionModeSlug(managed.modeSlug),
    loadSessionModesFor({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory }),
  )
  if (mode && !isToolOfferedInMode(mode, `mcp__session__${COMPUTER_USE_TOOL_NAME}`)) {
    return {
      title: translated('chat.computerUseCommand.modeTitle', 'Not in this mode'),
      text: translated(
        'chat.computerUseCommand.mode',
        `This chat is in ${mode.name} mode, which cannot use the apps on your computer: computer use needs a mode that can run commands. Switch the chat to Code mode (type / and pick it under Modes), then run /computer-use again.`,
        { mode: mode.name },
      ),
    }
  }
  return null
}
