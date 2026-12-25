/** What the page of the assistant says about a request that did not work, and about an answer that failed. */
import type { StudioAnswerError } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { codeOf, detailNumber, detailString, isHandledBySession, reasonOf } from '../../shell/errors'
import { personalDataErrorKey } from '../../specs/personal-data/model'
import { studioProblem, type StudioProblem } from '../studio-errors'

const BY_CODE: Readonly<Record<string, string>> = {
  turn_in_progress: 'studio.assistant.errors.stillWriting',
  chat_full: 'studio.assistant.errors.chatFull',
  agent_not_ready: 'studio.assistant.errors.notReady',
  quota_exceeded: 'studio.assistant.errors.dayCost',
  questions_closed: 'studio.assistant.errors.questionsClosed',
}

export function assistantProblem(error: unknown): StudioProblem {
  if (isHandledBySession(error)) return studioProblem(error)
  const code = codeOf(error) ?? ''
  if (Object.hasOwn(BY_CODE, code)) return { key: BY_CODE[code]! }
  if (code === 'conflict') return { key: reasonOf(error) === 'same_place_changed' ? 'studio.assistant.errors.samePlace' : 'studio.assistant.errors.draftChanged' }
  const limit = detailString(error, 'limit')
  if (code === 'limit_reached' && limit === 'studio_chats') return { key: 'studio.assistant.errors.chats', values: { max: detailNumber(error, 'max') ?? '' } }
  if (code === 'limit_reached' && limit === 'studio_assistant_package') return { key: 'studio.assistant.errors.tooLarge' }
  const until = detailString(error, 'resetsAt')
  if (code === 'rate_limited' && until) return { key: 'studio.assistant.errors.dayAnswers', values: { max: detailNumber(error, 'limit') ?? '', time: formatDateTime(until) } }
  const personalData = personalDataErrorKey(error)
  return personalData ? { key: personalData } : studioProblem(error)
}

/** `goOn`: the same chat can go on, so the page offers it with one press. */
export const FAILED: Readonly<Record<StudioAnswerError, { key: string; goOn: boolean }>> = {
  turn_failed: { key: 'studio.assistant.failed.turn', goOn: true },
  tools_unreachable: { key: 'studio.assistant.failed.tools', goOn: true },
  runner_unavailable: { key: 'studio.assistant.failed.runner', goOn: true },
  cost_limit: { key: 'studio.assistant.failed.cost', goOn: true },
  timeout: { key: 'studio.assistant.failed.time', goOn: true },
  context_full: { key: 'studio.assistant.failed.full', goOn: false },
  lost: { key: 'studio.assistant.failed.lost', goOn: true },
  running_limit: { key: 'studio.assistant.failed.running', goOn: true },
  runner_time_limit: { key: 'studio.assistant.failed.runnerTime', goOn: false },
  plan_limit: { key: 'studio.assistant.failed.plan', goOn: false },
  feature_disabled: { key: 'studio.assistant.failed.off', goOn: false },
}
