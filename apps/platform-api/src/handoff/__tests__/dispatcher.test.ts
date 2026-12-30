/** HND-02 step 5 without a database: how a failed runner call ends a run, or leaves it to PLT-02's retry. */
import { describe, expect, test } from 'bun:test'
import { CLOUD_RUN_ERRORS } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { endForCallError } from '../dispatcher.ts'

describe('endForCallError', () => {
  test("a wake the plan's quota refuses: refused / quota_exceeded, with a comment on the item", () => {
    expect(endForCallError(new RunnerCallError('workspace_unavailable', 'over the plan', 'quota'))).toEqual({ status: 'refused', errorCode: 'quota_exceeded', commentOnItem: true })
  })

  test('a deleted or unknown workspace: failed / workspace_gone', () => {
    expect(endForCallError(new RunnerCallError('refused', 'The budget of the person is used up.', 'budget_ended'))).toEqual({ status: 'refused', errorCode: 'quota_exceeded', errorMessage: 'The budget of the person is used up.', commentOnItem: true })
    for (const detail of ['deleted', 'not_found']) expect(endForCallError(new RunnerCallError('workspace_unavailable', 'gone', detail))).toEqual({ status: 'failed', errorCode: 'workspace_gone', commentOnItem: true })
  })

  test("a wake PLT-07 refuses for good (owner left, suspended, waking off, no provider): refused / workspace_unavailable with PLT-07's message", () => {
    for (const detail of ['owner_left', 'suspended', 'feature_disabled', 'no_provider']) {
      expect(endForCallError(new RunnerCallError('workspace_unavailable', `cannot wake: ${detail}`, detail))).toEqual({ status: 'refused', errorCode: 'workspace_unavailable', errorMessage: `cannot wake: ${detail}`, commentOnItem: true })
    }
  })

  test('a workspace not running for a while (starting, capacity), a timeout or a dropped connection: null (PLT-02 tries again)', () => {
    expect(endForCallError(new RunnerCallError('workspace_unavailable', 'starting', 'start_timeout'))).toBeNull()
    expect(endForCallError(new RunnerCallError('workspace_unavailable', 'capacity', null))).toBeNull()
    expect(endForCallError(new RunnerCallError('timeout', 'no answer'))).toBeNull()
    expect(endForCallError(new RunnerCallError('disconnected', 'gone'))).toBeNull()
    expect(endForCallError(new Error('socket hang up'))).toBeNull()
  })

  test("the runner's error or a refused call: failed / start_failed with the message", () => {
    expect(endForCallError(new RunnerCallError('runner_error', 'Threads failed'))).toEqual({ status: 'failed', errorCode: 'start_failed', errorMessage: 'Threads failed', commentOnItem: true })
    expect(endForCallError(new RunnerCallError('refused', 'channel not allowed', 'channel_not_allowed'))).toMatchObject({ status: 'failed', errorCode: 'start_failed' })
  })

  test('an API error before the call (no runner for the workspace): failed / runner_unavailable', () => {
    expect(endForCallError(new ApiError('unavailable'))).toEqual({ status: 'failed', errorCode: 'runner_unavailable', commentOnItem: true })
  })

  test('every code is one the run shows', () => {
    const errors = [
      new RunnerCallError('workspace_unavailable', 'm', 'quota'),
      new RunnerCallError('workspace_unavailable', 'm', 'deleted'),
      new RunnerCallError('workspace_unavailable', 'm', 'suspended'),
      new RunnerCallError('runner_error', 'm'),
      new ApiError('unavailable'),
    ]
    for (const e of errors) expect(Object.hasOwn(CLOUD_RUN_ERRORS, endForCallError(e)!.errorCode!)).toBe(true)
  })
})
