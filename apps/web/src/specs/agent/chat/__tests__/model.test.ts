/**
 * SAG-09 step 8 without React: the sentence of each refused chat request and of each answer that did not end `done`.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_ERROR_CODES, ERROR_CODES } from '@nexgile/platform-client'
import { en } from '../../../__tests__/fixtures'
import { aboutChat, answerProblemKey, applyProblem, chatProblem, openProblem, sendProblem, toolsNoteKey } from '../model'

const err = (code: string, status: number, details?: unknown, retryAfterSeconds?: number) => ({ code, status, details, retryAfterSeconds })

describe('a refused request', () => {
  test("the chat routes' own refusals use their registry sentence", () => {
    expect(chatProblem(err('turn_in_progress', 409))).toEqual({ key: ERROR_CODES.turn_in_progress.i18nKey })
    expect(chatProblem(err('chat_full', 409, { max: 200 }))).toEqual({ key: ERROR_CODES.chat_full.i18nKey })
    // ACC-2: a question with no AI connection the agent can use
    expect(chatProblem(err('agent_not_ready', 409, { reason: 'no_default_connection' }))).toEqual({ key: ERROR_CODES.agent_not_ready.i18nKey })
    expect(chatProblem(err('agent_not_ready', 409, { reason: 'connection_not_shared' }))).toEqual({ key: 'specs.agent.errors.agentNotShared' })
    expect(chatProblem(err('proposal_applied', 409))).toEqual({ key: ERROR_CODES.proposal_applied.i18nKey })
    // AGT-2.2: a move or a delete pressed without its confirmation
    expect(chatProblem(err('confirmation_required', 409, { kind: 'delete' }))).toEqual({ key: ERROR_CODES.confirmation_required.i18nKey })
    expect(en(ERROR_CODES.confirmation_required.i18nKey)).toBe('Confirm the change in its dialog first.')
    expect(en(ERROR_CODES.turn_in_progress.i18nKey)).toBe('The agent is still answering. Wait for the answer or cancel it.')
  })

  test('the kill switch and the day’s cost have the chat’s own words', () => {
    expect(chatProblem(err('feature_disabled', 403, { flag: 'specs.agent_chat' }))).toEqual({ key: 'specs.agent.chat.errors.featureDisabled' })
    // AGT-1: the chip's target is gone (or no longer readable), not the chat
    expect(chatProblem(err('not_found', 404, { reason: 'context_not_found' }))).toEqual({ key: 'specs.agent.chat.errors.contextGone' })
    expect(chatProblem(err('not_found', 404))).toEqual({ key: 'specs.agent.errors.gone' })
    expect(en('specs.agent.chat.errors.contextGone')).toContain('×')
    expect(chatProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent.daily_cost' }))).toEqual({ key: 'specs.agent.chat.errors.dailyLimit' })
    expect(chatProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent.daily_cost', raisable: true, held: true }))).toEqual({ key: 'specs.agent.errors.dailyCostHeldRaisable' })
    expect(chatProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent.daily_cost', raisable: false, held: true }))).toEqual({ key: 'specs.agent.errors.dailyCostHeld' })
    expect(chatProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent.daily_cost', raisable: true }))).toEqual({ key: 'specs.agent.errors.dailyCostRaisable' })
    expect(en('specs.agent.chat.errors.featureDisabled')).toBe('Ask the agent is turned off for now.')
  })

  test('the day’s answers and the rate limit have the chat’s words; 404 and the network the agent’s; a 401 is the session’s', () => {
    expect(chatProblem(err('rate_limited', 429, undefined, 61))).toEqual({ key: 'specs.agent.chat.errors.tooMany', values: { minutes: 2 } })
    expect(en('specs.agent.chat.errors.tooMany', { minutes: 2 })).toBe('Too many requests in a short while. Try again in 2 min.')
    // #1116: the person's answers of the day used up is said as such, not as "many agent jobs in the last hour … in 942 min"
    expect(chatProblem(err('rate_limited', 429, { reason: 'person_day', limit: 60, retryAfterSeconds: 56_520 }, 56_520))).toEqual({ key: 'specs.agent.errors.personDay', values: { count: 60 } })
    expect(en('specs.agent.errors.personDay', { count: 60 })).toBe('You used your 60 answers of today. A new day starts at midnight UTC. An Owner or Admin can raise the number under Settings, AI.')
    expect(chatProblem(err('rate_limited', 429, { reason: 'guest_month', limit: 20 }, 9_000))).toEqual({ key: 'specs.agent.errors.guestMonth', values: { count: 20 } })
    expect(chatProblem(err('not_found', 404)).key).toBe('specs.agent.errors.gone')
    expect(chatProblem(err('network', 0))).toEqual({ key: 'specs.agent.errors.offline', retryable: true })
    expect(chatProblem(err('unauthenticated', 401)).silent).toBe(true)
  })
})

describe('WI-2: a refused Apply changes names what changed under the plan', () => {
  test('the item that changed, open sub-tasks, a deleted phase, a canceled kept item, the order; nothing was changed', () => {
    expect(applyProblem(err('version_conflict', 409, { stale: [{ key: 'BOOK-3', version: 4 }], item: 'BOOK-3' }))).toEqual({ key: 'specs.agent.chat.errors.itemChanged', values: { key: 'BOOK-3' } })
    expect(en('specs.agent.chat.errors.itemChanged', { key: 'BOOK-3' })).toBe('BOOK-3 changed since this proposal, so nothing was changed. Ask the agent to look at it again.')
    expect(applyProblem(err('conflict', 409, { reason: 'has_children', children: ['BOOK-31'], item: 'BOOK-3' }))).toEqual({ key: 'specs.agent.chat.errors.itemHasChildren', values: { key: 'BOOK-3' } })
    expect(applyProblem(err('conflict', 409, { reason: 'phase_gone', item: 'BOOK-3' }))).toEqual({ key: 'specs.agent.chat.errors.planPhaseGone', values: { key: 'BOOK-3' } })
    expect(applyProblem(err('conflict', 409, { reason: 'duplicate_canceled', item: 'BOOK-24' }))).toEqual({ key: 'specs.agent.chat.errors.planKeptCanceled', values: { key: 'BOOK-24' } })
    expect(applyProblem(err('conflict', 409, { reason: 'phase_order', problems: [] }))).toEqual({ key: 'specs.agent.chat.errors.planOrder' })
    // WLK-6: lines for a Done when
    expect(applyProblem(err('conflict', 409, { reason: 'item_canceled', item: 'BOOK-3' }))).toEqual({ key: 'specs.agent.chat.errors.planItemCanceled', values: { key: 'BOOK-3' } })
    expect(applyProblem(err('conflict', 409, { reason: 'done_when_full', item: 'BOOK-3' }))).toEqual({ key: 'specs.agent.chat.errors.planDoneWhenFull', values: { key: 'BOOK-3' } })
    for (const key of ['itemChanged', 'itemHasChildren', 'planPhaseGone', 'planKeptCanceled', 'planOrder', 'planItemCanceled', 'planDoneWhenFull']) expect(en(`specs.agent.chat.errors.${key}`, { key: 'BOOK-3' }).toLowerCase()).toContain('nothing was changed')
    // without the item, or another conflict, the words of any refused apply, as before
    expect(applyProblem(err('version_conflict', 409))).toEqual(chatProblem(err('version_conflict', 409)))
    expect(applyProblem(err('conflict', 409, { reason: 'has_children' }))).toEqual({ key: 'specs.agent.chat.errors.applyInvalid' })
    // what a card was drafted from left the text, or has another name by now
    const gone = { key: 'specs.agent.chat.errors.criterionGone', values: { id: '2.2' } }
    expect(applyProblem(err('conflict', 409, { reason: 'criterion_gone', criterionId: '2.2' }))).toEqual(gone)
    expect(applyProblem(err('invalid_test_case', 422, { field: 'cases.1.criteria', rule: 'not_a_criterion', criterionId: '2.2' }))).toEqual(gone)
    for (const rule of ['not_in_project', 'not_a_line']) expect(applyProblem(err('invalid_test_case', 422, { field: 'cases.0.rules', rule }))).toEqual({ key: 'specs.agent.chat.errors.basisGone' })
    expect(applyProblem(err('conflict', 409, { reason: 'renamed', name: 'Price list' }))).toEqual({ key: 'specs.agent.chat.errors.renamed', values: { name: 'Price list' } })
    expect(applyProblem(err('conflict', 409, { reason: 'a_new_reason' }))).toEqual({ key: 'specs.agent.chat.errors.applyInvalid' })
    // a reason that has a sentence of its own says it
    expect(applyProblem(err('conflict', 409, { reason: 'not_canceled' }))).toEqual({ key: 'specs.refusals.notCanceled' })
  })
})

describe('an answer that did not end done', () => {
  test('AGT-2.2: a refused apply says what the change ran into, not the agent job\'s words', () => {
    expect(applyProblem(err('forbidden', 403))).toEqual({ key: 'specs.agent.chat.errors.applyForbidden' })
    expect(applyProblem(err('not_found', 404))).toEqual({ key: 'specs.agent.chat.errors.applyGone' })
    expect(applyProblem(err('validation_failed', 400, { issues: [{ path: 'body.parent' }] }))).toEqual({ key: 'specs.agent.chat.errors.applyInvalid' })
    expect(applyProblem(err('dependency_cycle', 409))).toEqual({ key: 'specs.agent.chat.errors.applyInvalid' })
    // GRN-5.2: a feature or a knowledge folder that would now go under itself or too deep (it read "Something went wrong")
    expect(applyProblem(err('tree_invalid', 409, { reason: 'cycle' }))).toEqual({ key: 'specs.agent.chat.errors.treeInvalid' })
    expect(applyProblem(err('tree_invalid', 409, { reason: 'too_deep', max: 5 }))).toEqual({ key: 'specs.agent.chat.errors.treeInvalid' })
    expect(en('specs.agent.chat.errors.treeInvalid')).toContain('Nothing was moved.')
    // KNW-2: what only some people may open, and what a connected system keeps
    for (const [reason, key] of [['would_open', 'moveOpens'], ['connected', 'moveConnected']]) {
      expect(applyProblem(err('conflict', 409, { reason }))).toEqual({ key: `specs.agent.chat.errors.${key}` })
      expect(en(`specs.agent.chat.errors.${key}`)).toContain('othing was moved')
    }
    expect(applyProblem(err('name_taken', 409))).toEqual({ key: 'specs.agent.chat.errors.nameTaken' })
    // a system design of a name in use is refused by its file in the repository (it read "Something went wrong")
    expect(applyProblem(err('export_path_taken', 409, { path: '.nexgile/steering/design-carts.md' }))).toEqual({ key: 'specs.agent.chat.errors.nameTaken' })
    // FB-3: a feedback proposal made stale by a person's triage or archive since
    expect(applyProblem(err('stale', 409))).toEqual({ key: 'specs.agent.chat.errors.applyStale' })
    expect(applyProblem(err('feature_disabled', 403, { flag: 'specs.agent_drafting' }))).toEqual({ key: 'specs.agent.chat.errors.applyDisabled' })
    expect(applyProblem(err('work_item_linked', 409, { links: 2 }))).toEqual({ key: ERROR_CODES.work_item_linked.i18nKey })
    expect(applyProblem(err('anchor_not_found', 409))).toEqual({ key: ERROR_CODES.anchor_not_found.i18nKey })
    // TST-2.1: Create drafts past what one case may check, or past the project's case limit
    expect(applyProblem(err('invalid_test_case', 422, { field: 'cases.1.criteria', rule: 'max_items', max: 50 }))).toEqual({ key: 'specs.agent.chat.errors.applyInvalid' })
    expect(applyProblem(err('limit_reached', 422, { limit: 'cases_per_project', max: 5000 }))).toEqual({ key: ERROR_CODES.limit_reached.i18nKey })
    // the chat's own codes and the rest stay as for any chat call
    expect(applyProblem(err('confirmation_required', 409))).toEqual({ key: ERROR_CODES.confirmation_required.i18nKey })
    expect(applyProblem(err('proposal_applied', 409))).toEqual({ key: ERROR_CODES.proposal_applied.i18nKey })
    expect(applyProblem(err('rate_limited', 429, undefined, 61))).toEqual({ key: 'specs.agent.chat.errors.tooMany', values: { minutes: 2 } })
    expect(applyProblem({ status: 401, code: 'unauthenticated' }).silent).toBe(true)
    for (const key of ['applyForbidden', 'applyGone', 'applyInvalid', 'nameTaken', 'applyDisabled']) expect(en(`specs.agent.chat.errors.${key}`)).not.toBe(`specs.agent.chat.errors.${key}`)
    expect(en('specs.agent.chat.errors.applyForbidden')).toBe("Your role here doesn't allow this change.")
  })

  test('each error code has a sentence, and each sentence exists in English', () => {
    for (const errorCode of AGENT_CHAT_ERROR_CODES) {
      const key = answerProblemKey({ status: 'failed', errorCode })
      expect(key).not.toBeNull()
      expect(en(key!)).not.toBe(key)
    }
    expect(answerProblemKey({ status: 'failed', errorCode: 'cost_limit' })).toBe('specs.agent.chat.errors.costLimit')
    expect(answerProblemKey({ status: 'failed', errorCode: 'timeout' })).toBe('specs.agent.chat.errors.timeout')
    // a restart: what the answer had written stays, so the words are not those of a job to start again
    expect(answerProblemKey({ status: 'failed', errorCode: 'lost' })).toBe('specs.agent.chat.errors.lost')
    expect(en('specs.agent.chat.errors.lost')).toBe('A restart interrupted this answer, so it may be incomplete. Ask again, or ask the agent to continue.')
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

describe('opening a chat (AGT-2.4: a link to it, the Agent page with ?chat=<id>)', () => {
  test("404 is a chat that is gone or someone else's, in words of its own; anything else as the other chat calls", () => {
    expect(openProblem(err('not_found', 404))).toEqual({ key: 'specs.agent.chat.errors.chatGone' })
    expect(en('specs.agent.chat.errors.chatGone')).toBe("This chat is no longer there, or it is someone else's. Pick one of your chats, or start a new one.")
    // a question's context gone keeps its own words
    expect(openProblem(err('not_found', 404, { reason: 'context_not_found' }))).toEqual({ key: 'specs.agent.chat.errors.contextGone' })
    expect(openProblem(err('feature_disabled', 403, { flag: 'specs.agent_chat' }))).toEqual({ key: 'specs.agent.chat.errors.featureDisabled' })
    expect(openProblem(err('turn_in_progress', 409))).toEqual(chatProblem(err('turn_in_progress', 409)))
  })

  test('a question to a chat that is gone says the same, and what the question itself named keeps its own words', () => {
    const asked = aboutChat(sendProblem)
    expect(asked(err('not_found', 404))).toEqual({ key: 'specs.agent.chat.errors.chatGone' })
    for (const [reason, key] of [
      ['reference_not_found', 'referenceGone'],
      ['attachment_not_found', 'attachmentGone'],
      ['context_not_found', 'contextGone'],
      ['skill_not_found', 'skillGone'],
    ] as const)
      expect(asked(err('not_found', 404, { reason }))).toEqual({ key: `specs.agent.chat.errors.${key}` })
    expect(asked({ status: 401, code: 'unauthenticated' }).silent).toBe(true)
  })
})
