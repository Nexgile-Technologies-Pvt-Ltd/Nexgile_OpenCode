/**
 * Suggest skills from my work (SKL-08): after a task, the session's model is asked once
 * whether the task carried out a reusable procedure; when it did, the chat gets a card (an
 * `info` message with `skillProposal`) with a draft SKILL.md. Review shows the draft (an
 * update beside the skill as it is now), Save writes it, Dismiss keeps the name from being
 * suggested here again for 30 days, Don't suggest skills turns the setting off. Nothing is
 * written to a skill folder before Save.
 *
 * Part of SessionManager. It never delays or breaks a turn: it runs after the turn ended,
 * is never awaited by it, and a failure is one log line.
 */

import type { Message, SkillProposalCard } from '@nexgile/core/types'
import { AUTO_MODEL_ID } from '@nexgile/shared/agent/model-router'
import { setSkillSuggestionsEnabled } from '@nexgile/shared/config/storage'
import { loadAllSkills } from '@nexgile/shared/skills'
import {
  SkillProposalLedger,
  SkillProposalSaveError,
  judgeSkillProposal,
  reviewSkillProposal,
  saveSkillProposal,
  skillProposalSkipReason,
  type SkillProposalAction,
  type SkillProposalReview,
  type SkillProposalScope,
} from '@nexgile/shared/skills/proposals'
import { acquireSessionMiniAgent } from './mini-completion'
import { isAttendedSession, type ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import type { SessionManager } from '../SessionManager'

/** The longest one judgement may take. */
export const SKILL_PROPOSAL_TIMEOUT_MS = 60_000
/** The answer's room: a whole SKILL.md body in JSON. */
const SKILL_PROPOSAL_MAX_TOKENS = 8_192

/** Sessions judged right now: one judgement per session at a time. */
const judging = new Set<string>()

let ledgerInstance: SkillProposalLedger | undefined
/** The ledger, made on first use (so a test's config folder is the one used). */
function ledger(): SkillProposalLedger {
  ledgerInstance ??= new SkillProposalLedger()
  return ledgerInstance
}

export function resetSkillProposalsForTests(): void {
  ledgerInstance = undefined
  judging.clear()
}

/** The folder the daily cap and dismissals count in: the session's folder, else its workspace. */
function countedIn(managed: ManagedSession): string {
  return managed.workingDirectory || managed.workspace.rootPath
}

/**
 * After a completed turn: judge it, and add the card when there is a suggestion. Resolves
 * to the card shown, or undefined. Never throws.
 */
export async function proposeSkillAfterTurn(this: SessionManager, managed: ManagedSession): Promise<SkillProposalCard | undefined> {
  const none = (reason: string) => {
    sessionLog.info(`Skill suggestion for ${managed.id}: none (${reason})`)
    return undefined
  }
  // Nobody to review it: automations, task runs, hidden, mini and unattended sessions; a
  // subtask's work comes back to its parent, which is judged instead.
  if (!isAttendedSession(managed)) return undefined
  if (managed.turnReadByApp) return none("the app's own request, whose answer it reads itself")
  if (managed.parentSessionId) return none("a subtask's session; its parent is judged instead")
  // Checked before anything is read: most turns stop here, with no model call
  const skipped = skillProposalSkipReason(managed.messages)
  if (skipped) return none(skipped)
  if (judging.has(managed.id)) return none('this session is being judged already')
  judging.add(managed.id)
  try {
    const outcome = await judgeSkillProposal({
      messages: managed.messages.slice(),
      workspaceRoot: managed.workspace.rootPath,
      ...(managed.workingDirectory ? { folder: managed.workingDirectory } : {}),
      countedIn: countedIn(managed),
      ledger: ledger(),
      ask: request => askForSkillProposal(managed, request),
    })
    if ('reason' in outcome) return none(outcome.reason)
    // The person may have deleted the session meanwhile
    if (!this.sessions.has(managed.id)) return none('the session was closed')
    const card = outcome.card
    const message: Message = {
      id: `skillproposal-${card.id}`,
      role: 'info',
      content: `Nexgile suggests a skill: ${card.name}: ${card.description}`,
      timestamp: this.monotonic(),
      skillProposal: card,
    }
    managed.messages.push(message)
    this.persistSession(managed)
    this.sendEvent({ type: 'skill_proposal', sessionId: managed.id, message }, managed.workspace.id)
    sessionLog.info(`Skill suggestion for ${managed.id}: ${card.name} (${card.kind})`)
    return card
  } catch (error) {
    return none(`it failed: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    judging.delete(managed.id)
  }
}

/** One request to the session's connection, on the session's own model, raced against the timeout. */
async function askForSkillProposal(managed: ManagedSession, request: { systemPrompt: string; prompt: string }): Promise<string> {
  const mini = await acquireSessionMiniAgent(managed, 'skill-proposal')
  if (!mini) throw new Error('no model connection is set up for this session')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), SKILL_PROPOSAL_TIMEOUT_MS)
  timer.unref?.()
  // An Auto session (`nexgile-auto`) picks per turn: the connection's default answers here
  const model = managed.model && managed.model !== AUTO_MODEL_ID ? managed.model : undefined
  try {
    const result = await mini.agent.queryLlm(
      { prompt: request.prompt, systemPrompt: request.systemPrompt, ...(model ? { model } : {}), maxTokens: SKILL_PROPOSAL_MAX_TOKENS },
      { signal: controller.signal },
    )
    return result.text
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`the model did not answer within ${SKILL_PROPOSAL_TIMEOUT_MS / 1000} seconds`)
    throw error
  } finally {
    clearTimeout(timer)
    mini.release()
  }
}

/**
 * A card's button. Review returns the draft (and the skill as it is now); the others change
 * the card, which is persisted and sent again so every window shows it.
 */
export async function respondSkillProposal(
  this: SessionManager,
  sessionId: string,
  messageId: string,
  action: SkillProposalAction,
  scope?: SkillProposalScope,
): Promise<SkillProposalCard | SkillProposalReview> {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session ${sessionId} not found`)
  const message = managed.messages.find(m => m.id === messageId)
  const card = message?.skillProposal
  if (!message || !card) throw new Error('This skill suggestion is no longer in the session')

  if (action === 'review') return reviewSkillProposal(card)

  const update = (changes: Partial<SkillProposalCard>) => {
    message.skillProposal = { ...message.skillProposal!, ...changes }
    if (!changes.error) delete message.skillProposal.error
    this.persistSession(managed)
    this.sendEvent({ type: 'skill_proposal', sessionId, message: { ...message } }, managed.workspace.id)
    return message.skillProposal
  }

  // Don't suggest skills: the setting off, as Settings → Skills stores it (any card can turn it off)
  if (action === 'turnOff') {
    setSkillSuggestionsEnabled(false)
    sessionLog.info(`Skill suggestion ${card.name}: Suggest skills from my work was turned off from its card`)
    return card.status === 'saved' ? card : update({ status: 'turnedOff' })
  }
  // Answered once: Save and Dismiss do nothing again
  if (card.status === 'saved' || card.status === 'dismissed') return card

  if (action === 'dismiss') {
    await ledger().recordDismissed(card.folder || managed.workspace.rootPath, card.name).catch(error => {
      sessionLog.warn(`Skill suggestion ${card.name}: the dismissal could not be recorded:`, error)
    })
    sessionLog.info(`Skill suggestion ${card.name} dismissed; not suggested again here for 30 days`)
    return update({ status: 'dismissed' })
  }

  const where = scope ?? card.saveTo[0]
  if (!where) throw new Error('This skill suggestion cannot be saved anywhere')
  try {
    const file = saveSkillProposal({ card, scope: where, workspaceRoot: managed.workspace.rootPath })
    sessionLog.info(`Skill suggestion ${card.name} saved to ${file}`)
    this.broadcastSkillsChanged(managed.workspace.id, loadAllSkills(managed.workspace.rootPath, managed.workingDirectory))
    return update({ status: 'saved', savedPath: file })
  } catch (error) {
    const code = error instanceof SkillProposalSaveError ? error.code : 'failed'
    const detail = error instanceof SkillProposalSaveError ? error.detail : error instanceof Error ? error.message : String(error)
    sessionLog.warn(`Skill suggestion ${card.name}: Save failed (${code}${detail ? `: ${detail}` : ''})`)
    return update({ status: 'failed', error: detail ? `${code}: ${detail}` : code })
  }
}
