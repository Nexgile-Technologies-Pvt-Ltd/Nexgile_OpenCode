/**
 * Ask the agent on the page (SAG-09 step 8) without React: the words of a refused request and of an answer that did
 * not end `done`. Every refusal has its sentence under `specs.agent.chat.errors.*` (step 11), or SAG-01's agent words
 * where they mean the same (the runner, the network, the session).
 */
import { ERROR_CODES, type AgentChatMessage } from '@nexgile/platform-client'
import { codeOf, detailString, isHandledBySession, statusOf } from '../../../shell/errors'
import { agentProblem, type AgentProblem } from '../model'

/** The chat routes' own refusals, with the sentence `ERROR_CODES` names for each. */
const CHAT_CODES = ['turn_in_progress', 'chat_full', 'proposal_applied'] as const

/** The sentence of a refused chat request (start, send, cancel, delete, apply). */
export function chatProblem(error: unknown): AgentProblem {
  if (isHandledBySession(error)) return { key: 'specs.agent.errors.unexpected', silent: true }
  const code = codeOf(error)
  if (code && (CHAT_CODES as readonly string[]).includes(code)) return { key: ERROR_CODES[code as (typeof CHAT_CODES)[number]].i18nKey }
  if (code === 'feature_disabled') return { key: 'specs.agent.chat.errors.featureDisabled' }
  // AGT-1: what the question was about (the drawer's chip) was deleted meanwhile, or the person lost access to it
  if (code === 'not_found' && detailString(error, 'reason') === 'context_not_found') return { key: 'specs.agent.chat.errors.contextGone' }
  // the organisation's agent cost of the day, shared with agent jobs
  if (code === 'quota_exceeded' || statusOf(error) === 402) return { key: 'specs.agent.chat.errors.dailyLimit' }
  return agentProblem(error)
}

/** The sentence under an answer that ended without being `done`, or null (done, streaming, or canceled by the person). */
export function answerProblemKey(message: Pick<AgentChatMessage, 'status' | 'errorCode'>): string | null {
  if (message.status === 'canceled') return message.errorCode === 'feature_disabled' ? 'specs.agent.chat.errors.featureDisabled' : null
  if (message.status !== 'failed') return null
  switch (message.errorCode) {
    case 'cost_limit':
      return 'specs.agent.chat.errors.costLimit'
    case 'timeout':
      return 'specs.agent.chat.errors.timeout'
    case 'feature_disabled':
      return 'specs.agent.chat.errors.featureDisabled'
    case 'runner_unavailable':
      return 'specs.agent.errors.runnerUnavailable'
    case 'lost':
      return 'specs.agent.errors.lost'
    default:
      return 'specs.agent.errors.turnFailed'
  }
}

/** The note under an answer made without the Specs tools (from the documents in the prompt only), or null. */
export function toolsNoteKey(message: Pick<AgentChatMessage, 'role' | 'status' | 'toolsUnreachable'>): string | null {
  return message.role === 'agent' && message.status !== 'streaming' && message.toolsUnreachable ? 'specs.agent.chat.errors.toolsUnreachable' : null
}
