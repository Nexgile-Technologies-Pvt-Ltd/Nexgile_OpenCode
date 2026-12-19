/**
 * SYNC-4: `suggest_spec_change`'s `answersThread` refusals, said in the tool's words. The suggestions module refuses a
 * thread that is not an open one of the document (400 `validation_failed` at `body.answersThreadId`) and any thread
 * while `specs.suggestion_answers` is off (403 `feature_disabled`); the tool tells the agent what to do instead:
 * suggest the change without it. Other failures pass through unchanged. (The database test `suggestions.integration.ts`
 * checks the refusals themselves.)
 */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../http/errors.ts'
import { McpToolFailure } from '../errors.ts'
import { answeringThread } from '../tools/suggest-spec-change.ts'

const THREAD = '01a2273d-97a2-7000-9e62-0000000000c1'
const failing = (err: unknown) => () => Promise.reject(err)
const outcome = async (thread: string | undefined, make: () => Promise<unknown>) => {
  try {
    return { ok: await answeringThread(thread, make) }
  } catch (err) {
    return err instanceof McpToolFailure ? { code: err.code, message: err.message } : { thrown: err }
  }
}

describe('SYNC-4: answersThread in suggest_spec_change', () => {
  test('without a thread, or when the suggestion is made, the answer is the suggestion as it is', async () => {
    expect(await outcome(undefined, () => Promise.resolve('row'))).toEqual({ ok: 'row' })
    expect(await outcome(THREAD, () => Promise.resolve('row'))).toEqual({ ok: 'row' })
  })

  test('the kill switch is forbidden, saying to suggest without answersThread', async () => {
    const off = new ApiError('feature_disabled', undefined, { details: { flag: 'specs.suggestion_answers' } })
    expect(await outcome(THREAD, failing(off))).toEqual({
      code: 'forbidden',
      message: 'Answering a comment thread is turned off for now: suggest the change without answersThread (accepting it will not resolve the thread).',
    })
  })

  test('a thread that is not an open one of this document is invalid_input with the reason and what to do', async () => {
    const resolved = new ApiError('validation_failed', undefined, { details: [{ path: 'body.answersThreadId', message: 'is a resolved thread: only an open thread can be answered' }] })
    expect(await outcome(THREAD, failing(resolved))).toEqual({
      code: 'invalid_input',
      message: 'answersThread: is a resolved thread: only an open thread can be answered. Use the id of an open thread of this document from list_document_comments, or suggest the change without answersThread.',
    })
    const elsewhere = new ApiError('validation_failed', undefined, { details: [{ path: 'body.answersThreadId', message: 'is not a comment thread of this document' }] })
    expect((await outcome(THREAD, failing(elsewhere))).message).toStartWith('answersThread: is not a comment thread of this document. ')
  })

  test('every other failure passes through: another flag, another field, an anchor not found, an error that is not the API’s', async () => {
    const agentsOff = new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_drafting' } })
    const otherField = new ApiError('validation_failed', undefined, { details: [{ path: 'body.text', message: 'is too long' }] })
    const anchor = new ApiError('anchor_not_found')
    const boom = new Error('connection reset')
    for (const err of [agentsOff, otherField, anchor, boom]) expect(await outcome(THREAD, failing(err))).toEqual({ thrown: err })
    // without a thread, even the kill switch's refusal is not rewritten (it cannot be about a thread)
    const off = new ApiError('feature_disabled', undefined, { details: { flag: 'specs.suggestion_answers' } })
    expect(await outcome(undefined, failing(off))).toEqual({ thrown: off })
  })
})
