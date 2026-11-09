/**
 * Agent Stop hooks that ask first (E7-5, KR-90): the user's answer to a
 * hook's confirm card.
 *
 * When the agent finishes its turn, an Agent Stop hook with `confirm` does not
 * run; the turn ends with a card (an `info` message with `hookConfirm`) that
 * asks the hook's question with one button per option, and Skip. Answering:
 *
 * - Skip: the card says so; nothing runs.
 * - An option: the hook file runs now with the choice (NEXGILE_CONFIRM_VALUE /
 *   NEXGILE_CONFIRM_LABEL for a command, `{{confirm.value}}` in an agent
 *   prompt). An agent action, or a command that fails, starts a follow-up turn
 *   so the agent acts on it (queued if the session is busy); a command that
 *   succeeds only reports its result on the card.
 *
 * The card is updated (and persisted) at each step and sent again as a
 * `hook_confirm` event, so every window shows the same state.
 */

import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { runConfirmedAgentStopHook } from '@nexgile/shared/agent-hooks'
import type { HookConfirmState, Message } from '@nexgile/core/types'
import type { SessionManager } from '../SessionManager'
import { sessionLog } from './runtime'

/** Longest result line kept on the card. */
const MAX_RESULT_LENGTH = 240

function oneLine(text: string): string {
  const line = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(-1)[0] ?? ''
  return line.length > MAX_RESULT_LENGTH ? `${line.slice(0, MAX_RESULT_LENGTH)}…` : line
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Answer an Agent Stop hook's confirm card: `value` is the chosen option's
 * value, or null to skip. Only a pending card can be answered; answering one
 * again does nothing. Returns the card's new state.
 */
export async function respondHookConfirm(
  this: SessionManager,
  sessionId: string,
  messageId: string,
  value: string | null,
): Promise<HookConfirmState | null> {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session ${sessionId} not found`)
  const message = managed.messages.find(m => m.id === messageId)
  const card = message?.hookConfirm
  if (!message || !card) throw new Error('This hook question is no longer in the session')
  if (card.status !== 'pending') return card

  const update = (changes: Partial<HookConfirmState>) => {
    message.hookConfirm = { ...message.hookConfirm!, ...changes }
    this.persistSession(managed)
    this.sendEvent({ type: 'hook_confirm', sessionId, message: { ...message } as Message }, managed.workspace.id)
    return message.hookConfirm
  }

  if (value === null) {
    sessionLog.info(`Session ${sessionId}: Agent Stop hook "${card.hookName}" skipped by the user`)
    return update({ status: 'skipped', answeredAt: Date.now() })
  }

  const choice = card.options.find(option => option.value === value)
  if (!choice) throw new Error(`"${value}" is not one of this hook's options`)
  update({ status: 'running', choice, answeredAt: Date.now() })

  const projectRoot = resolveNexgileProjectRoot({
    workspaceRootPath: managed.workspace.rootPath,
    workingDirectory: managed.workingDirectory,
  })
  let outcome: Awaited<ReturnType<typeof runConfirmedAgentStopHook>>
  try {
    outcome = await runConfirmedAgentStopHook(
      { scope: card.scope, id: card.hookId },
      choice,
      { projectRoot, sessionId, workspaceId: managed.workspace.id, workspaceRootPath: managed.workspace.rootPath },
    )
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    sessionLog.warn(`Session ${sessionId}: Agent Stop hook "${card.hookName}" could not run: ${reason}`)
    return update({ status: 'failed', result: oneLine(reason) })
  }
  if (!outcome || outcome.runs.length === 0) {
    return update({ status: 'failed', result: 'The hook no longer exists or is turned off.' })
  }

  const run = outcome.runs[0]!
  const ranAgent = run.hook.action.type === 'agent'
  const result = ranAgent
    ? 'Asked the agent.'
    : run.ok
      ? (oneLine(run.output) || 'Finished.')
      : `${run.timedOut ? 'Timed out' : `Exit code ${run.exitCode ?? 'none'}`}${run.output ? `: ${oneLine(run.output)}` : ''}`
  sessionLog.info(`Session ${sessionId}: Agent Stop hook "${card.hookName}" ran with "${choice.value}": ${run.ok ? 'ok' : 'failed'}`)
  const state = update({ status: run.ok ? 'done' : 'failed', result })

  if (outcome.followUp) {
    const text = [
      `<hook_follow_up trigger="agentStop" hook="${escapeAttr(card.hookName)}" choice="${escapeAttr(choice.label)}">`,
      outcome.followUp,
      '</hook_follow_up>',
    ].join('\n')
    void this.sendMessage(sessionId, text, [], [], { hidden: true }).catch((error) => {
      sessionLog.error(`Session ${sessionId}: failed to send the Agent Stop hook's follow-up:`, error)
    })
  }
  return state
}
