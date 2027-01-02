/**
 * Profile model settings the host applies (PRV-04): the session's profile, custom prices
 * (see `addTurnUsage`) and the error limit.
 *
 * Error limit (the profile's `consecutiveMistakeLimit`): after that many
 * tool calls in a row fail, the turn stops and the session asks the person how to
 * go on, as the Coding Agent does when its consecutive-mistake limit is reached.
 * 0 or unset = no limit (OpenCode's behaviour before profiles existed); a Specs agent,
 * which nobody watches, has one of its own when nothing is set (`mistakeLimitOf`).
 *
 * Only the main agent's tool calls count (a subagent's calls are its own business),
 * a successful one resets the count, and every new message from the person starts
 * again from zero.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import { mistakeLimitOf } from '@nexgile/shared/agent'
import { resolveSessionConnection } from '@nexgile/shared/agent/backend'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { generateMessageId } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import { claudeCostFactor, modelPricesOf, type ProfileModelPrices, type ProfileModelSettings } from '@nexgile/shared/config/profile-settings'
import { sessionModelNow } from './mini-completion'
import { sessionLog } from './runtime'
import { translated } from './project-usage'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** The English text (the reference's wording), used while the app has no translations. */
export function mistakeLimitMessage(limit: number): string {
  return `The agent stopped after ${limit} tool calls in a row failed. This may indicate a failure in the model's thought process or inability to use a tool properly, which can be mitigated with some guidance (e.g. "Try breaking down the task into smaller steps"). Reply to tell it how to continue.`
}

/** The model settings of the profile the session runs on (its own, else the default it resolves to). */
export const sessionModelSettings = (managed: ManagedSession): ProfileModelSettings | undefined => connectionOf(managed)?.modelSettings

function connectionOf(managed: ManagedSession) {
  const workspaceDefault = loadWorkspaceConfig(managed.workspace.rootPath)?.defaults?.defaultLlmConnection
  return resolveSessionConnection(managed.llmConnection, workspaceDefault)
}

/** The prices that replace what the engine says the session's turns cost: the profile's, or those of the organisation's contract. */
export const sessionModelPrices = (managed: ManagedSession): ProfileModelPrices | undefined => modelPricesOf(connectionOf(managed), sessionModelNow(managed))

/** How many times as much the session's turns cost as its engine says. */
export const sessionCostFactor = (managed: ManagedSession): number => claudeCostFactor(connectionOf(managed))

/** The error limit of the profile the session runs on, or 0 for none. */
export const sessionMistakeLimit = (managed: ManagedSession): number => mistakeLimitOf(managed.id, sessionModelSettings(managed))

/**
 * Count a finished main-agent tool call. Returns true when this one reached the
 * limit and the turn was stopped.
 */
export async function noteToolOutcome(this: SessionManager, managed: ManagedSession, isError: boolean): Promise<boolean> {
  if (!isError) {
    managed.consecutiveToolErrors = 0
    return false
  }
  managed.consecutiveToolErrors = (managed.consecutiveToolErrors ?? 0) + 1
  const limit = sessionMistakeLimit(managed)
  if (!limit || managed.consecutiveToolErrors < limit || !managed.isProcessing || managed.stopRequested) return false

  managed.consecutiveToolErrors = 0
  managed.turnMistakes = limit
  sessionLog.info(`Session ${managed.id}: ${limit} tool calls in a row failed; stopping the turn and asking the user`)
  // Stops like the Stop button, without its "Response interrupted" line: the notice says why
  await this.cancelProcessing(managed.id, true)
  const content = translated('chat.mistakeLimitReached', mistakeLimitMessage(limit), { count: String(limit) })
  const notice: Message = {
    id: generateMessageId(),
    role: 'info',
    content,
    timestamp: this.monotonic(),
    infoLevel: 'warning',
  }
  managed.messages.push(notice)
  this.persistSession(managed)
  this.sendEvent({ type: 'info', sessionId: managed.id, message: content, level: 'warning', timestamp: notice.timestamp }, managed.workspace.id)
  return true
}
