/**
 * SAG-09 step 8 without React: the sentence of each refused chat request and of each answer that did not end `done`.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_ERROR_CODES, ERROR_CODES } from '@nexgile/platform-client'
import { en } from '../../../__tests__/fixtures'
import { answerProblemKey, chatProblem, toolsNoteKey } from '../model'

const err = (code: string, status: number, details?: unknown, retryAfterSeconds?: number) => ({ code, status, details, retryAfterSeconds })

describe('a refused request', () => {
  test("the chat routes' own refusals use their registry sentence", () => {
    expect(chatProblem(err('turn_in_progress', 409))).toEqual({ key: ERROR_CODES.turn_in_progress.i18nKey })
    expect(chatProblem(err('chat_full', 409, { max: 200 }))).toEqual({ key: ERROR_CODES.chat_full.i18nKey })
    // ACC-2: a question with no AI connection the agent can use
    expect(chatProblem(err('agent_not_ready', 409, { reason: 'no_default_connection' }))).toEqual({ key: ERROR_CODES.agent_not_ready.i18nKey })
    expect(chatProblem(err('agent_not_ready', 409, { reason: 'connection_not_shared' }))).toEqual({ key: 'specs.agent.errors.agentNotShared' })
    expect(chatProblem(err('proposal_applied', 409))).toEqual({ key: ERROR_CODES.proposal_applied.i18nKey })
    expect(en(ERROR_CODES.turn_in_progress.i18nKey)).toBe('The agent is still answering. Wait for the answer or cancel it.')
  })

  test('the kill switch and the day’s cost have the chat’s own words', () => {
    expect(chatProblem(err('feature_disabled', 403, { flag: 'specs.agent_chat' }))).toEqual({ key: 'specs.agent.chat.errors.featureDisabled' })
    // AGT-1: the chip's target is gone (or no longer readable), not the chat
    expect(chatProblem(err('not_found', 404, { reason: 'context_not_found' }))).toEqual({ key: 'specs.agent.chat.errors.contextGone' })
    expect(chatProblem(err('not_found', 404))).toEqual({ key: 'specs.agent.errors.gone' })
    expect(en('specs.agent.chat.errors.contextGone')).toContain('×')
    expect(chatProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent.daily_cost' }))).toEqual({ key: 'specs.agent.chat.errors.dailyLimit' })
    expect(en('specs.agent.chat.errors.featureDisabled')).toBe('Ask the agent is turned off for now.')
  })

  test('the rest are the agent’s words: rate limit, 404, the network; a 401 is the session’s', () => {
    expect(chatProblem(err('rate_limited', 429, undefined, 61))).toEqual({ key: 'specs.agent.errors.rateLimited', values: { minutes: 2 } })
    expect(chatProblem(err('not_found', 404)).key).toBe('specs.agent.errors.gone')
    expect(chatProblem(err('network', 0))).toEqual({ key: 'specs.agent.errors.offline', retryable: true })
    expect(chatProblem(err('unauthenticated', 401)).silent).toBe(true)
  })
})

describe('an answer that did not end done', () => {
  test('each error code has a sentence, and each sentence exists in English', () => {
    for (const errorCode of AGENT_CHAT_ERROR_CODES) {
      const key = answerProblemKey({ status: 'failed', errorCode })
      expect(key).not.toBeNull()
      expect(en(key!)).not.toBe(key)
    }
    expect(answerProblemKey({ status: 'failed', errorCode: 'cost_limit' })).toBe('specs.agent.chat.errors.costLimit')
    expect(answerProblemKey({ status: 'failed', errorCode: 'timeout' })).toBe('specs.agent.chat.errors.timeout')
    expect(answerProblemKey({ status: 'failed', errorCode: null })).toBe('specs.agent.errors.turnFailed')
  })

  test('done and streaming answers have none; a canceled one only when the kill switch stopped it', () => {
    expect(answerProblemKey({ status: 'done', errorCode: null })).toBeNull()
    expect(answerProblemKey({ status: 'streaming', errorCode: null })).toBeNull()
    expect(answerProblemKey({ status: 'canceled', errorCode: null })).toBeNull()
    expect(answerProblemKey({ status: 'canceled', errorCode: 'feature_disabled' })).toBe('specs.agent.chat.errors.featureDisabled')
  })

  test('the note of an answer made without the Specs tools, once it ended', () => {
    expect(toolsNoteKey({ role: 'agent', status: 'done', toolsUnreachable: true })).toBe('specs.agent.chat.errors.toolsUnreachable')
    expect(toolsNoteKey({ role: 'agent', status: 'streaming', toolsUnreachable: true })).toBeNull()
    expect(toolsNoteKey({ role: 'agent', status: 'done', toolsUnreachable: false })).toBeNull()
    expect(toolsNoteKey({ role: 'person', status: 'done', toolsUnreachable: true })).toBeNull()
  })
})
